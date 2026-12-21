mod counter;
mod packets;

use std::{net::SocketAddr, path::PathBuf};

use anyhow::{Context, Result};
use axum::{Router, routing::get};
use clap::Parser;
use counter::Counter;
use tokio::{
    net::TcpListener,
    signal::unix::{SignalKind, signal},
};
use tower_http::services::ServeDir;

#[derive(Parser)]
struct Arguments {
    /// Address to listen on
    #[arg(short, long, default_value = "127.0.0.1:8080")]
    listen: SocketAddr,

    /// File to keep the packet counts in
    #[arg(short, long, default_value = "packets.json")]
    state: PathBuf,

    /// Directory of static files to serve
    #[arg(short, long)]
    public: Option<PathBuf>,
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let arguments = Arguments::parse();
    let counter = Counter::load(arguments.state).await?;

    let mut router = Router::new()
        .route("/packets", get(packets::watch).post(packets::add))
        .with_state(counter.clone());
    if let Some(public) = arguments.public {
        router = router.fallback_service(ServeDir::new(public));
    }

    let listener = TcpListener::bind(arguments.listen)
        .await
        .with_context(|| format!("failed to listen on {}", arguments.listen))?;
    let mut terminate = signal(SignalKind::terminate())?;
    let mut interrupt = signal(SignalKind::interrupt())?;

    tokio::select! {
        result = axum::serve(listener, router) => result?,
        () = counter.save_periodically() => {}
        _ = terminate.recv() => {}
        _ = interrupt.recv() => {}
    }
    counter.save().await
}
