use crate::{
    room::{Grant, Policy},
    storage::{Batch, Check, Store, TTL},
    validate::{self, Schema},
    wire::*,
};
use std::{collections::HashMap, sync::Arc};
use yrs::{
    ClientID, Doc, OffsetKind, Options, ReadTxn, StateVector, Transact, Update,
    updates::decoder::Decode,
};
pub struct Document {
    schema: Arc<Schema>,
    bytes: Arc<Vec<u8>>,
    vector: StateVector,
    // Only writers need a decoded document. A failed edit drops the speculative copy.
    editing: Option<Doc>,
    // Hints only. The database checks the guard, writer, sequence and expiry at commit.
    expected: HashMap<Id, (i64, u32)>,
    head: i64,
    tail: usize,
    count: usize,
}
pub struct Reply {
    pub message: Packet,
    pub publish: Option<Packet>,
}

fn restore(schema: &Schema, bytes: &[u8]) -> Result<Doc> {
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        // Never invent local formatting deletions outside an accepted writer batch.
        cleanup_formatting: false,
        ..Default::default()
    });
    for (name, k) in schema {
        match k {
            1 => {
                doc.get_or_insert_text(name.as_str());
            }
            2 => {
                doc.get_or_insert_xml_fragment(name.as_str());
            }
            3 => {
                doc.get_or_insert_map(name.as_str());
            }
            _ => {
                doc.get_or_insert_array(name.as_str());
            }
        }
    }
    merge(&doc, schema, bytes, None)?;
    Ok(doc)
}
fn merge(doc: &Doc, schema: &Schema, bytes: &[u8], client: Option<u32>) -> Result<()> {
    validate::update(bytes, schema)?;
    let update = Update::decode_v1(bytes).map_err(|_| Fail::Invalid)?;
    if let Some(client) = client {
        let before = doc.transact().state_vector();
        for (id, ranges) in update.insertions(true).iter() {
            if id.get() != client as u64 {
                return Err(Fail::Conflict);
            }
            let mut start = before.get(id);
            for range in ranges.iter() {
                if range.start != start {
                    return Err(Fail::Repair);
                }
                start = range.end;
            }
        }
    }
    doc.transact_mut()
        .apply_update(update)
        .map_err(|_| Fail::Invalid)?;
    let txn = doc.transact();
    if txn.store().pending_update().is_some() || txn.store().pending_ds().is_some() {
        return Err(Fail::Repair);
    }
    if txn.root_refs().any(|(name, _)| !schema.contains_key(name)) {
        return Err(Fail::Schema);
    }
    Ok(())
}
fn encoded(doc: &Doc) -> Result<Vec<u8>> {
    let bytes = doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    if bytes.len() > MAX {
        Err(Fail::Limit)
    } else {
        Ok(bytes)
    }
}
fn reply(message: Packet) -> Reply {
    Reply {
        message,
        publish: None,
    }
}
impl Document {
    pub fn head(&self) -> i64 {
        self.head
    }
    pub async fn load(store: &Store, grant: &Grant, policy: &Policy) -> Result<Self> {
        let fields = Arc::new(validate::schema(&grant.schema)?);
        let seed = {
            let seed = grant.seed.lock().unwrap();
            if seed.is_empty() {
                vec![0, 0]
            } else {
                seed.clone()
            }
        };
        let schema = fields.clone();
        let seed = tokio::task::spawn_blocking(move || {
            restore(&schema, &seed)?;
            Ok::<_, Fail>(seed)
        })
        .await
        .map_err(|_| Fail::Invalid)??;
        if grant.validate {
            policy.check(grant, &seed).await?;
        }
        let data = store.load(&grant.guard, &grant.schema, &seed).await?;
        let schema = fields.clone();
        let count = data.tail.len();
        let (bytes, vector) = tokio::task::spawn_blocking(move || {
            let doc = restore(&schema, &data.bytes)?;
            for change in data.tail {
                merge(&doc, &schema, &change, None)?;
            }
            let vector = doc.transact().state_vector();
            Ok::<_, Fail>((encoded(&doc)?, vector))
        })
        .await
        .map_err(|_| Fail::Invalid)??;
        Ok(Self {
            schema: fields,
            vector,
            editing: None,
            bytes: Arc::new(bytes),
            expected: HashMap::new(),
            head: data.head,
            tail: data.tail_size,
            count,
        })
    }
    pub async fn open(&mut self, store: &Store, g: &Grant, p: &Packet) -> Result<Reply> {
        let mut r = Reader(&p.body);
        let mode = r.byte()?;
        let n = u16::from_le_bytes(r.array()?) as usize;
        if r.take(n)? != g.schema || *self.schema != validate::schema(&g.schema)? {
            return Err(Fail::Schema);
        }
        let writer: Id = r.array()?;
        let client = r.number()?;
        let confirmed = r.counter()?;
        if mode > 1
            || confirmed > self.head
            || r.0.len() > MAX
            || (mode == 0 && (writer != [0; 16] || confirmed != 0 || !r.0.is_empty()))
            || (mode == 1 && (client == 0) != (writer == [0; 16]))
        {
            return Err(Fail::Invalid);
        }
        if client != 0 && !g.edit {
            return Err(Fail::Denied);
        }
        let base_mode = if mode == 1 && confirmed == self.head {
            2
        } else {
            mode
        };
        if mode == 0 && client != 0 && self.vector.get(&ClientID::new(client as u64)) != 0 {
            return Err(Fail::Conflict);
        }
        if mode == 1 {
            validate::vector(r.0)?
        }
        let delta;
        let bytes: &[u8] = match base_mode {
            0 => self.bytes.as_slice(),
            1 => {
                let data = self.bytes.clone();
                let schema = self.schema.clone();
                let vector = r.0.to_vec();
                delta = tokio::task::spawn_blocking(move || {
                    let doc = restore(&schema, &data)?;
                    let v = StateVector::decode_v1(&vector).map_err(|_| Fail::Invalid)?;
                    Ok::<_, Fail>(doc.transact().encode_diff_v1(&v))
                })
                .await
                .map_err(|_| Fail::Invalid)??;
                &delta
            }
            _ => &[],
        };
        let (id, ttl) = if client == 0 {
            store.active(&g.guard).await?;
            ([0; 16], 0i64)
        } else {
            (
                store.reserve(&g.guard, &g.actor, client, writer).await?,
                TTL,
            )
        };
        let base = packet(
            BASE,
            &[
                &[base_mode],
                &self.head.to_le_bytes(),
                &id,
                &ttl.to_le_bytes(),
                bytes,
            ],
        );
        if mode == 0 && client != 0 {
            self.remember(id, 1, client);
        }
        Ok(reply(base))
    }
    // Bound hints independently of how many people have edited a long-lived room.
    fn remember(&mut self, writer: Id, sequence: i64, client: u32) {
        if self.expected.len() >= 64 {
            self.expected.clear();
        }
        self.expected.insert(writer, (sequence, client));
    }
    pub async fn change(
        &mut self,
        store: &Store,
        g: &Grant,
        p: &Packet,
        policy: &Policy,
    ) -> Result<Reply> {
        if !g.edit {
            return Err(Fail::Denied);
        }
        let mut r = Reader(&p.body);
        let writer: Id = r.array()?;
        let w = format!("{:032x}", u128::from_be_bytes(writer));
        let seq = r.counter()?;
        if seq == 0 || r.0.is_empty() {
            return Err(Fail::Invalid);
        }
        let batch = Batch {
            actor: &g.actor,
            writer: &w,
            sequence: seq,
            bytes: r.0,
        };
        let ack = |rev: i64| packet(SAVED, &[&p.body[..24], &rev.to_le_bytes()]);
        let client = match self.expected.get(&writer) {
            Some(&(next, client)) if next == seq => client,
            _ => match store.check(&g.guard, &batch).await? {
                Check::Saved(rev) => return Ok(reply(ack(rev))),
                Check::Pending(id) => id,
            },
        };
        let schema = self.schema.clone();
        let data = self.bytes.clone();
        let delta = r.0.to_vec();
        let compact = self.count + 1 >= 256 || self.tail + delta.len() >= 1024 * 1024;
        let editing = self.editing.take();
        let (candidate, doc, vector) = tokio::task::spawn_blocking(move || {
            let doc = match editing {
                Some(doc) => doc,
                None => restore(&schema, &data)?,
            };
            merge(&doc, &schema, &delta, Some(client))?;
            let bytes = encoded(&doc)?;
            validate::update(&bytes, &schema)?;
            if compact {
                let fresh = restore(&schema, &bytes)?;
                if fresh.transact().state_vector() != doc.transact().state_vector() {
                    return Err(Fail::Unavailable);
                }
            }
            let vector = doc.transact().state_vector();
            Ok::<_, Fail>((bytes, doc, vector))
        })
        .await
        .map_err(|_| Fail::Invalid)??;
        if g.validate {
            policy.check(g, &candidate).await?;
        }
        let rev = store.commit(&g.guard, &batch, self.head).await?;
        if rev != self.head + 1 {
            return Err(Fail::Unavailable);
        }
        self.remember(writer, seq.saturating_add(1), client);
        self.head = rev;
        self.bytes = Arc::new(candidate);
        self.vector = vector;
        self.editing = Some(doc);
        self.count += 1;
        self.tail += r.0.len();
        if compact
            && store
                .checkpoint(&g.guard, rev, &g.schema, &self.bytes)
                .await
                .is_ok()
        {
            self.count = 0;
            self.tail = 0;
        }
        Ok(Reply {
            message: ack(rev),
            publish: Some(packet(APPLIED, &[&rev.to_le_bytes(), r.0])),
        })
    }
}
pub async fn retire(store: &Store, g: &Grant, p: &Packet) -> Result<Reply> {
    let mut r = Reader(&p.body);
    let w = format!("{:032x}", u128::from_be_bytes(r.array()?));
    let seq = r.counter()?;
    if r.0.len() != 32 || seq == 0 && r.0 != [0; 32] {
        return Err(Fail::Invalid);
    }
    let (status, rev) = store.retire(&g.guard, &g.actor, &w, seq, r.0).await?;
    Ok(reply(packet(
        RETIRED,
        &[&p.body[..24], &[status], &rev.to_le_bytes()],
    )))
}
