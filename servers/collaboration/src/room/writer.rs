//! Drain frames that are already waiting on one recipient's socket. Never wait for a batch.
use super::Out;
use axum::extract::ws::Message;
use futures_util::{Sink, SinkExt};
use tokio::sync::mpsc;

// One bit per queued frame in the skip mask.
const BATCH: usize = u32::BITS as usize;

// Only a compact move is replaceable. Its variable-length sender ID precedes 14
// absolute position bytes. Full positions, clears and membership events are barriers.
fn sender(message: &Message) -> Option<&[u8]> {
    let Message::Binary(bytes) = message else {
        return None;
    };
    if bytes.first() != Some(&0x10) || !(16..=20).contains(&bytes.len()) {
        return None;
    }
    Some(&bytes[1..bytes.len() - 14])
}

fn superseded(pending: &[Out]) -> u32 {
    let mut skip = 0;
    let mut seen = [&[][..]; BATCH];
    let mut count = 0;
    for (i, Out(msg, _)) in pending.iter().enumerate().rev() {
        if let Some(id) = sender(msg) {
            if seen[..count].contains(&id) {
                skip |= 1 << i;
            } else {
                seen[count] = id;
                count += 1;
            }
        } else if !matches!(msg, Message::Binary(bytes) if bytes.first().is_some_and(|tag| *tag >= crate::wire::OPEN))
        {
            // Document packets remain in place. Only a later cursor can supersede a move.
            count = 0;
        }
    }
    skip
}

#[derive(Default)]
pub(super) struct Writer {
    pending: Vec<Out>,
}

impl Writer {
    pub(super) async fn send<S: Sink<Message> + Unpin>(
        &mut self,
        first: Out,
        rx: &mut mpsc::Receiver<Out>,
        sink: &mut S,
    ) -> Result<(), S::Error> {
        if rx.is_empty() {
            sink.send(first.0).await?;
        } else {
            self.pending.push(first);
            while self.pending.len() < BATCH {
                let Ok(item) = rx.try_recv() else { break };
                self.pending.push(item);
            }
            let skip = superseded(&self.pending);
            for (index, Out(msg, _permit)) in self.pending.drain(..).enumerate() {
                if skip & (1 << index) != 0 {
                    continue;
                }
                sink.feed(msg).await?;
            }
            sink.flush().await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::{APPLIED, SAVED};
    use std::sync::Arc;
    use tokio::sync::Semaphore;

    fn position(id: &[u8], value: u8) -> Message {
        Message::Binary([&[0x10][..], id, &[value; 14]].concat().into())
    }

    async fn deliver(messages: Vec<Message>) -> Vec<Message> {
        let (tx, mut rx) = mpsc::channel(messages.len());
        let count = messages.len();
        let budget = Arc::new(Semaphore::new(count));
        for msg in messages {
            let permit = budget.clone().try_acquire_owned().unwrap();
            tx.try_send(Out(msg, Some(permit))).unwrap();
        }
        let mut writer = Writer::default();
        let mut delivered = Vec::new();
        let mut sink = futures_util::sink::unfold((), |(), message| {
            delivered.push(message);
            std::future::ready(Ok::<_, ()>(()))
        });
        while let Ok(first) = rx.try_recv() {
            writer.send(first, &mut rx, &mut sink).await.unwrap();
        }
        assert_eq!(budget.available_permits(), count);
        delivered
    }

    #[tokio::test]
    async fn keep_latest_move_per_sender_in_order_with_all_edits_and_receipts() {
        let a = |v| position(&[7], v);
        let b = |v| position(&[0x87, 1], v);
        let edit = Message::Binary(vec![APPLIED, 1].into());
        let receipt = Message::Binary(vec![SAVED, 2].into());
        let frames = vec![a(1), b(1), edit.clone(), a(2), b(2), receipt.clone(), a(3)];
        assert_eq!(deliver(frames).await, vec![edit, b(2), receipt, a(3)]);
    }

    #[tokio::test]
    async fn preserve_position_context_clears_and_membership_boundaries() {
        let a = |v| position(&[1], v);
        let full = Message::Binary(vec![0x11, 1, 0, 0].into());
        let clear = Message::Binary(vec![0x12, 1].into());
        let leave = Message::Text(r#"{"type":"leave","id":1}"#.into());
        let frames = vec![
            full.clone(),
            a(1),
            full.clone(),
            a(2),
            clear,
            full,
            a(3),
            leave,
            a(4),
        ];
        assert_eq!(deliver(frames.clone()).await, frames);
    }

    #[tokio::test]
    async fn flush_a_single_move_immediately_and_bound_work_per_batch() {
        let a = |v| position(&[1], v);
        assert_eq!(deliver(vec![a(1)]).await, vec![a(1)]);
        let moves = (0..=BATCH).map(|v| a(v as u8)).collect();
        assert_eq!(
            deliver(moves).await,
            vec![a((BATCH - 1) as u8), a(BATCH as u8)]
        );
    }
}
