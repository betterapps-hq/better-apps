//! One ordered, bounded peer connection per gateway/owner pair. A stream binds a single
//! authorized grant and partition term until either side closes it. Deploy over a private,
//! encrypted network. Peer authentication uses a single-use, database-backed challenge.
use super::{Endpoint, Grant, Hub, Out, fleet::Route, session};
use crate::{
    storage::{Guard, room_id},
    wire::*,
};
use axum::extract::ws::{Message, WebSocket};
use sqlx::{Row, query};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex, atomic::Ordering},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, BufReader, BufWriter},
    net::{TcpListener, TcpStream},
    sync::{OwnedSemaphorePermit, Semaphore, mpsc, watch},
    time::{interval, timeout},
};

const JOIN: u8 = 1;
const LEAVE: u8 = 2;
const TEXT: u8 = 3;
const BINARY: u8 = 4;
const PING: u8 = 5;
const PONG: u8 = 6;
const KEEPALIVE: u8 = 7;
const FENCE: u8 = 8;
const BUDGET: usize = 64 * 1024 * 1024;
const PEER_TIMEOUT: Duration = Duration::from_secs(6);

struct Frame {
    kind: u8,
    ids: Vec<u32>,
    bytes: axum::body::Bytes,
}
impl Frame {
    fn message(ids: Vec<u32>, msg: Message) -> Self {
        let (kind, bytes) = match msg {
            Message::Binary(b) => (BINARY, b),
            Message::Text(s) => (TEXT, s.as_bytes().to_vec().into()),
            Message::Ping(b) => (PING, b),
            Message::Pong(b) => (PONG, b),
            Message::Close(_) => (LEAVE, Default::default()),
        };
        Self { kind, ids, bytes }
    }
    fn control(kind: u8, id: u32) -> Self {
        Self {
            kind,
            ids: vec![id],
            bytes: Default::default(),
        }
    }
}
pub(crate) struct Recipient {
    pipe: Arc<Pipe>,
    id: u32,
}
impl Recipient {
    pub fn send(&self, msg: Message) {
        self.pipe.push(Frame::message(vec![self.id], msg))
    }
}
#[derive(Default)]
pub(crate) struct Groups<'a>(Vec<(&'a Arc<Pipe>, Vec<u32>)>);
impl<'a> Groups<'a> {
    pub fn add(&mut self, r: &'a Recipient) {
        if let Some((_, ids)) = self.0.iter_mut().find(|(p, _)| Arc::ptr_eq(p, &r.pipe)) {
            ids.push(r.id)
        } else {
            self.0.push((&r.pipe, vec![r.id]))
        }
    }
    pub fn send(self, msg: Message) {
        for (pipe, ids) in self.0 {
            pipe.push(Frame::message(ids, msg.clone()))
        }
    }
}

#[derive(Default)]
pub(super) struct Links {
    live: Mutex<HashMap<String, Arc<Pipe>>>,
    opening: tokio::sync::Mutex<()>,
}
impl Links {
    fn find(&self, route: &Route) -> Option<Arc<Pipe>> {
        self.live
            .lock()
            .unwrap()
            .get(&route.lease.owner)
            .filter(|p| !p.tx.is_closed())
            .cloned()
    }
    pub async fn open(&self, hub: &Arc<Hub>, route: &Route) -> Result<Arc<Pipe>> {
        if let Some(p) = self.find(route) {
            return Ok(p);
        }
        let _guard = self.opening.lock().await;
        if let Some(p) = self.find(route) {
            return Ok(p);
        }
        let socket = dial(hub, &route.lease.owner, route.address, JOIN).await?;
        let pipe = Pipe::start(socket, None);
        self.live
            .lock()
            .unwrap()
            .insert(route.lease.owner.clone(), pipe.clone());
        Ok(pipe)
    }
    pub fn retain(&self, routes: &[Route]) {
        self.live.lock().unwrap().retain(|owner, p| {
            let keep = routes.iter().any(|r| r.lease.owner == *owner);
            if !keep {
                p.stop.send_replace(true);
            }
            keep
        });
    }
}

pub(super) struct Pipe {
    tx: mpsc::Sender<(Frame, OwnedSemaphorePermit)>,
    outbound: Arc<Semaphore>,
    inbound: Arc<Semaphore>,
    stop: watch::Sender<bool>,
    streams: Mutex<HashMap<u32, mpsc::Sender<Out>>>,
}
impl Pipe {
    fn push(&self, frame: Frame) {
        let len = frame.bytes.len() + 4 * frame.ids.len() + 9;
        if let Ok(permit) = self.outbound.clone().try_acquire_many_owned(len as u32)
            && self.tx.try_send((frame, permit)).is_ok()
        {
            return;
        }
        // A reliable stream cannot continue past a dropped frame.
        self.stop.send_replace(true);
    }
    fn bind(&self, id: u32) -> mpsc::Receiver<Out> {
        let (tx, rx) = mpsc::channel(512);
        let mut streams = self.streams.lock().unwrap();
        if !self.tx.is_closed() {
            streams.insert(id, tx);
        }
        rx
    }
    fn unbind(&self, id: u32) {
        if self.streams.lock().unwrap().remove(&id).is_some() {
            self.push(Frame::control(LEAVE, id))
        }
    }
    pub async fn relay(&self, mut ws: WebSocket, id: u32, term: i64, grant: Grant) {
        let Ok(body) = serde_json::to_vec(&(term, grant)) else {
            return;
        };
        let mut rx = self.bind(id);
        let mut writer = super::writer::Writer::default();
        self.push(Frame {
            kind: JOIN,
            ids: vec![id],
            bytes: body.into(),
        });
        loop {
            tokio::select! {
                input=ws.recv()=>{
                    let Some(Ok(msg))=input else{break};
                    if matches!(msg,Message::Close(_)){break}
                    self.push(Frame::message(vec![id],msg));
                }
                output=rx.recv()=>{
                    let Some(first) = output else {break};
                    let write = writer.send(first, &mut rx, &mut ws);
                    if !matches!(timeout(Duration::from_secs(30),write).await,Ok(Ok(()))){break}
                }
            }
        }
        self.unbind(id)
    }
    fn start(socket: TcpStream, owner: Option<Arc<Hub>>) -> Arc<Self> {
        let (tx, mut rx) = mpsc::channel::<(Frame, OwnedSemaphorePermit)>(32768);
        let (stop, mut quit) = watch::channel(false);
        let pipe = Arc::new(Self {
            tx,
            outbound: Arc::new(Semaphore::new(BUDGET)),
            inbound: Arc::new(Semaphore::new(BUDGET)),
            stop,
            streams: Mutex::default(),
        });
        let link = pipe.clone();
        tokio::spawn(async move {
            let (read, write) = socket.into_split();
            let mut input = BufReader::new(read);
            let mut output = BufWriter::with_capacity(65536, write);
            let receive = async {
                loop {
                    let read = async {
                        let kind = input.read_u8().await.ok()?;
                        let count = input.read_u32().await.ok()? as usize;
                        let len = input.read_u32().await.ok()? as usize;
                        if !(1..=1_000_000).contains(&count)
                            || len > 36 * 1024 * 1024
                            || owner.is_some() && (count != 1 || kind != JOIN && len > FRAME)
                        {
                            return None;
                        }
                        let mut ids = Vec::with_capacity(count);
                        for _ in 0..count {
                            ids.push(input.read_u32().await.ok()?)
                        }
                        let mut data = vec![0; len];
                        input.read_exact(&mut data).await.ok()?;
                        Some(Frame {
                            kind,
                            ids,
                            bytes: data.into(),
                        })
                    };
                    let Ok(Some(frame)) = timeout(PEER_TIMEOUT, read).await else {
                        break;
                    };
                    if link.receive(frame, owner.as_ref()).is_err() {
                        break;
                    }
                }
            };
            let transmit = async {
                while let Some((frame, permit)) = rx.recv().await {
                    let mut batch = Some((frame, permit));
                    for index in 0..128 {
                        let Some((f, _permit)) = batch.take() else {
                            break;
                        };
                        output.write_u8(f.kind).await.ok()?;
                        output.write_u32(f.ids.len() as u32).await.ok()?;
                        output.write_u32(f.bytes.len() as u32).await.ok()?;
                        for id in f.ids {
                            output.write_u32(id).await.ok()?
                        }
                        output.write_all(&f.bytes).await.ok()?;
                        if rx.is_empty() {
                            break;
                        }
                        if index < 127 {
                            batch = rx.try_recv().ok()
                        }
                    }
                    output.flush().await.ok()?;
                }

                Some(())
            };
            let keepalive = async {
                let mut tick = interval(Duration::from_secs(2));
                loop {
                    tick.tick().await;
                    link.push(Frame::control(KEEPALIVE, 0));
                }
            };
            tokio::select! {_=quit.changed()=>{},_=receive=>{},_=transmit=>{},_=keepalive=>{}}
            rx.close();
            link.streams.lock().unwrap().clear();
        });
        pipe
    }
    fn receive(self: &Arc<Self>, f: Frame, owner: Option<&Arc<Hub>>) -> Result<()> {
        let id = f.ids[0];
        let length = f.bytes.len() as u32;
        let message = match f.kind {
            KEEPALIVE => return Ok(()),
            JOIN => {
                let hub = owner.ok_or(Fail::Denied)?.clone();
                let (term, grant): (i64, Grant) =
                    serde_json::from_slice(&f.bytes).map_err(|_| Fail::Invalid)?;
                let rx = self.bind(id);
                let pipe = self.clone();
                tokio::spawn(async move {
                    let run = async {
                        let fleet = hub.fleet.as_ref().ok_or(Fail::Unavailable)?;
                        let lease = fleet.local(&grant, term)?;
                        let room = hub.room(&grant.guard, Some(lease));
                        hub.store.active(&grant.guard).await?;
                        fleet.local(&grant, term)?;
                        let uid = hub.sequence.fetch_add(1, Ordering::Relaxed);
                        let recipient = Recipient {
                            pipe: pipe.clone(),
                            id,
                        };
                        session(
                            Endpoint::Remote(recipient, rx),
                            room,
                            uid,
                            Arc::new(grant),
                            hub.policy.clone(),
                        )
                        .await;
                        Ok::<(), Fail>(())
                    };
                    let _ = run.await;
                    pipe.unbind(id)
                });
                return Ok(());
            }
            LEAVE => {
                self.streams.lock().unwrap().remove(&id);
                return Ok(());
            }
            PING => Message::Ping(f.bytes),
            PONG => Message::Pong(f.bytes),
            TEXT => Message::Text(f.bytes.try_into().map_err(|_| Fail::Invalid)?),
            BINARY => Message::Binary(f.bytes),
            _ => return Err(Fail::Invalid),
        };
        let mut streams = self.streams.lock().unwrap();
        for id in f.ids {
            let Some(tx) = streams.get(&id) else { continue };
            if let Ok(permit) = self.inbound.clone().try_acquire_many_owned(length)
                && tx.try_send(Out(message.clone(), Some(permit))).is_ok()
            {
                continue;
            }
            streams.remove(&id);
            self.push(Frame::control(LEAVE, id));
        }
        Ok(())
    }
}

fn credential(hub: &Hub, owner: &str, nonce: &str, kind: u8) -> String {
    format!(
        "peer:{}",
        room_id(&format!("{}:{owner}:{nonce}:{kind}", hub.secret))
    )
}
async fn dial(hub: &Hub, owner: &str, address: SocketAddr, kind: u8) -> Result<TcpStream> {
    let connect = async {
        let nonce = token();
        let proof = token();
        query("INSERT INTO ba_ticket(digest,payload,expires) VALUES($1,$2,floor(extract(epoch from clock_timestamp())*1000)::bigint+5000)")
            .bind(credential(hub,owner,&nonce,kind)).bind(proof.as_bytes()).execute(&hub.store.pool).await.ok()?;
        let dialer = hub.fleet.as_ref()?.dialer;
        let mut socket = TcpStream::connect(dialer.unwrap_or(address)).await.ok()?;
        if dialer.is_some() {
            let SocketAddr::V4(remote) = address else {
                return None;
            };
            socket.write_all(&remote.ip().octets()).await.ok()?;
        }
        socket.set_nodelay(true).ok()?;
        socket.write_u8(kind).await.ok()?;
        socket.write_all(nonce.as_bytes()).await.ok()?;
        let mut reply = [0; 32];
        socket.read_exact(&mut reply).await.ok()?;
        (reply == proof.as_bytes()).then_some(socket)
    };
    timeout(Duration::from_secs(3), connect)
        .await
        .ok()
        .flatten()
        .ok_or(Fail::Unavailable)
}
// Before joining a managed fleet, prove that encrypted forwarding actually works.
// A task with a broken private network must never receive a share of the rooms.
pub(super) async fn check_peers(hub: &Hub) -> Result<()> {
    let hosts = query("SELECT id,address FROM ba_host WHERE expires>floor(extract(epoch from clock_timestamp())*1000)::bigint")
        .fetch_all(&hub.store.pool).await?;
    for host in hosts {
        let address = host
            .get::<String, _>(1)
            .parse()
            .map_err(|_| Fail::Invalid)?;
        dial(hub, &host.get::<String, _>(0), address, PING).await?;
    }
    Ok(())
}

pub(super) async fn invalidate(hub: &Hub, g: &Guard) -> Result<()> {
    // Fence all live owners, including a predecessor that has not refreshed its routes yet.
    let hosts=query("SELECT id,address FROM ba_host WHERE expires>floor(extract(epoch from clock_timestamp())*1000)::bigint")
        .fetch_all(&hub.store.pool).await?;
    let me = &hub.fleet.as_ref().unwrap().id;
    let data = serde_json::to_vec(g).map_err(|_| Fail::Invalid)?;
    for host in hosts {
        let owner: String = host.get(0);
        if &owner == me {
            continue;
        }
        let address = host
            .get::<String, _>(1)
            .parse()
            .map_err(|_| Fail::Invalid)?;
        let mut socket = dial(hub, &owner, address, FENCE).await?;
        let notify = async {
            socket.write_u32(data.len() as u32).await.ok()?;
            socket.write_all(&data).await.ok()?;
            socket.read_u8().await.ok()
        };
        if !matches!(timeout(PEER_TIMEOUT, notify).await, Ok(Some(FENCE))) {
            return Err(Fail::Unavailable);
        }
    }
    Ok(())
}
pub(super) async fn accept(hub: Arc<Hub>, listener: TcpListener) {
    let permits = Arc::new(Semaphore::new(128));
    while let Ok((mut socket, _)) = listener.accept().await {
        let Ok(permit) = permits.clone().try_acquire_owned() else {
            continue;
        };
        let h = hub.clone();
        tokio::spawn(async move {
            let handshake = async {
                socket.set_nodelay(true).ok()?;
                let kind = socket.read_u8().await.ok()?;
                let mut nonce = [0; 32];
                socket.read_exact(&mut nonce).await.ok()?;
                let key = credential(
                    &h,
                    &h.fleet.as_ref()?.id,
                    std::str::from_utf8(&nonce).ok()?,
                    kind,
                );
                let row=query("DELETE FROM ba_ticket WHERE digest=$1 AND expires>floor(extract(epoch from clock_timestamp())*1000)::bigint RETURNING payload")
                    .bind(key).fetch_optional(&h.store.pool).await.ok()??;
                socket.write_all(&row.get::<Vec<u8>, _>(0)).await.ok()?;
                if kind == FENCE {
                    let len = socket.read_u32().await.ok()? as usize;
                    if len > 16384 {
                        return None;
                    }
                    let mut data = vec![0; len];
                    socket.read_exact(&mut data).await.ok()?;
                    h.stop(&serde_json::from_slice(&data).ok()?);
                    socket.write_u8(FENCE).await.ok()?;
                }
                Some(kind)
            };
            if matches!(timeout(PEER_TIMEOUT, handshake).await, Ok(Some(JOIN))) {
                Pipe::start(socket, Some(h));
            }
            drop(permit);
        });
    }
}
