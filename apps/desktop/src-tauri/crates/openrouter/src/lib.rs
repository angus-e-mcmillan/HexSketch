//! OpenRouter for HexSketch's desktop application.
//!
//! One OpenRouter account gives the user Claude, GPT, Gemini and the open
//! models alike, paid for with their own credit. HexSketch has no server in
//! between: this talks to openrouter.ai straight from the user's machine, and
//! the key is kept in the operating system's own store (see `hexsketch-store`),
//! not in a browser's local storage as the website must.
//!
//! The chemistry tools the model calls are not here. They are the editor's,
//! they run where the drawing is, and their results come back through
//! [`Message::tool`]. This crate carries the conversation and nothing else,
//! which is why it has no dependency on the user interface and can be tested
//! on its own.

pub mod auth;
pub mod chat;
pub mod error;
pub mod models;
pub mod stream;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use futures_util::StreamExt;
use tokio::sync::Notify;

pub use auth::{Loopback, Pkce};
pub use chat::{max_tokens_for, FunctionCall, Message, Tool, ToolCall};
pub use error::Error;
pub use models::{suggested, Model};
pub use stream::Event;

const API: &str = "https://openrouter.ai/api/v1";
/// Sent with every request so OpenRouter can attribute the traffic, as its
/// guidance asks. It names the application, never the user.
const REFERER: &str = "https://hexsketch.com";
const TITLE: &str = "HexSketch";

/// A conversation that can be stopped: the chat holds one while a turn runs,
/// and `stop` ends it wherever it has got to.
///
/// A flag as well as the notification, because a turn waits in bursts -- one
/// for the request, then one for each piece of the reply -- and a notification
/// sent between two of them would wake nothing. The flag is set first and read
/// after the wait is registered, so a stop is never lost in the gap.
#[derive(Clone, Default)]
pub struct Cancel(Arc<Stop>);

#[derive(Default)]
struct Stop {
    stopped: AtomicBool,
    notify: Notify,
}

impl Cancel {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn stop(&self) {
        self.0.stopped.store(true, Ordering::SeqCst);
        self.0.notify.notify_waiters();
    }

    pub fn is_stopped(&self) -> bool {
        self.0.stopped.load(Ordering::SeqCst)
    }

    async fn cancelled(&self) {
        let notified = self.0.notify.notified();
        tokio::pin!(notified);
        // Register before reading the flag: a stop set after this point wakes
        // us, and one set before it is seen by the read.
        notified.as_mut().enable();
        if self.is_stopped() {
            return;
        }
        notified.await;
    }
}

pub struct Client {
    http: reqwest::Client,
    api: String,
}

impl Client {
    pub fn new() -> Result<Self, Error> {
        Self::with_base(API)
    }

    /// A client pointed at another address, for tests against a local server.
    pub fn with_base(api: &str) -> Result<Self, Error> {
        let http = reqwest::Client::builder()
            .user_agent(concat!("HexSketch/", env!("CARGO_PKG_VERSION")))
            .build()?;
        Ok(Self {
            http,
            api: api.trim_end_matches('/').to_owned(),
        })
    }

    /// Swap the code OpenRouter sent back for a key. The verifier never left
    /// this machine, which is what proves the code is being spent by whoever
    /// asked for it.
    pub async fn exchange_code(&self, code: &str, pkce: &Pkce) -> Result<String, Error> {
        let r = self
            .http
            .post(format!("{}/auth/keys", self.api))
            .json(&serde_json::json!({
                "code": code,
                "code_verifier": pkce.verifier,
                "code_challenge_method": "S256",
            }))
            .send()
            .await?;
        let status = r.status().as_u16();
        let body = r.text().await.unwrap_or_default();
        if status != 200 {
            return Err(Error::SignIn(format!("OpenRouter did not sign you in ({status})")));
        }
        let key = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("key").and_then(|k| k.as_str()).map(str::to_owned));
        key.filter(|k| !k.is_empty())
            .ok_or_else(|| Error::SignIn("OpenRouter sent no key".into()))
    }

    /// The models that can use tools. Public, so this works signed out.
    pub async fn tool_models(&self) -> Result<Vec<Model>, Error> {
        let r = self.http.get(format!("{}/models", self.api)).send().await?;
        let status = r.status().as_u16();
        let body = r.text().await.unwrap_or_default();
        if status != 200 {
            return Err(error::from_status(
                status,
                &format!("the model list did not load ({status})"),
            ));
        }
        models::parse_listing(&body)
    }

    /// What is left on the account, for the chat to show. `None` where
    /// OpenRouter does not say (a key with no limit set).
    pub async fn credit_left(&self, key: &str) -> Result<Option<f64>, Error> {
        let r = self
            .http
            .get(format!("{}/auth/key", self.api))
            .bearer_auth(key)
            .send()
            .await?;
        if r.status().as_u16() == 401 {
            return Err(Error::Unauthorized);
        }
        let body = r.text().await.unwrap_or_default();
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or(serde_json::Value::Null);
        let data = v.get("data").unwrap_or(&serde_json::Value::Null);
        let limit = data.get("limit").and_then(|x| x.as_f64());
        let used = data.get("usage").and_then(|x| x.as_f64()).unwrap_or(0.0);
        Ok(limit.map(|l| l - used))
    }

    /// One turn of the model: its reply, which may ask for tools.
    ///
    /// Streamed, so `on_event` sees the reply as it is written rather than all
    /// at once at the end, and sees what the turn cost when OpenRouter says.
    pub async fn complete(
        &self,
        key: &str,
        model: &str,
        messages: &[Message],
        tools: &[Tool],
        cancel: &Cancel,
        mut on_event: impl FnMut(Event),
    ) -> Result<Message, Error> {
        if key.is_empty() {
            return Err(Error::NotSignedIn);
        }
        let body = serde_json::json!({
            "model": model,
            "messages": chat::cached(model, messages),
            "tools": tools.iter().map(|t| serde_json::json!({ "type": "function", "function": t })).collect::<Vec<_>>(),
            "stream": true,
            // Drawing a structure needs little thought: unchecked, Opus thought
            // 6,000 tokens a step, a minute or two and most of the cost.
            "reasoning": { "effort": "low" },
            "max_tokens": max_tokens_for(model),
            // What each turn cost, sent with the last chunk, for the chat to show.
            "usage": { "include": true },
        });
        let send = self
            .http
            .post(format!("{}/chat/completions", self.api))
            .bearer_auth(key)
            .header("HTTP-Referer", REFERER)
            .header("X-Title", TITLE)
            .json(&body)
            .send();
        let r = tokio::select! {
            r = send => r?,
            () = cancel.cancelled() => return Err(Error::Cancelled),
        };
        let status = r.status().as_u16();
        if status != 200 {
            let text = r.text().await.unwrap_or_default();
            let why = serde_json::from_str::<serde_json::Value>(&text)
                .ok()
                .and_then(|v| {
                    v.get("error")
                        .and_then(|e| e.get("message"))
                        .and_then(|m| m.as_str())
                        .map(str::to_owned)
                })
                .unwrap_or_default();
            return Err(error::from_status(status, &why));
        }
        let mut reader = stream::Reader::new();
        let mut body = r.bytes_stream();
        loop {
            let next = tokio::select! {
                chunk = body.next() => chunk,
                () = cancel.cancelled() => return Err(Error::Cancelled),
            };
            let Some(chunk) = next else { break };
            let bytes = chunk?;
            // A multi-byte character can be split across chunks; the reader keeps
            // the tail of a line, so only whole, valid text is handed to it.
            for event in reader.feed(&String::from_utf8_lossy(&bytes))? {
                on_event(event);
            }
        }
        let (text, tool_calls) = reader.finish()?;
        Ok(Message::Assistant {
            content: if text.is_empty() { None } else { Some(text) },
            tool_calls,
        })
    }
}
