use std::{io::ErrorKind, path::PathBuf, sync::Arc, time::Duration};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use tokio::{fs, sync::watch, time::sleep};

const SAVE_INTERVAL: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
pub struct Packets {
    pub received: u64,
    pub sent: u64,
}

#[derive(Clone)]
pub struct Counter {
    path: Arc<PathBuf>,
    totals: watch::Sender<Packets>,
}

impl Counter {
    pub async fn load(path: PathBuf) -> Result<Self> {
        let totals = match fs::read(&path).await {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .with_context(|| format!("failed to parse {}", path.display()))?,
            Err(error) if error.kind() == ErrorKind::NotFound => Packets::default(),
            Err(error) => {
                return Err(error).with_context(|| format!("failed to read {}", path.display()));
            }
        };

        Ok(Self {
            path: Arc::new(path),
            totals: watch::Sender::new(totals),
        })
    }

    pub fn add(&self, packets: Packets) -> Packets {
        self.totals.send_modify(|totals| {
            totals.received = totals.received.saturating_add(packets.received);
            totals.sent = totals.sent.saturating_add(packets.sent);
        });
        *self.totals.borrow()
    }

    pub fn subscribe(&self) -> watch::Receiver<Packets> {
        self.totals.subscribe()
    }

    pub async fn save(&self) -> Result<()> {
        let totals = *self.totals.borrow();
        let partial = self.path.with_extension("partial");
        fs::write(&partial, serde_json::to_vec(&totals)?)
            .await
            .with_context(|| format!("failed to write {}", partial.display()))?;
        fs::rename(&partial, &*self.path)
            .await
            .with_context(|| format!("failed to replace {}", self.path.display()))
    }

    pub async fn save_periodically(&self) {
        let mut totals = self.subscribe();
        while totals.changed().await.is_ok() {
            sleep(SAVE_INTERVAL).await;
            totals.mark_unchanged();
            if let Err(error) = self.save().await {
                eprintln!("failed to save packets: {error:?}");
            }
        }
    }
}
