use std::{convert::Infallible, time::Duration};

use axum::{
    Json,
    extract::State,
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
};
use tokio_stream::{StreamExt, wrappers::WatchStream};

use crate::counter::{Counter, Packets};

const MAX_SENT: u64 = 20;
const MAX_RECEIVED: u64 = 1000;
const UPDATE_INTERVAL: Duration = Duration::from_secs(1);

pub async fn watch(State(counter): State<Counter>) -> impl IntoResponse {
    let events = WatchStream::new(counter.subscribe())
        .throttle(UPDATE_INTERVAL)
        .map(|totals| Ok::<_, Infallible>(Event::default().json_data(totals).unwrap_or_default()));

    (
        [("x-accel-buffering", "no")],
        Sse::new(events).keep_alive(KeepAlive::default()),
    )
}

pub async fn add(State(counter): State<Counter>, Json(packets): Json<Packets>) -> Json<Packets> {
    Json(counter.add(Packets {
        received: packets.received.min(MAX_RECEIVED),
        sent: packets.sent.min(MAX_SENT),
    }))
}
