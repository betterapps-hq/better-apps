//! One expiry per process covers all its partition terms. No heartbeat touches a room row.
use super::{
    Grant, Hub, Ticket, link,
    scaling::{Rules, Sample},
};
use crate::{
    storage::{Guard, Lease, Store, room_id},
    wire::*,
};
use sqlx::{Row, query};
use std::{
    collections::BTreeMap,
    net::SocketAddr,
    sync::{
        Arc, RwLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{net::TcpListener, time::timeout};

#[derive(Clone)]
pub(super) struct Route {
    pub address: SocketAddr,
    pub lease: Lease,
}
pub(super) struct Fleet {
    pub id: String,
    address: SocketAddr,
    listener: SocketAddr,
    pub dialer: Option<SocketAddr>,
    release: Option<String>,
    state: tokio::sync::Mutex<State>,
    routes: RwLock<Vec<Route>>,
    standby: AtomicBool,
    pub links: link::Links,
}
#[derive(Default)]
struct State {
    members: Vec<(String, bool)>,
    promoted: bool,
}
impl Fleet {
    pub fn new(
        address: SocketAddr,
        listener: SocketAddr,
        dialer: Option<SocketAddr>,
        release: Option<String>,
    ) -> Self {
        Self {
            id: token(),
            address,
            listener,
            dialer,
            release,
            state: Default::default(),
            routes: RwLock::new(vec![]),
            standby: AtomicBool::new(false),
            links: link::Links::default(),
        }
    }
    pub fn route(&self, key: &str) -> Result<Route> {
        let routes = self.routes.read().unwrap();
        if routes.is_empty() {
            return Err(Fail::Unavailable);
        }
        let n = u32::from_be_bytes(sha2_digest(key));
        Ok(routes[n as usize % routes.len()].clone())
    }
    pub fn local(&self, grant: &Grant, term: i64) -> Result<Lease> {
        let route = self.route(&grant.guard.key)?;
        if route.lease.owner != self.id || route.lease.term != term {
            return Err(Fail::Unavailable);
        }
        Ok(route.lease)
    }
    pub async fn activate(&self, hub: &Hub, guard: &Guard) -> Result<()> {
        if !self.standby.load(Ordering::Acquire) {
            return Ok(());
        }
        hub.store.active(guard).await?;
        timeout(
            Duration::from_secs(3),
            self.renew(hub, Sample::default(), false, true),
        )
        .await
        .map_err(|_| Fail::Unavailable)??;
        Ok(())
    }
    async fn renew(
        &self,
        hub: &Hub,
        mut sample: Sample,
        first: bool,
        activate: bool,
    ) -> Result<Vec<Sample>> {
        let mut state = self.state.lock().await;
        if activate && !self.standby.load(Ordering::Acquire) {
            return Ok(vec![]);
        }
        sample.release = self.release.clone();
        sample.promoted = state.promoted || activate;
        let rules = &hub.metrics.rules;
        let mut tx = hub.store.pool.begin().await?;
        query("SELECT 1 FROM pg_advisory_xact_lock(hashtext('better-apps/collaboration/routes'))")
            .execute(&mut *tx)
            .await?;
        let removed=query(
            "DELETE FROM ba_host WHERE expires<=floor(extract(epoch from clock_timestamp())*1000)::bigint"
        ).execute(&mut *tx).await?.rows_affected();
        let policy = room_id(
            &serde_json::to_string(&(
                rules,
                &hub.origin,
                &hub.secret,
                self.release.is_some(),
                "peer-1",
            ))
            .unwrap(),
        );
        sample.address = Some(self.address.to_string());
        let data = serde_json::to_string(&sample).unwrap();
        if first {
            query(
                "INSERT INTO ba_host(id,address,expires,policy,sample)
                 VALUES($1,$2,floor(extract(epoch from clock_timestamp())*1000)::bigint+10000,$3,$4)"
            )
            .bind(&self.id)
            .bind(self.address.to_string())
            .bind(&policy)
            .bind(data)
            .execute(&mut *tx).await?;
        } else {
            let result=query(
                "UPDATE ba_host
                 SET sample=$2,expires=floor(extract(epoch from clock_timestamp())*1000)::bigint+10000
                 WHERE id=$1 AND expires>floor(extract(epoch from clock_timestamp())*1000)::bigint"
            ).bind(&self.id).bind(data).execute(&mut *tx).await?;
            if result.rows_affected() != 1 {
                return Err(Fail::Expired);
            }
        }
        let hosts = query("SELECT policy,sample,id FROM ba_host ORDER BY id")
            .fetch_all(&mut *tx)
            .await?;
        let mut samples = Vec::with_capacity(hosts.len());
        let mut ids = Vec::with_capacity(hosts.len());
        let mut releases = BTreeMap::new();
        for row in hosts {
            if row.get::<String, _>(0) != policy {
                return Err(Fail::Conflict);
            }
            let id: String = row.get(2);
            let sample: Sample =
                serde_json::from_str(&row.get::<String, _>(1)).map_err(|_| Fail::Invalid)?;
            ids.push((id.clone(), sample.promoted));
            if let Some(release) = &sample.release {
                releases.insert(id, release.clone());
            }
            samples.push(sample);
        }
        if !first && removed == 0 && ids == state.members {
            tx.commit().await?;
            return Ok(samples);
        }
        if first || removed > 0 || activate {
            let size: i64 = query("SELECT count(*) FROM ba_slot")
                .fetch_one(&mut *tx)
                .await?
                .get(0);
            if size != 0 && size != rules.partitions as i64 {
                return Err(Fail::Conflict);
            }
            let transferred = self.release.is_some()
                && super::rollout::transfer(
                    &mut tx,
                    &releases,
                    activate.then_some(self.id.as_str()),
                )
                .await?;
            if !transferred {
                // Rendezvous hashing changes only the winners of a join or departure.
                query(
                    "INSERT INTO ba_slot(slot,owner,term)
                SELECT i, (SELECT id FROM ba_host ORDER BY md5(i::text||':'||id) DESC,id LIMIT 1),1
                FROM generate_series(0::bigint,$1::bigint-1) AS i
                ON CONFLICT(slot) DO UPDATE SET owner=excluded.owner,term=ba_slot.term+1
                WHERE ba_slot.owner<>excluded.owner",
                )
                .bind(rules.partitions as i64)
                .execute(&mut *tx)
                .await?;
            }
        }
        let rows = query(
            "SELECT slot,owner,term,address FROM ba_slot JOIN ba_host ON owner=id ORDER BY slot",
        )
        .fetch_all(&mut *tx)
        .await?;
        if rows.len() != rules.partitions as usize {
            return Err(Fail::Unavailable);
        }
        let mut routes = Vec::with_capacity(rows.len());
        for row in rows {
            let lease = Lease {
                slot: row.get(0),
                owner: row.get(1),
                term: row.get(2),
            };
            routes.push(Route {
                address: row.get::<String, _>(3).parse().map_err(|_| Fail::Invalid)?,
                lease,
            });
        }
        tx.commit().await?;
        let mut cached = self.routes.write().unwrap();
        if cached.iter().zip(&routes).any(|(a, b)| a.lease != b.lease) {
            self.links.retain(&routes);
            for room in hub
                .rooms
                .lock()
                .unwrap()
                .values()
                .filter_map(|r| r.upgrade())
            {
                if let Some(l) = &room.lease
                    && *l != routes[l.slot as usize].lease
                {
                    room.stop()
                }
            }
        }
        let owns = routes.iter().any(|route| route.lease.owner == self.id);
        state.promoted |= activate;
        state.members = ids;
        *cached = routes;
        // An old owner losing its last partition must never claim it back on reconnect.
        if first || owns || activate {
            self.standby
                .store(first && self.release.is_some() && !owns, Ordering::Release);
        }
        Ok(samples)
    }
}
fn sha2_digest(key: &str) -> [u8; 4] {
    use sha2::{Digest, Sha256};
    Sha256::digest(key.as_bytes())[..4].try_into().unwrap()
}

pub(super) async fn issue(store: &Store, key: &str, g: &Grant) -> Result<()> {
    let payload = serde_json::to_vec(g).map_err(|_| Fail::Invalid)?;
    query("INSERT INTO ba_ticket(digest,payload,expires) VALUES($1,$2,floor(extract(epoch from clock_timestamp())*1000)::bigint+60000)")
        .bind(room_id(key)).bind(payload).execute(&store.pool).await?;
    Ok(())
}
pub(super) async fn redeem(store: &Store, key: &str) -> Result<Ticket> {
    let row=query("DELETE FROM ba_ticket WHERE digest=$1 AND expires>floor(extract(epoch from clock_timestamp())*1000)::bigint RETURNING payload")
        .bind(room_id(key)).fetch_optional(&store.pool).await?.ok_or(Fail::Denied)?;
    let grant = serde_json::from_slice(&row.get::<Vec<u8>, _>(0)).map_err(|_| Fail::Invalid)?;
    Ok(Ticket {
        grant,
        expires: i64::MAX,
    })
}
pub(super) async fn sweep(store: &Store) -> Result<()> {
    query("DELETE FROM ba_ticket WHERE expires<=floor(extract(epoch from clock_timestamp())*1000)::bigint").execute(&store.pool).await?;
    Ok(())
}
async fn tick(hub: &Hub, sample: Sample, first: bool) -> Result<()> {
    let samples = if let Some(f) = &hub.fleet {
        timeout(Duration::from_secs(4), f.renew(hub, sample, first, false))
            .await
            .map_err(|_| Fail::Unavailable)??
    } else {
        vec![sample]
    };
    hub.controller
        .lock()
        .unwrap()
        .observe(&hub.metrics.rules, &samples, Instant::now());
    Ok(())
}
pub(super) async fn start(hub: &Arc<Hub>) -> std::result::Result<(), Box<dyn std::error::Error>> {
    if let Some(f) = &hub.fleet {
        let listener = TcpListener::bind(f.listener).await?;
        tokio::spawn(link::accept(hub.clone(), listener));
        if f.release.is_some() {
            link::check_peers(hub)
                .await
                .map_err(|_| "Cannot reach a live Collaboration peer")?;
        }
    }
    tick(hub,Sample::default(),true).await.map_err(|e|match e{
        Fail::Conflict=>"Match COLLAB_SCALING, COLLAB_ORIGIN, COLLAB_SECRET and the store's partition count across replicas",
        _=>"Cannot register collaboration replica. Check PostgreSQL and use a unique COLLAB_PEER address"
    })?;
    Ok(())
}
pub(super) async fn run(hub: &Hub) {
    let refresh = Duration::from_millis(hub.metrics.rules.refresh_interval_ms);
    let mut last = Instant::now();
    loop {
        tokio::time::sleep(refresh).await;
        let s = hub.metrics.sample(last.elapsed());
        last = Instant::now();
        if tick(hub, s, false).await.is_err() {
            break;
        }
    }
}
pub(super) fn rules() -> std::result::Result<Rules, String> {
    match std::env::var("COLLAB_SCALING") {
        Ok(s) => Rules::parse(&s),
        Err(std::env::VarError::NotPresent) => Ok(Rules::default()),
        _ => Err("COLLAB_SCALING must be UTF-8 JSON".into()),
    }
}
pub(super) async fn shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate()).expect("SIGTERM");
        tokio::select! {_=term.recv()=>{},_=tokio::signal::ctrl_c()=>{}}
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}
pub(super) async fn leave(hub: &Hub) {
    let Some(fleet) = &hub.fleet else { return };
    for room in hub
        .rooms
        .lock()
        .unwrap()
        .values()
        .filter_map(|r| r.upgrade())
    {
        room.stop()
    }
    // On a failed release the next owner waits for the normal lease expiry.
    let _ = timeout(
        Duration::from_secs(2),
        query("UPDATE ba_host SET expires=0 WHERE id=$1")
            .bind(&fleet.id)
            .execute(&hub.store.pool),
    )
    .await;
}
