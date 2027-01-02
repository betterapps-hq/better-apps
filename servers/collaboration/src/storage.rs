use crate::wire::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{Any, AnyConnection, AnyPool, Connection, Row, Transaction, any::AnyPoolOptions, query};
use std::sync::Once;
use std::time::{SystemTime, UNIX_EPOCH};
type Tx = Transaction<'static, Any>;
pub const TTL: i64 = 86_400_000;

#[derive(Clone)]
pub struct Store {
    pub(crate) pool: AnyPool,
    lease: Option<Lease>,
    postgres: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Guard {
    pub key: String,
    pub generation: String,
    pub epoch: i64,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lease {
    pub slot: i64,
    pub owner: String,
    pub term: i64,
}
pub struct Loaded {
    pub bytes: Vec<u8>,
    pub tail: Vec<Vec<u8>>,
    pub head: i64,
    pub tail_size: usize,
}
pub struct Batch<'a> {
    pub actor: &'a str,
    pub writer: &'a str,
    pub sequence: i64,
    pub bytes: &'a [u8],
}
pub enum Check {
    Saved(i64),
    Pending(u32),
}
pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn digest(g: &Guard, revision: i64, kind: &str, parts: &[&[u8]]) -> Vec<u8> {
    let mut hash = Sha256::new();
    for part in [kind.as_bytes(), g.key.as_bytes(), g.generation.as_bytes()]
        .into_iter()
        .chain(parts.iter().copied())
    {
        hash.update((part.len() as u32).to_le_bytes());
        hash.update(part);
    }
    hash.update(revision.to_le_bytes());
    hash.finalize().to_vec()
}
pub fn room_id(key: &str) -> String {
    format!("{:x}", Sha256::digest(key.as_bytes()))
}
fn scope(g: &Guard) -> &str {
    &g.generation
}
// Standalone processes must never bypass the cluster's write fence.
pub struct Ownership(Option<AnyConnection>);
impl Ownership {
    pub async fn acquire(url: &str, clustered: bool) -> Result<Self> {
        if sqlite(url)? {
            return if clustered {
                Err(Fail::Invalid)
            } else {
                Ok(Self(None))
            };
        }
        let mut conn = AnyConnection::connect(url).await?;
        let lock = if clustered {
            "SELECT pg_try_advisory_lock_shared(hashtext('better-apps/collaboration/owner'))::integer"
        } else {
            "SELECT pg_try_advisory_lock(hashtext('better-apps/collaboration/owner'))::integer"
        };
        let row = query(lock).fetch_one(&mut conn).await?;
        if row.get::<i32, _>(0) != 1 {
            return Err(Fail::Conflict);
        }
        Ok(Self(Some(conn)))
    }
    pub async fn lost(self) {
        let Some(mut conn) = self.0 else {
            return std::future::pending().await;
        };
        loop {
            use tokio::time::{Duration, sleep, timeout};
            sleep(Duration::from_secs(5)).await;
            if !matches!(
                timeout(Duration::from_secs(5), conn.ping()).await,
                Ok(Ok(()))
            ) {
                return;
            }
        }
    }
}
fn sqlite(url: &str) -> Result<bool> {
    static SETUP: Once = Once::new();
    SETUP.call_once(sqlx::any::install_default_drivers);
    if url.starts_with("sqlite:") {
        Ok(true)
    } else if url.starts_with("postgres://") || url.starts_with("postgresql://") {
        Ok(false)
    } else {
        Err(Fail::Invalid)
    }
}

impl Store {
    pub fn assigned(&self, lease: Option<Lease>) -> Self {
        Self {
            lease,
            ..self.clone()
        }
    }
    fn stamp(&self) -> (i64, &str, i64) {
        self.lease
            .as_ref()
            .map_or((-1, "", 0), |l| (l.slot, l.owner.as_str(), l.term))
    }
    pub async fn start(url: &str) -> Result<Self> {
        let sqlite = sqlite(url)?;
        let options = if sqlite {
            // Keep the exclusive file lock for the lifetime of the store.
            AnyPoolOptions::new()
                .max_connections(1)
                .max_lifetime(None)
                .idle_timeout(None)
        } else {
            // Return burst capacity promptly during a rolling release. Each overlapping
            // task also holds a dedicated PostgreSQL session for the ownership lock.
            AnyPoolOptions::new()
                .max_connections(12)
                .idle_timeout(std::time::Duration::from_secs(10))
        };
        let pool = options
            // A failed query has the same recovery path as a failed connection probe.
            .test_before_acquire(false)
            .connect(url)
            .await?;
        if sqlite {
            query("PRAGMA locking_mode=EXCLUSIVE")
                .execute(&pool)
                .await?;
            query("PRAGMA journal_mode=WAL").execute(&pool).await?;
        }
        let mut schema = pool.begin().await?;
        if !sqlite {
            // Concurrent first opens can race in pg_type even with CREATE IF NOT EXISTS.
            query(
                "SELECT 1 FROM pg_advisory_xact_lock(hashtext('better-apps/collaboration/schema'))",
            )
            .execute(&mut *schema)
            .await?;
        }
        // CREATE INDEX IF NOT EXISTS still locks its table. The final index is
        // visible only after the whole schema transaction has committed.
        let initialized = !sqlite
            && query("SELECT 1 WHERE to_regclass('ba_ticket_expiry') IS NOT NULL")
                .fetch_optional(&mut *schema)
                .await?
                .is_some();
        if !initialized {
            for stmt in include_str!("schema.sql")
                .split(';')
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                query(stmt).execute(&mut *schema).await?;
            }
        }
        schema.commit().await?;
        Ok(Self {
            pool,
            postgres: !sqlite,
            lease: None,
        })
    }
    #[cfg(test)]
    pub async fn guard(&self, key: String) -> Result<Guard> {
        Ok(self.ensure(key).await?.0)
    }
    pub async fn room(&self, id: &str) -> Result<(Guard, Option<String>)> {
        let row =
            query("SELECT k,g,epoch,phase,operation FROM ba_guard WHERE room_id=$1 AND phase<>2")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?
                .ok_or(Fail::Deleted)?;
        let pending = row.get::<i64, _>(3) == 1;
        let guard = Guard {
            key: row.get(0),
            generation: row.get(1),
            epoch: row.get::<i64, _>(2) - i64::from(pending),
        };
        Ok((guard, pending.then(|| row.get(4))))
    }
    pub async fn ensure(&self, key: String) -> Result<(Guard, bool)> {
        let mut tx = self.pool.begin().await?;
        // A concurrent first join can hit either the primary key or the unique room ID.
        // Resolve both conflicts by reading back the full scoped key.
        let inserted = query("INSERT INTO ba_guard (k,g,epoch,phase,room_id) VALUES($1,$2,0,0,$3) ON CONFLICT DO NOTHING")
            .bind(&key)
            .bind(token())
            .bind(room_id(&key))
            .execute(&mut *tx)
            .await?.rows_affected()==1;
        let r = query("SELECT g,epoch,phase FROM ba_guard WHERE k=$1")
            .bind(&key)
            .fetch_one(&mut *tx)
            .await?;
        tx.commit().await?;
        match r.get::<i64, _>(2) {
            0 => Ok((
                Guard {
                    key,
                    generation: r.get(0),
                    epoch: r.get(1),
                },
                inserted,
            )),
            2 => Err(Fail::Deleted),
            _ => Err(Fail::Conflict),
        }
    }
    pub async fn active(&self, g: &Guard) -> Result<()> {
        let r = query("SELECT epoch FROM ba_guard WHERE k=$1 AND g=$2 AND phase=0")
            .bind(&g.key)
            .bind(scope(g))
            .fetch_optional(&self.pool)
            .await?;
        if r.is_some_and(|r| r.get::<i64, _>(0) == g.epoch) {
            Ok(())
        } else {
            Err(Fail::Denied)
        }
    }
    // A conditional write serializes the guard on both SQLite and PostgreSQL, even before the first seed.
    async fn lock(&self, g: &Guard) -> Result<Tx> {
        let mut tx = self.pool.begin().await?;
        if let Some(l) = &self.lease
            && query(
                "SELECT 1 FROM ba_slot s JOIN ba_host h ON h.id=s.owner
         WHERE s.slot=$1 AND s.owner=$2 AND s.term=$3
         AND h.expires>floor(extract(epoch from clock_timestamp())*1000)::bigint
         FOR SHARE OF s",
            )
            .bind(l.slot)
            .bind(&l.owner)
            .bind(l.term)
            .fetch_optional(&mut *tx)
            .await?
            .is_none()
        {
            return Err(Fail::Unavailable);
        }
        if query("UPDATE ba_guard SET epoch=epoch WHERE k=$1 AND g=$2 AND epoch=$3 AND phase=0")
            .bind(&g.key)
            .bind(scope(g))
            .bind(g.epoch)
            .execute(&mut *tx)
            .await?
            .rows_affected()
            != 1
        {
            return Err(Fail::Denied);
        }
        Ok(tx)
    }
    pub async fn fence(&self, g: &Guard, operation: &str) -> Result<()> {
        let mut tx = self.lock(g).await?;
        query("UPDATE ba_guard SET epoch=epoch+1,phase=1,operation=$1 WHERE k=$2")
            .bind(operation)
            .bind(&g.key)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn finish(&self, g: &Guard, operation: &str, delete: bool) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        let changed=query("UPDATE ba_guard SET phase=$1,operation='',g=$2 WHERE k=$3 AND g=$4 AND phase=1 AND operation=$5")
            .bind(if delete {2i64} else {0})
            .bind(if delete {token()} else {g.generation.clone()})
            .bind(&g.key)
            .bind(scope(g))
            .bind(operation)
            .execute(&mut *tx).await?;
        if changed.rows_affected() != 1 {
            return Err(Fail::Conflict);
        }
        if delete {
            for table in ["ba_doc", "ba_writer", "ba_receipt", "ba_change"] {
                query(&format!("DELETE FROM {table} WHERE g=$1"))
                    .bind(scope(g))
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }
    pub async fn load(&self, g: &Guard, schema: &[u8], seed: &[u8]) -> Result<Loaded> {
        let mut tx = self.lock(g).await?;
        query("INSERT INTO ba_doc(g,fields,head,base,snapshot,checksum) VALUES($1,$2,0,0,$3,$4) ON CONFLICT(g) DO NOTHING")
            .bind(scope(g))
            .bind(schema)
            .bind(seed)
            .bind(digest(g,0,"checkpoint",&[schema,seed]))
            .execute(&mut *tx).await?;
        let row = query("SELECT fields,head,base,snapshot,checksum FROM ba_doc WHERE g=$1")
            .bind(scope(g))
            .fetch_one(&mut *tx)
            .await?;
        if row.get::<Vec<u8>, _>(0) != schema {
            return Err(Fail::Schema);
        }
        let head: i64 = row.get(1);
        let base: i64 = row.get(2);
        let bytes: Vec<u8> = row.get(3);
        if row.get::<Vec<u8>, _>(4) != digest(g, base, "checkpoint", &[schema, &bytes]) {
            return Err(Fail::Unavailable);
        }
        let rows = query("SELECT rev,delta,checksum FROM ba_change WHERE g=$1 ORDER BY rev")
            .bind(scope(g))
            .fetch_all(&mut *tx)
            .await?;
        tx.commit().await?;
        let mut tail = vec![];
        let mut tail_size = 0;
        for row in rows {
            let rev: i64 = row.get(0);
            let data: Vec<u8> = row.get(1);
            if rev != base + tail.len() as i64 + 1
                || row.get::<Vec<u8>, _>(2) != digest(g, rev, "update", &[&data])
            {
                return Err(Fail::Unavailable);
            }
            tail_size += data.len();
            tail.push(data);
        }
        if head != base + tail.len() as i64 {
            return Err(Fail::Unavailable);
        }
        Ok(Loaded {
            bytes,
            tail,
            head,
            tail_size,
        })
    }
    pub async fn reserve(&self, g: &Guard, actor: &str, client: u32, writer: Id) -> Result<Id> {
        if self.postgres && writer == [0; 16] {
            let id = token();
            let (slot, owner, term) = self.stamp();
            let inserted=query("INSERT INTO ba_writer(g,w,actor,client,seq,expires)
              SELECT g,$4,$5,$6,1,$7 FROM ba_guard
              WHERE k=$1 AND g=$2 AND epoch=$3 AND phase=0
              AND ($9::bigint=-1 OR EXISTS (SELECT 1 FROM ba_slot s JOIN ba_host h ON h.id=s.owner
         WHERE s.slot=$9 AND s.owner=$10 AND s.term=$11
         AND h.expires>floor(extract(epoch from clock_timestamp())*1000)::bigint
         FOR SHARE OF s)) FOR SHARE
              ON CONFLICT(g,client) DO UPDATE SET w=excluded.w,actor=excluded.actor,seq=1,expires=excluded.expires
              WHERE ba_writer.expires<=$8")
                .bind(&g.key).bind(scope(g)).bind(g.epoch).bind(&id).bind(actor).bind(client as i64)
                .bind(now()+TTL).bind(now()).bind(slot).bind(owner).bind(term).execute(&self.pool).await?;
            if inserted.rows_affected() != 1 {
                self.active(g).await?;
                return Err(Fail::Conflict);
            }
            return parse_id(&id);
        }
        let mut tx = self.lock(g).await?;
        let id = if writer == [0; 16] {
            let id = token();
            query("DELETE FROM ba_writer WHERE g=$1 AND client=$2 AND expires<=$3")
                .bind(scope(g))
                .bind(client as i64)
                .bind(now())
                .execute(&mut *tx)
                .await?;
            let inserted=query("INSERT INTO ba_writer(g,w,actor,client,seq,expires) VALUES($1,$2,$3,$4,1,$5) ON CONFLICT DO NOTHING")
                .bind(scope(g))
                .bind(&id)
                .bind(actor)
                .bind(client as i64)
                .bind(now()+TTL)
                .execute(&mut *tx).await?;
            if inserted.rows_affected() != 1 {
                return Err(Fail::Conflict);
            }
            parse_id(&id)?
        } else {
            let renewed=query("UPDATE ba_writer SET expires=$1 WHERE g=$2 AND actor=$3 AND w=$4 AND client=$5 AND expires>$6")
                .bind(now()+TTL)
                .bind(scope(g))
                .bind(actor)
                .bind(format!("{:032x}",u128::from_be_bytes(writer)))
                .bind(client as i64)
                .bind(now())
                .execute(&mut *tx).await?;
            if renewed.rows_affected() != 1 {
                return Err(Fail::Expired);
            }
            writer
        };
        tx.commit().await?;
        Ok(id)
    }
    async fn inspect(tx: &mut Tx, g: &Guard, b: &Batch<'_>) -> Result<Check> {
        let row = query(
            "SELECT seq,client FROM ba_writer WHERE g=$1 AND w=$2 AND actor=$3 AND expires>$4",
        )
        .bind(scope(g))
        .bind(b.writer)
        .bind(b.actor)
        .bind(now())
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(Fail::Expired)?;
        let seq: i64 = row.get(0);
        if b.sequence < seq {
            let r = query(
                "SELECT rev,digest FROM ba_receipt WHERE g=$1 AND w=$2 AND seq=$3 AND actor=$4",
            )
            .bind(scope(g))
            .bind(b.writer)
            .bind(b.sequence)
            .bind(b.actor)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(Fail::Expired)?;
            if r.get::<Vec<u8>, _>(1) != Sha256::digest(b.bytes).to_vec() {
                return Err(Fail::Conflict);
            }
            Ok(Check::Saved(r.get(0)))
        } else if b.sequence == seq {
            Ok(Check::Pending(row.get::<i64, _>(1) as u32))
        } else {
            Err(Fail::Repair)
        }
    }
    pub async fn check(&self, g: &Guard, b: &Batch<'_>) -> Result<Check> {
        // Only a hint before validation. Never acknowledge a duplicate without the locked check.
        let candidate = query("SELECT client FROM ba_writer WHERE g=$1 AND w=$2 AND actor=$3 AND seq=$4 AND expires>$5")
            .bind(scope(g)).bind(b.writer).bind(b.actor).bind(b.sequence).bind(now())
            .fetch_optional(&self.pool).await?;
        if let Some(row) = candidate {
            return Ok(Check::Pending(row.get::<i64, _>(0) as u32));
        }

        let mut tx = self.lock(g).await?;
        let result = Self::inspect(&mut tx, g, b).await?;
        tx.commit().await?;
        Ok(result)
    }
    pub async fn commit(&self, g: &Guard, b: &Batch<'_>, head: i64) -> Result<i64> {
        let next = head.checked_add(1).ok_or(Fail::Limit)?;
        if self.postgres {
            let (slot, owner, term) = self.stamp();
            let committed = query(include_str!("postgres-commit.sql"))
                .bind(&g.key)
                .bind(scope(g))
                .bind(g.epoch)
                .bind(head)
                .bind(b.writer)
                .bind(b.actor)
                .bind(b.sequence)
                .bind(b.bytes)
                .bind(digest(g, next, "update", &[b.bytes]))
                .bind(Sha256::digest(b.bytes).to_vec())
                .bind(now())
                .bind(slot)
                .bind(owner)
                .bind(term)
                .fetch_optional(&self.pool)
                .await?;
            if let Some(row) = committed {
                return Ok(row.get(0));
            }
        }

        let mut tx = self.lock(g).await?;
        if let Check::Saved(r) = Self::inspect(&mut tx, g, b).await? {
            return Ok(r);
        }
        if self.postgres {
            return Err(Fail::Unavailable);
        }
        if query("UPDATE ba_doc SET head=head+1 WHERE g=$1 AND head=$2")
            .bind(scope(g))
            .bind(head)
            .execute(&mut *tx)
            .await?
            .rows_affected()
            != 1
        {
            return Err(Fail::Unavailable);
        }
        query("INSERT INTO ba_change(g,rev,delta,checksum) VALUES($1,$2,$3,$4)")
            .bind(scope(g))
            .bind(next)
            .bind(b.bytes)
            .bind(digest(g, next, "update", &[b.bytes]))
            .execute(&mut *tx)
            .await?;
        query(
            "INSERT INTO ba_receipt(g,w,seq,actor,rev,digest,created) VALUES($1,$2,$3,$4,$5,$6,$7)",
        )
        .bind(scope(g))
        .bind(b.writer)
        .bind(b.sequence)
        .bind(b.actor)
        .bind(next)
        .bind(Sha256::digest(b.bytes).to_vec())
        .bind(now())
        .execute(&mut *tx)
        .await?;
        query("UPDATE ba_writer SET seq=seq+1 WHERE g=$1 AND w=$2")
            .bind(scope(g))
            .bind(b.writer)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(next)
    }

    pub async fn retire(
        &self,
        g: &Guard,
        actor: &str,
        writer: &str,
        seq: i64,
        digest: &[u8],
    ) -> Result<(u8, i64)> {
        let mut tx = self.lock(g).await?;
        let grant = query("SELECT actor,seq FROM ba_writer WHERE g=$1 AND w=$2")
            .bind(scope(g))
            .bind(writer)
            .fetch_optional(&mut *tx)
            .await?;
        if grant
            .as_ref()
            .is_some_and(|r| r.get::<String, _>(0) != actor)
        {
            return Err(Fail::Denied);
        }
        let receipt =
            query("SELECT actor,rev,digest FROM ba_receipt WHERE g=$1 AND w=$2 AND seq=$3")
                .bind(scope(g))
                .bind(writer)
                .bind(seq)
                .fetch_optional(&mut *tx)
                .await?;
        let outcome = if seq == 0 {
            (0, 0)
        } else if let Some(r) = receipt {
            if r.get::<String, _>(0) != actor {
                return Err(Fail::Denied);
            }
            if r.get::<Vec<u8>, _>(2) == digest {
                (1, r.get(1))
            } else {
                (3, 0)
            }
        } else if grant.is_some_and(|r| r.get::<i64, _>(1) <= seq) {
            (2, 0)
        } else {
            (3, 0)
        };
        query("UPDATE ba_writer SET expires=0 WHERE g=$1 AND w=$2")
            .bind(scope(g))
            .bind(writer)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(outcome)
    }
    pub async fn checkpoint(&self, g: &Guard, rev: i64, fields: &[u8], data: &[u8]) -> Result<()> {
        let mut tx = self.lock(g).await?;
        if query(
            "UPDATE ba_doc SET base=$1,snapshot=$2,checksum=$3 WHERE g=$4 AND head=$5 AND base<$6",
        )
        .bind(rev)
        .bind(data)
        .bind(digest(g, rev, "checkpoint", &[fields, data]))
        .bind(scope(g))
        .bind(rev)
        .bind(rev)
        .execute(&mut *tx)
        .await?
        .rows_affected()
            != 1
        {
            return Err(Fail::Conflict);
        }
        query("DELETE FROM ba_change WHERE g=$1 AND rev<=$2")
            .bind(scope(g))
            .bind(rev)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn cleanup(&self) -> Result<()> {
        for sql in [
            "DELETE FROM ba_writer WHERE expires<$1",
            "DELETE FROM ba_receipt WHERE created<$1",
        ] {
            query(sql).bind(now() - TTL).execute(&self.pool).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    async fn store() -> Store {
        Store::start(
            &std::env::var("TEST_DATABASE_URL").unwrap_or_else(|_| "sqlite::memory:".into()),
        )
        .await
        .unwrap()
    }
    #[tokio::test]
    async fn postgres_handoff_rejects_old_terms_and_expired_hosts() {
        let db = store().await;
        if !db.postgres {
            return;
        }
        let owner = token();
        let slot = -2 - (rand::random::<u32>() as i64);
        query("INSERT INTO ba_host(id,address,expires,policy,sample) VALUES($1,$2,$3,'','')")
            .bind(&owner)
            .bind(&owner)
            .bind(now() + 60000)
            .execute(&db.pool)
            .await
            .unwrap();
        query("INSERT INTO ba_slot(slot,owner,term) VALUES($1,$2,1)")
            .bind(slot)
            .bind(&owner)
            .execute(&db.pool)
            .await
            .unwrap();
        let assigned = |term| {
            db.assigned(Some(Lease {
                owner: owner.clone(),
                slot,
                term,
            }))
        };
        let old = assigned(1);
        let g = db.guard(token()).await.unwrap();
        old.load(&g, b"fields", b"seed").await.unwrap();
        let writer = format!(
            "{:032x}",
            u128::from_be_bytes(old.reserve(&g, "ada", 22, [0; 16]).await.unwrap())
        );
        let b = Batch {
            actor: "ada",
            writer: &writer,
            sequence: 1,
            bytes: b"one",
        };
        query("UPDATE ba_slot SET term=2 WHERE slot=$1")
            .bind(slot)
            .execute(&db.pool)
            .await
            .unwrap();
        assert!(old.commit(&g, &b, 0).await.is_err());
        assert!(old.reserve(&g, "ben", 23, [0; 16]).await.is_err());
        let current = assigned(2);
        assert_eq!(current.commit(&g, &b, 0).await.unwrap(), 1);
        assert_eq!(current.commit(&g, &b, 0).await.unwrap(), 1);
        query("UPDATE ba_host SET expires=0 WHERE id=$1")
            .bind(&owner)
            .execute(&db.pool)
            .await
            .unwrap();
        assert!(
            current
                .commit(&g, &Batch { sequence: 2, ..b }, 1)
                .await
                .is_err()
        );
        assert!(current.checkpoint(&g, 1, b"fields", b"two").await.is_err());
        assert_eq!(db.load(&g, b"fields", b"").await.unwrap().tail, [b"one"]);
        query("DELETE FROM ba_slot WHERE slot=$1")
            .bind(slot)
            .execute(&db.pool)
            .await
            .unwrap();
        query("DELETE FROM ba_host WHERE id=$1")
            .bind(&owner)
            .execute(&db.pool)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn postgres_replica_start_does_not_lock_live_writers() {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
            return;
        };
        let db = Store::start(&url).await.unwrap();
        if !db.postgres {
            return;
        }
        let mut tx = db.pool.begin().await.unwrap();
        query("LOCK TABLE ba_receipt IN ROW EXCLUSIVE MODE")
            .execute(&mut *tx)
            .await
            .unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(3), Store::start(&url))
            .await
            .unwrap()
            .unwrap();
        tx.rollback().await.unwrap();
    }

    #[tokio::test]
    async fn simultaneous_first_joins_share_one_generation() {
        let db = store().await;
        for _ in 0..16 {
            let key = token();
            let joins = futures_util::future::try_join_all((0..12).map(|_| db.ensure(key.clone())))
                .await
                .unwrap();
            assert_eq!(joins.iter().filter(|(_, created)| *created).count(), 1);
            assert!(
                joins
                    .iter()
                    .all(|(guard, _)| guard == &joins[0].0 && guard.key == key)
            );
        }
    }

    #[tokio::test]
    async fn concurrent_initialization_scoping_and_fenced_deletion() {
        let db = store().await;
        let page = token();
        let a = db.guard(format!("org-a:{page}")).await.unwrap();
        let b = db.guard(format!("org-b:{page}")).await.unwrap();
        assert_ne!(a.generation, b.generation);
        let schema = b"\x01x\x01";
        let (first, second) =
            tokio::join!(db.load(&a, schema, b"one"), db.load(&a, schema, b"two"));
        assert_eq!(first.unwrap().bytes, second.unwrap().bytes);
        assert!(matches!(
            db.load(&a, b"\x01x\x04", b"").await,
            Err(Fail::Schema)
        ));
        db.fence(&a, "revoke").await.unwrap();
        assert!(db.reserve(&a, "ada", 1, [0; 16]).await.is_err());
        assert!(db.finish(&a, "another-operation", true).await.is_err());
        db.finish(&a, "revoke", true).await.unwrap();
        assert!(matches!(db.guard(a.key.clone()).await, Err(Fail::Deleted)));
        assert!(db.load(&a, schema, b"bad").await.is_err());
        assert_eq!(db.load(&b, schema, b"other").await.unwrap().bytes, b"other");
    }

    #[tokio::test]
    async fn reject_corrupt_tail_expired_grant_and_stale_checkpoint() {
        let db = store().await;
        let a = db.guard(token()).await.unwrap();
        let fields = b"\x01t\x01";
        db.load(&a, fields, b"seed").await.unwrap();
        let w = db.reserve(&a, "ben", 22, [0; 16]).await.unwrap();
        let name = format!("{:032x}", u128::from_be_bytes(w));
        let b = Batch {
            actor: "ben",
            writer: &name,
            sequence: 1,
            bytes: b"delta",
        };
        assert_eq!(db.commit(&a, &b, 0).await.unwrap(), 1);
        assert_eq!(db.commit(&a, &b, 0).await.unwrap(), 1);
        assert!(db.checkpoint(&a, 0, fields, b"old").await.is_err());
        query("UPDATE ba_change SET delta=$1 WHERE g=$2")
            .bind(&b"Delta"[..])
            .bind(scope(&a))
            .execute(&db.pool)
            .await
            .unwrap();
        assert!(matches!(
            db.load(&a, fields, b"").await,
            Err(Fail::Unavailable)
        ));
        query("UPDATE ba_writer SET expires=0 WHERE g=$1")
            .bind(scope(&a))
            .execute(&db.pool)
            .await
            .unwrap();
        assert!(matches!(
            db.commit(&a, &Batch { sequence: 2, ..b }, 1).await,
            Err(Fail::Expired)
        ));
        assert!(matches!(
            db.reserve(&a, "ben", 22, w).await,
            Err(Fail::Expired)
        ));
    }
}
