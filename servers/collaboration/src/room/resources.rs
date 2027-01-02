//! Trusted room administration. Browser traffic uses a single-use connection ticket.
use super::{Grant, Hub, Ticket, is_secret};
use crate::{
    storage::{Guard, now, room_id},
    validate,
    wire::*,
};
use axum::{
    Json, Router,
    extract::{Path, Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;

pub(super) fn routes(hub: &Arc<Hub>) -> Router<Arc<Hub>> {
    Router::new()
        .route(
            "/scaling",
            get(|State(h): State<Arc<Hub>>| async move {
                Json(h.controller.lock().unwrap().report.clone())
            }),
        )
        .route(
            "/rooms/{id}",
            get(read_room).put(put_room).delete(delete_room),
        )
        .route("/rooms/{id}/tickets", post(issue_ticket))
        .route(
            "/rooms/{id}/fence",
            get(read_fence).put(put_fence).delete(remove_fence),
        )
        .route_layer(middleware::from_fn_with_state(hub.clone(), authorize))
}

async fn authorize(State(hub): State<Arc<Hub>>, req: Request, next: Next) -> Response {
    let secret = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "));
    let mut response = if secret.is_some_and(|s| is_secret(s, &hub.secret)) {
        next.run(req).await
    } else {
        (
            StatusCode::UNAUTHORIZED,
            [(header::WWW_AUTHENTICATE, "Bearer")],
        )
            .into_response()
    };
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    response
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Address {
    key: String,
}

async fn put_room(
    State(h): State<Arc<Hub>>,
    Path(id): Path<String>,
    Json(Address { key }): Json<Address>,
) -> Result<Response> {
    if key.len() > 2048 || key.is_empty() || room_id(&key) != id {
        return Err(Fail::Invalid);
    }
    let (guard, created) = h.store.ensure(key).await?;
    if created {
        Ok((
            StatusCode::CREATED,
            [(header::LOCATION, format!("/rooms/{id}"))],
            Json(guard),
        )
            .into_response())
    } else {
        Ok(Json(guard).into_response())
    }
}
async fn read_room(State(h): State<Arc<Hub>>, Path(id): Path<String>) -> Result<Response> {
    let (guard, fence) = h.store.room(&id).await?;
    let mut response = Json(json!({"guard":guard,"fence":fence})).into_response();
    if let Some(op) = fence {
        response.headers_mut().insert(header::ETAG, etag(&op)?);
    }
    Ok(response)
}
async fn issue_ticket(
    State(hub): State<Arc<Hub>>,
    Path(id): Path<String>,
    Json(g): Json<Grant>,
) -> Result<Response> {
    if room_id(&g.guard.key) != id
        || !(1..=900_000).contains(&g.ttl)
        || g.actor.is_empty()
        || g.actor.len() > 512
        || g.name.len() > 512
        || g.tab.is_empty()
        || g.tab.len() > 256
        || g.presence > 31
        || g.presence != 0 && g.presence & 1 == 0
        || g.hidden && (!g.observer || g.edit)
        || g.color.as_ref().is_some_and(|c| c.len() > 32)
        || g.schema.is_empty() && g.presence == 0
        || g.seed.lock().unwrap().len() > MAX
    {
        return Err(Fail::Invalid);
    }
    validate::schema(&g.schema)?;
    hub.store.active(&g.guard).await?;
    let ticket = token();
    if hub.fleet.is_some() {
        super::fleet::issue(&hub.store, &ticket, &g).await?;
    } else {
        let mut tickets = hub.tickets.lock().unwrap();
        if tickets.len() >= 65536 {
            return Err(Fail::Limit);
        }
        tickets.insert(
            ticket.clone(),
            Ticket {
                grant: g,
                expires: now() + 60_000,
            },
        );
    }
    Ok((StatusCode::CREATED, Json(json!({"ticket":ticket}))).into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Fence {
    guard: Guard,
    operation: String,
}
fn etag(operation: &str) -> Result<header::HeaderValue> {
    format!("\"{operation}\"")
        .parse()
        .map_err(|_| Fail::Invalid)
}
async fn put_fence(
    State(h): State<Arc<Hub>>,
    Path(id): Path<String>,
    Json(f): Json<Fence>,
) -> Result<Response> {
    if room_id(&f.guard.key) != id
        || f.operation.len() != 36
        || !f
            .operation
            .bytes()
            .all(|b| b.is_ascii_hexdigit() || b == b'-')
    {
        return Err(Fail::Invalid);
    }
    let status = match h.store.fence(&f.guard, &f.operation).await {
        Ok(()) => StatusCode::CREATED,
        Err(Fail::Denied) => {
            let (guard, op) = h.store.room(&id).await?;
            if guard != f.guard || op.as_ref() != Some(&f.operation) {
                return Err(Fail::Conflict);
            }
            StatusCode::OK
        }
        Err(e) => return Err(e),
    };
    h.stop(&f.guard);
    if h.fleet.is_some() {
        super::link::invalidate(&h, &f.guard).await?;
    }
    Ok((
        status,
        [
            (header::LOCATION, format!("/rooms/{id}/fence")),
            (header::ETAG, format!("\"{}\"", f.operation)),
        ],
        Json(json!({"guard":f.guard,"operation":f.operation})),
    )
        .into_response())
}
async fn read_fence(State(h): State<Arc<Hub>>, Path(id): Path<String>) -> Result<Response> {
    let (guard, op) = h.store.room(&id).await?;
    let op = op.ok_or(Fail::Deleted)?;
    Ok((
        [(header::ETAG, etag(&op)?)],
        Json(json!({"guard":guard,"operation":op})),
    )
        .into_response())
}
async fn delete_room(
    State(h): State<Arc<Hub>>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<StatusCode> {
    finish(&h, &id, headers, true).await
}
async fn remove_fence(
    State(h): State<Arc<Hub>>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<StatusCode> {
    finish(&h, &id, headers, false).await
}
async fn finish(h: &Hub, id: &str, headers: HeaderMap, delete: bool) -> Result<StatusCode> {
    let Some(expected) = headers.get(header::IF_MATCH) else {
        return Ok(StatusCode::PRECONDITION_REQUIRED);
    };
    let (guard, op) = h.store.room(id).await?;
    let Some(op) = op else {
        return Ok(StatusCode::PRECONDITION_FAILED);
    };
    if expected != etag(&op)? {
        return Ok(StatusCode::PRECONDITION_FAILED);
    }
    h.store.finish(&guard, &op, delete).await?;
    Ok(StatusCode::NO_CONTENT)
}
