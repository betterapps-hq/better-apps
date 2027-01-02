use crate::{room::Grant, wire::*};
use axum::extract::ws::Message;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, mpsc, watch};
pub struct Out(pub Message, pub Option<OwnedSemaphorePermit>);
pub struct Peer {
    pub remote: Option<crate::room::link::Recipient>,
    pub metrics: Arc<crate::room::scaling::Metrics>,
    pub grant: Arc<Grant>,
    pub documents: bool,
    pub writer: Id,
    pub tx: mpsc::Sender<Out>,
    pub stop: watch::Sender<bool>,
    pub budget: Arc<Semaphore>,
    pub state: Value,
    pub cursor: Vec<u8>,
    pub last: Instant,
    pub rate: (Instant, u16),
}
impl Peer {
    pub fn close(&self) {
        self.stop.send_replace(true);
    }
    pub fn send(&self, msg: Message) {
        self.metrics
            .deliveries
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if let Some(remote) = &self.remote {
            remote.send(msg);
            return;
        }
        let Ok(permit) = self.budget.clone().try_acquire_many_owned(match &msg {
            Message::Text(s) => s.len(),
            Message::Binary(b) => b.len(),
            _ => 128,
        } as u32) else {
            self.close();
            return;
        };
        if self.tx.try_send(Out(msg, Some(permit))).is_err() {
            self.close()
        }
    }
    pub fn reply(&self, p: &Packet, generation: Id) {
        for frame in p.frames(generation) {
            self.send(Message::Binary(frame))
        }
    }
    pub fn json(&self, v: Value) {
        self.send(Message::Text(v.to_string().into()))
    }
}
#[derive(Default)]
pub struct Members {
    pub peers: HashMap<u32, Peer>,
    rate: Option<(Instant, u16)>,
    visible: u32,
    hidden: u32,
    active: u8,
}
const SIGNALS: [(u8, &str); 4] = [
    (2, "cursor"),
    (4, "typing"),
    (8, "selection"),
    (16, "metadata"),
];

fn retain_activity(state: &mut Value, active: u8) {
    if let Some(object) = state.as_object_mut() {
        for (bit, key) in SIGNALS {
            if active & bit == 0 {
                object.remove(key);
            }
        }
    }
}
fn permitted(rate: &mut (Instant, u16), limit: u16) -> bool {
    if rate.0.elapsed() >= Duration::from_secs(1) {
        *rate = (Instant::now(), 0)
    }
    if rate.1 >= limit {
        return false;
    }
    rate.1 += 1;
    true
}
fn cursor(id: u32, raw: &[u8]) -> Message {
    let mut data = Vec::with_capacity(raw.len() + 5);
    data.push(raw[0]);
    let mut n = id;
    while n >= 128 {
        data.push((n as u8 & 127) | 128);
        n >>= 7
    }
    data.push(n as u8);
    data.extend(&raw[1..]);
    Message::Binary(data.into())
}
fn entry(id: u32, p: &Peer) -> Value {
    json!({"id":id,"person":p.grant.person,"name":p.grant.name,"color":p.grant.color,"state":p.state})
}
impl Members {
    // Limit the signals, never the admission. Private readers create demand but do not
    // change the visible connection count. Document-only jobs skip this path entirely.
    fn membership(&mut self, g: &Grant, joining: bool) {
        let watching = self.hidden != 0;
        let count = if g.hidden {
            &mut self.hidden
        } else {
            &mut self.visible
        };
        if joining {
            *count += 1;
        } else {
            *count -= 1;
        }
        let mut active = g.presence;
        for ((bit, _), max) in SIGNALS.into_iter().zip(g.limits) {
            if max != 0 && self.visible > max {
                active &= !bit;
            }
        }
        if active == self.active && watching == (self.hidden != 0) {
            return;
        }
        if self.active & !active != 0 {
            for peer in self.peers.values_mut() {
                retain_activity(&mut peer.state, active);
                if active & 2 == 0 {
                    peer.cursor.clear();
                }
            }
        }
        self.active = active;
        let event = json!({"type":"signals","active":active,"watching":self.hidden != 0});
        let msg = Message::Text(event.to_string().into());
        for peer in self.peers.values().filter(|p| p.grant.presence != 0) {
            peer.send(msg.clone());
        }
    }
    pub fn add(&mut self, id: u32, p: Peer) {
        let g = &p.grant;
        if g.presence != 0 {
            if let Some(other) = self.peers.values().find(|peer| peer.grant.presence != 0)
                && (other.grant.presence != g.presence || other.grant.limits != g.limits)
            {
                p.close();
                return;
            }
            self.membership(g, true);
        }
        p.json(json!({"type":"welcome","id":id,"generation":g.guard.generation,"canEdit":g.edit,"ttl":g.ttl,"schema":g.schema,"presence":g.presence,"observer":g.observer,
            "active":self.active & g.presence,"watching":g.presence != 0 && self.hidden != 0,"color":g.color}));
        if g.presence > 0 {
            let mut roster = Vec::new();
            let joined = Message::Text(
                json!({"type":"join","member":entry(id,&p)})
                    .to_string()
                    .into(),
            );
            for (&other, peer) in &self.peers {
                if peer.grant.presence == 0 {
                    continue;
                }
                if p.grant.actor == peer.grant.actor {
                    if p.grant.tab == peer.grant.tab {
                        peer.close();
                    }
                    continue;
                }
                if !g.hidden {
                    peer.send(joined.clone());
                }
                if peer.grant.hidden {
                    continue;
                }
                let mut record = entry(other, peer);
                if !peer.cursor.is_empty() && self.active & 2 != 0 {
                    record["position"] = json!(peer.cursor);
                }
                roster.push(record);
                if roster.len() == 128 {
                    p.json(json!({"type":"roster","members":roster}));
                    roster.clear();
                }
            }
            if !roster.is_empty() || g.hidden {
                p.json(json!({"type":"roster","members":roster,"complete":true}));
            }
        }
        self.peers.insert(id, p);
    }
    pub fn remove(&mut self, id: u32) {
        if let Some(old) = self.peers.remove(&id)
            && old.grant.presence > 0
        {
            self.membership(&old.grant, false);
            if old.grant.hidden {
                return;
            }
            self.send(
                id,
                Message::Text(json!({"type":"leave","id":id}).to_string().into()),
                false,
            )
        }
    }
    pub fn publish(&self, id: u32, msg: Message) {
        self.distribute(id, msg, |p| p.documents);
    }
    fn send(&self, id: u32, msg: Message, other_people: bool) {
        let actor = if other_people {
            Some(&self.peers[&id].grant.actor)
        } else {
            None
        };
        self.distribute(id, msg, |p| {
            p.grant.presence > 0 && actor != Some(&p.grant.actor)
        });
    }
    fn distribute(&self, id: u32, msg: Message, eligible: impl Fn(&Peer) -> bool) {
        let mut groups = crate::room::link::Groups::default();
        for (&key, p) in &self.peers {
            if key == id || !eligible(p) {
                continue;
            }
            if let Some(remote) = &p.remote {
                p.metrics
                    .deliveries
                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                groups.add(remote)
            } else {
                p.send(msg.clone())
            }
        }
        groups.send(msg)
    }
    pub fn expire_typing(&mut self, id: u32) {
        if let Some(p) = self.peers.get_mut(&id)
            && p.state["typing"] == true
        {
            p.state["typing"] = json!(false);
            let event = json!({"type":"state","id":id,"state":p.state});
            self.send(id, Message::Text(event.to_string().into()), true);
        }
    }
    pub fn update(&mut self, id: u32, msg: Message) -> Result<()> {
        let p = self.peers.get_mut(&id).ok_or(Fail::Denied)?;
        let allowed = p.grant.presence;
        if allowed == 0 || p.grant.observer {
            return Err(Fail::Denied);
        }
        // An in-flight move may arrive after the room crossed a threshold.
        if matches!(msg, Message::Binary(_)) && self.active & 2 == 0 {
            return Ok(());
        }
        if !permitted(&mut p.rate, 60)
            || !permitted(self.rate.get_or_insert((Instant::now(), 0)), 500)
        {
            return Err(Fail::Limit);
        }
        p.last = Instant::now();
        match msg {
            Message::Binary(raw) if allowed & 2 != 0 => {
                // Absolute positions. A full position adds dimensions and a bounded target to the 15-byte move.
                if raw.as_ref() == [0x12] {
                    p.cursor.clear();
                } else {
                    if raw.len() < 15
                        || u16::from_le_bytes([raw[11], raw[12]]) > 1000
                        || u16::from_le_bytes([raw[13], raw[14]]) > 1000
                    {
                        return Err(Fail::Invalid);
                    }
                    match raw[0] {
                        0x11 if (21..=1045).contains(&raw.len()) => {
                            if 21 + u16::from_le_bytes([raw[19], raw[20]]) as usize != raw.len()
                                || std::str::from_utf8(&raw[21..]).is_err()
                            {
                                return Err(Fail::Invalid);
                            }
                            p.cursor = raw.to_vec();
                        }
                        0x10 if raw.len() == 15 && !p.cursor.is_empty() => {
                            p.cursor[1..15].copy_from_slice(&raw[1..]);
                        }
                        0x10 if raw.len() == 15 => return Ok(()),
                        _ => return Err(Fail::Invalid),
                    }
                }
                self.send(id, cursor(id, &raw), true)
            }
            Message::Text(s) if s.len() <= 10240 => {
                let mut state: Value = serde_json::from_str(&s).map_err(|_| Fail::Invalid)?;
                for (name, v) in state.as_object().ok_or(Fail::Invalid)? {
                    let ok = match name.as_str() {
                        "away" => v.is_boolean(),
                        "typing" => allowed & 4 != 0 && v.is_boolean(),
                        "selection" => allowed & 8 != 0 && v.to_string().len() <= 2048,
                        "metadata" => allowed & 16 != 0 && v.to_string().len() <= 4096,
                        _ => false,
                    };
                    if !ok {
                        return Err(Fail::Denied);
                    }
                }
                retain_activity(&mut state, self.active);
                if state == p.state {
                    return Ok(());
                }
                p.state = state.clone();
                self.send(
                    id,
                    Message::Text(
                        json!({"type":"state","id":id,"state":state})
                            .to_string()
                            .into(),
                    ),
                    true,
                );
            }
            _ => return Err(Fail::Invalid),
        }
        Ok(())
    }
}
