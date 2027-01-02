mod fleet;
pub(crate) mod link;
mod resources;
mod rollout;
pub(crate) mod scaling;
use crate::storage::Lease;
use crate::{
    document::{self, Document},
    presence::{Members, Out, Peer},
    storage::{Guard, Store, now},
    wire::*,
};
use axum::{
    Json, Router,
    extract::{
        DefaultBodyLimit, Path, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
};
use futures_util::{SinkExt, StreamExt};
use scaling::{Controller, Metrics};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    env,
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicBool, AtomicI64, AtomicU32, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot, watch},
    time::{interval, sleep, timeout},
};

#[derive(serde::Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    pub guard: Guard,
    pub actor: String,
    pub person: String,
    pub tab: String,
    pub name: String,
    pub edit: bool,
    pub presence: u8,
    #[serde(default)]
    pub limits: [u32; 4],
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub observer: bool,
    pub schema: Vec<u8>,
    #[serde(default)]
    pub seed: Mutex<Vec<u8>>,
    #[serde(default)]
    pub validate: bool,
    #[serde(default)]
    pub validate_metadata: bool,
    pub ttl: u64,
}
struct Ticket {
    grant: Grant,
    expires: i64,
}
struct Verify {
    key: String,
    metadata: bool,
    data: Vec<u8>,
    result: oneshot::Sender<bool>,
}
#[derive(Clone, Default)]
pub struct Policy(Arc<Mutex<Option<mpsc::Sender<Verify>>>>);
impl Policy {
    pub async fn check(&self, g: &Grant, bytes: &[u8]) -> Result<()> {
        self.verify(g, bytes, false).await
    }
    async fn verify(&self, g: &Grant, bytes: &[u8], metadata: bool) -> Result<()> {
        let tx = self.0.lock().unwrap().clone().ok_or(Fail::Unavailable)?;
        let (callback, rx) = oneshot::channel();
        tx.try_send(Verify {
            key: g.guard.key.clone(),
            metadata,
            data: bytes.to_vec(),
            result: callback,
        })
        .map_err(|_| Fail::Unavailable)?;
        match timeout(Duration::from_secs(5), rx).await {
            Ok(Ok(true)) => Ok(()),
            Ok(Ok(false)) => Err(Fail::Invalid),
            _ => Err(Fail::Unavailable),
        }
    }
    async fn connect(&self, mut socket: WebSocket) {
        let (tx, mut rx) = mpsc::channel::<Verify>(32);
        *self.0.lock().unwrap() = Some(tx);
        loop {
            tokio::select! {
                incoming = socket.recv() => if !matches!(incoming, Some(Ok(Message::Pong(_)))) {break},
                job = rx.recv() => {
                    let Some(Verify{key,metadata,data,result}) = job else {break};
                    if result.is_closed() { continue }
                    let size = (key.len() as u32).to_le_bytes();
                    let raw = [&size[..], key.as_bytes(), &[u8::from(metadata)], &data].concat();
                    let answer = async {
                        socket.send(Message::Binary(raw.into())).await.ok()?;
                        let Message::Text(verdict) = socket.recv().await?.ok()? else {return None};
                        Some(verdict.as_str()=="allow")
                    };
                    let Ok(Some(allowed)) = timeout(Duration::from_secs(5),answer).await else {break};
                    let _ = result.send(allowed);
                }
            }
        }
    }
}
impl IntoResponse for Fail {
    fn into_response(self) -> Response {
        let status = match self {
            Fail::Denied => StatusCode::FORBIDDEN,
            Fail::Generation | Fail::Conflict => StatusCode::CONFLICT,
            Fail::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
            Fail::Deleted => StatusCode::NOT_FOUND,
            Fail::Limit => StatusCode::TOO_MANY_REQUESTS,
            _ => StatusCode::BAD_REQUEST,
        };
        (status, Json(json!({"code":self as u8}))).into_response()
    }
}
struct Job {
    started: Instant,
    id: u32,
    g: Arc<Grant>,
    p: Packet,
    _bytes: OwnedSemaphorePermit,
}
struct Room {
    metrics: Arc<Metrics>,
    lease: Option<Lease>,
    members: Mutex<Members>,
    send: mpsc::Sender<Job>,
    budget: Arc<Semaphore>,
    invalid: AtomicBool,
    head: AtomicI64,
    membership: Arc<tokio::sync::Notify>,
}
impl Drop for Room {
    fn drop(&mut self) {
        self.metrics.rooms.fetch_sub(1, Ordering::Relaxed);
    }
}
struct Hub {
    documents: tokio::runtime::Handle,
    metrics: Arc<Metrics>,
    controller: Mutex<Controller>,
    fleet: Option<fleet::Fleet>,
    store: Store,
    secret: String,
    origin: String,
    policy: Policy,
    tickets: Mutex<HashMap<String, Ticket>>,
    rooms: Mutex<HashMap<(String, i64, i64), Weak<Room>>>,
    sequence: AtomicU32,
}
impl Hub {
    fn room(&self, g: &Guard, lease: Option<Lease>) -> Arc<Room> {
        let mut rooms = self.rooms.lock().unwrap();
        let key = (
            g.generation.clone(),
            g.epoch,
            lease.as_ref().map_or(0, |l| l.term),
        );
        if let Some(x) = rooms.get(&key).and_then(Weak::upgrade) {
            return x;
        }
        let (send, rx) = mpsc::channel(1024);
        self.metrics.rooms.fetch_add(1, Ordering::Relaxed);
        let room = Arc::new(Room {
            metrics: self.metrics.clone(),
            lease: lease.clone(),
            members: Mutex::new(Members::default()),
            send,
            budget: Arc::new(Semaphore::new(32 * 1024 * 1024)),
            invalid: AtomicBool::new(false),
            head: AtomicI64::new(0),
            membership: Arc::new(tokio::sync::Notify::new()),
        });
        rooms.insert(key, Arc::downgrade(&room));
        self.documents.spawn(work(
            Arc::downgrade(&room),
            rx,
            self.store.assigned(lease),
            self.policy.clone(),
        ));
        room
    }
    fn stop(&self, g: &Guard) {
        for ((generation, epoch, _), r) in self.rooms.lock().unwrap().iter() {
            if generation == &g.generation
                && *epoch == g.epoch
                && let Some(room) = r.upgrade()
            {
                room.stop()
            }
        }
        self.tickets
            .lock()
            .unwrap()
            .retain(|_, ticket| ticket.grant.guard != *g);
    }
}
impl Room {
    fn stop(&self) {
        self.invalid.store(true, Ordering::Release);
        for peer in self.members.lock().unwrap().peers.values() {
            peer.close()
        }
    }
}
async fn work(weak: Weak<Room>, mut rx: mpsc::Receiver<Job>, store: Store, policy: Policy) {
    let mut doc = None;
    let Some(wakeup) = weak.upgrade().map(|r| r.membership.clone()) else {
        return;
    };
    loop {
        let job = tokio::select! {
            job = rx.recv() => match job { Some(job) => job, None => break },
            _ = wakeup.notified(), if doc.is_some() => {
                let Some(room) = weak.upgrade() else {break};
                if !room.members.lock().unwrap().peers.values().any(|p| p.documents) {
                    doc = None;
                }
                continue;
            }
        };
        let Some(room) = weak.upgrade() else { break };
        let Job { id, g, p, .. } = &job;
        if room.invalid.load(Ordering::Acquire) {
            break;
        }
        let prior = room
            .members
            .lock()
            .unwrap()
            .peers
            .get(id)
            .map(|s| (s.documents, s.writer));
        let Some((open, writer)) = prior else {
            continue;
        };
        let answer = async {
            if g.schema.is_empty() {
                return Err(Fail::Denied);
            }
            if p.tag == RETIRE && !open {
                return document::retire(&store, g, p).await;
            }
            if !open && p.tag == OPEN {
                if doc.is_none() {
                    doc = Some(Document::load(&store, g, &policy).await?)
                }
                return doc.as_mut().unwrap().open(&store, g, p).await;
            }
            if open && p.tag == CHANGE && writer != [0; 16] && p.body.starts_with(&writer) {
                return doc
                    .as_mut()
                    .ok_or(Fail::Unavailable)?
                    .change(&store, g, p, &policy)
                    .await;
            }
            Err(Fail::Denied)
        }
        .await;
        if room.invalid.load(Ordering::Acquire) {
            break;
        }
        let Ok(generation) = parse_id(&g.guard.generation) else {
            break;
        };
        let mut members = room.members.lock().unwrap();
        match answer {
            Ok(reply) => {
                if let Some(me) = members.peers.get_mut(id) {
                    if reply.message.tag == BASE {
                        me.documents = true;
                        *g.seed.lock().unwrap() = Vec::new();
                        me.writer.copy_from_slice(&reply.message.body[9..25]);
                    }
                    me.reply(&reply.message, generation);
                }
                if let Some(push) = reply.publish {
                    room.metrics.edit(job.started.elapsed());
                    for frame in push.frames(generation) {
                        members.publish(*id, Message::Binary(frame));
                    }
                }
                if let Some(d) = doc.as_ref() {
                    room.head.store(d.head(), Ordering::Release);
                }
            }
            Err(error) => {
                if let Some(me) = members.peers.get(id) {
                    me.reply(&p.fault(error), generation);
                }
                if error == Fail::Unavailable {
                    // An uncertain database outcome must be reloaded under the guard.
                    for peer in members.peers.values() {
                        if peer.documents {
                            peer.close()
                        }
                    }
                    doc = None;
                }
            }
        }
        if !members.peers.values().any(|p| p.documents) {
            doc = None;
        }
    }
}
fn is_secret(s: &str, token: &str) -> bool {
    use sha2::{Digest, Sha256};
    Sha256::digest(s) == Sha256::digest(token)
}
fn protocol(h: &HeaderMap, prefix: &str) -> Result<String> {
    h.get("sec-websocket-protocol")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').find_map(|p| p.trim().strip_prefix(prefix)))
        .map(str::to_owned)
        .ok_or(Fail::Denied)
}
async fn policy(
    State(h): State<Arc<Hub>>,
    ws: WebSocketUpgrade,
    headers: HeaderMap,
) -> Result<Response> {
    if !is_secret(&protocol(&headers, "policy.")?, &h.secret) {
        return Err(Fail::Denied);
    }
    Ok(ws
        .protocols(["better-apps-policy"])
        .on_upgrade(move |ws| async move { h.policy.connect(ws).await }))
}
async fn connect(
    State(hub): State<Arc<Hub>>,
    Path(room_id): Path<String>,
    ws: WebSocketUpgrade,
    headers: HeaderMap,
) -> Result<Response> {
    if let Some(origin) = headers.get("origin")
        && origin != hub.origin.as_str()
    {
        return Err(Fail::Denied);
    }
    let key = protocol(&headers, "ticket.")?;
    let t = if hub.fleet.is_some() {
        fleet::redeem(&hub.store, &key).await?
    } else {
        hub.tickets
            .lock()
            .unwrap()
            .remove(&key)
            .ok_or(Fail::Denied)?
    };
    if crate::storage::room_id(&t.grant.guard.key) != room_id {
        return Err(Fail::Denied);
    }
    if t.expires <= now() {
        return Err(Fail::Expired);
    }
    if let Some(fleet) = &hub.fleet {
        fleet.activate(&hub, &t.grant.guard).await?;
    }
    let route = hub
        .fleet
        .as_ref()
        .map(|f| f.route(&t.grant.guard.key))
        .transpose()?;
    let remote = route.as_ref().filter(|route| {
        hub.fleet
            .as_ref()
            .is_some_and(|f| f.id != route.lease.owner)
    });
    let transport = if let Some(route) = remote {
        let pipe = hub.fleet.as_ref().unwrap().links.open(&hub, route).await?;
        Some((pipe, route.lease.term))
    } else {
        None
    };
    let room = if transport.is_none() {
        Some(hub.room(&t.grant.guard, route.map(|r| r.lease)))
    } else {
        None
    };
    // Register the room before the final access check so a concurrent fence sees it.
    hub.store.active(&t.grant.guard).await?;
    if let (Some(fleet), Some(lease)) = (&hub.fleet, room.as_ref().and_then(|r| r.lease.as_ref())) {
        fleet.local(&t.grant, lease.term)?;
    }
    let id = hub.sequence.fetch_add(1, Ordering::Relaxed);
    Ok(ws
        .read_buffer_size(1024)
        .write_buffer_size(1024)
        .max_message_size(FRAME)
        .max_frame_size(FRAME)
        .protocols(["better-apps-collaboration"])
        .on_upgrade(move |socket| async move {
            let _active = hub.metrics.sockets.enter();
            if let Some((pipe, term)) = transport {
                pipe.relay(socket, id, term, t.grant).await;
            } else if let Some(room) = room {
                session(
                    Endpoint::Local(Box::new(socket)),
                    room,
                    id,
                    Arc::new(t.grant),
                    hub.policy.clone(),
                )
                .await
            }
        }))
}

enum Endpoint {
    Local(Box<WebSocket>),
    Remote(link::Recipient, mpsc::Receiver<Out>),
}
async fn session(endpoint: Endpoint, room: Arc<Room>, id: u32, g: Arc<Grant>, policy: Policy) {
    let Ok(generation) = parse_id(&g.guard.generation) else {
        return;
    };
    let (tx, mut rx) = mpsc::channel::<Out>(512);
    let (stop, mut quit) = watch::channel(false);
    let mut transfer = Transfer::default();
    let start = Instant::now();
    let (mut sink, mut source, mut inbox, remote) = match endpoint {
        Endpoint::Local(socket) => {
            let (sink, source) = (*socket).split();
            (Some(sink), Some(source), None, None)
        }
        Endpoint::Remote(peer, inbox) => (None, None, Some(inbox), Some(peer)),
    };
    let member = Peer {
        remote,
        metrics: room.metrics.clone(),
        grant: g.clone(),
        writer: [0; 16],
        documents: false,
        tx,
        stop,
        budget: Arc::new(Semaphore::new(16 * 1024 * 1024)),
        cursor: vec![],
        state: json!({}),
        last: start,
        rate: (start, 0),
    };
    {
        let mut peers = room.members.lock().unwrap();
        if room.invalid.load(Ordering::Acquire) {
            return;
        }
        peers.add(id, member);
    }
    let mut ticks = interval(Duration::from_secs(15));
    ticks.tick().await;
    let expiry = sleep(Duration::from_millis(g.ttl));
    tokio::pin!(expiry);
    let typing = sleep(Duration::ZERO);
    tokio::pin!(typing);
    let mut typing_deadline = false;
    let mut last_seen = Instant::now();
    let writes = async {
        let Some(sink) = sink.as_mut() else {
            return std::future::pending::<()>().await;
        };
        while let Some(Out(msg, _bytes)) = rx.recv().await {
            // Flush immediately when caught up. Drain already queued frames in one write.
            let write = async {
                sink.feed(msg).await?;
                for _ in 1..32 {
                    let Ok(Out(next, _)) = rx.try_recv() else {
                        break;
                    };
                    sink.feed(next).await?;
                }
                sink.flush().await
            };
            if !matches!(timeout(Duration::from_secs(30), write).await, Ok(Ok(()))) {
                break;
            }
        }
    };
    tokio::pin!(writes);
    loop {
        tokio::select! {
            biased;
            _ = quit.changed() => break,
            _ = &mut expiry => break,
            _ = &mut writes => break,
            _ = &mut typing, if typing_deadline => {
                typing_deadline = false;
                room.members.lock().unwrap().expire_typing(id);
            }
            _ = ticks.tick() => {
                if transfer.expired() || last_seen.elapsed() > Duration::from_secs(45) {break}
                let members = room.members.lock().unwrap();
                if let Some(me) = members.peers.get(&id) {
                    me.send(Message::Ping(Default::default()));
                    if me.documents {
                        let head = room.head.load(Ordering::Acquire).to_le_bytes();
                        me.reply(&packet(HEAD, &[&head]), generation)
                    }
                }
            }
            incoming = async {
                if let Some(source)=source.as_mut(){source.next().await.and_then(|m|m.ok())}
                else {inbox.as_mut()?.recv().await.map(|out|out.0)}
            } => {
                let Some(msg) = incoming else {break};
                last_seen = Instant::now();
                match msg {
                    Message::Text(text) if text.as_str()=="ping" => {
                        if let Some(me)=room.members.lock().unwrap().peers.get(&id) {
                            me.send(Message::Text("pong".into()));
                        }
                    }
                    Message::Close(_) => break,
                    Message::Ping(_) | Message::Pong(_) => {}
                    Message::Binary(bytes) if bytes.first().is_some_and(|tag| *tag>=OPEN) => {
                        let p = match transfer.feed(&bytes, generation) {
                            Ok(None) => continue,
                            Ok(Some(p)) => p,
                            Err(_) => break
                        };
                        let Ok(permit) = room.budget.clone().try_acquire_many_owned(p.body.len() as u32) else {break};
                        if room.send.try_send(Job{started:Instant::now(),id, g:g.clone(), p, _bytes:permit}).is_err() {break}
                    }
                    other => {
                        let started=Instant::now();let state = matches!(other,Message::Text(_));
                        if g.validate_metadata && let Message::Text(text) = &other {
                            if g.observer || text.len()>10240 { break }
                            let Ok(object)=serde_json::from_str::<Value>(text) else {break};
                            if let Some(meta)=object.get("metadata"){
                                let payload=meta.to_string();
                                if payload.len()>4096 || g.presence & 16 == 0 {break}
                                if policy.verify(&g,payload.as_bytes(),true).await.is_err(){continue}
                                if room.invalid.load(Ordering::Acquire) || expiry.is_elapsed() {break}
                            }
                        }
                        let mut members = room.members.lock().unwrap();
                        if members.update(id,other).is_err() {break}
                        room.metrics.presence(started.elapsed());
                        if state {
                            typing_deadline = members.peers[&id].state["typing"] == true;
                            typing.as_mut().reset(tokio::time::Instant::now()+Duration::from_secs(3));
                        }
                    }
                }
            }
        }
    }
    room.members.lock().unwrap().remove(id);
    room.membership.notify_one();
}
pub async fn serve(
    documents: tokio::runtime::Handle,
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let secret = env::var("COLLAB_SECRET")?;
    if secret.len() < 32
        || !secret
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err("COLLAB_SECRET needs at least 32 URL-safe characters".into());
    }
    let database = env::var("DATABASE_URL")?;
    let rules = fleet::rules()?;
    let fleet = match env::var("COLLAB_PEER") {
        Ok(addr) => {
            let addr: std::net::SocketAddr = addr.parse()?;
            if addr.ip().is_unspecified() || addr.port() == 0 {
                return Err("COLLAB_PEER requires a reachable private IP address and port".into());
            }
            if database.starts_with("sqlite:") {
                return Err("Set DATABASE_URL to PostgreSQL for distributed rooms".into());
            }
            let listener = env::var("COLLAB_PEER_LISTEN").map_or(Ok(addr), |v| v.parse())?;
            let dialer = env::var("COLLAB_PEER_DIALER")
                .ok()
                .map(|v| v.parse())
                .transpose()?;
            Some(fleet::Fleet::new(
                addr,
                listener,
                dialer,
                env::var("COLLAB_RELEASE").ok(),
            ))
        }
        Err(env::VarError::NotPresent) => None,
        _ => return Err("COLLAB_PEER must contain a private IP address and port".into()),
    };
    let owner = crate::storage::Ownership::acquire(&database, fleet.is_some())
        .await
        .map_err(|_| "Cannot acquire the collaboration store lock")?;
    let store = documents
        .spawn(async move { Store::start(&database).await })
        .await?
        .map_err(|_| "Cannot open collaboration store")?;
    let hub = Arc::new(Hub {
        documents,
        fleet,
        metrics: Arc::new(Metrics::new(rules)),
        controller: Mutex::default(),
        store,
        secret,
        origin: env::var("COLLAB_ORIGIN")?,
        policy: Policy::default(),
        tickets: Mutex::new(HashMap::new()),
        rooms: Mutex::new(HashMap::new()),
        sequence: AtomicU32::new(1),
    });
    let listener = tokio::net::TcpListener::bind(
        env::var("COLLAB_LISTEN").unwrap_or_else(|_| "127.0.0.1:8091".into()),
    )
    .await?;
    fleet::start(&hub).await?;
    let gc = hub.clone();
    tokio::spawn(async move {
        let mut ticks = interval(Duration::from_secs(60));
        loop {
            ticks.tick().await;
            gc.tickets.lock().unwrap().retain(|_, t| t.expires > now());
            gc.rooms.lock().unwrap().retain(|_, r| r.strong_count() > 0);
            if gc.store.cleanup().await.is_err()
                || gc.fleet.is_some() && fleet::sweep(&gc.store).await.is_err()
            {
                eprintln!("Could not expire collaboration receipts")
            }
        }
    });
    let app = Router::new()
        .route("/health", get(|| async { "ok" }))
        .merge(resources::routes(&hub))
        .route("/rooms/{room_id}/connections", get(connect))
        .route("/validation-streams", get(policy))
        .layer(DefaultBodyLimit::max(36 * 1024 * 1024))
        .with_state(hub.clone());
    use axum::serve::ListenerExt;
    let service = axum::serve(
        listener.tap_io(|socket| {
            let _ = socket.set_nodelay(true);
        }),
        app,
    );
    tokio::select! {
        result=service.into_future()=>result?,
        _=fleet::shutdown()=>fleet::leave(&hub).await,
        _=fleet::run(&hub)=>return Err("Could not renew collaboration ownership".into()),
        _=owner.lost()=>return Err("Lost the collaboration store session".into()),
    }
    Ok(())
}
