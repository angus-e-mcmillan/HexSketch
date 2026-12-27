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
#[cfg(test)]
mod fuzz;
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
/// How long to let a connection to OpenRouter be in the making. Reaching a
/// host on the internet takes a moment, not a minute; without a limit a
/// machine behind a captive portal or a firewall that swallows packets sits
/// on the operating system's own timeout, which can be minutes of a window
/// that looks as though nothing is happening.
const CONNECT: std::time::Duration = std::time::Duration::from_secs(15);
/// How long to wait on a request whose whole answer comes at once. Not used
/// for a turn of the model, which is streamed and may take as long as the
/// model takes to write.
const REPLY: std::time::Duration = std::time::Duration::from_secs(30);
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

    /// Whether these are the same turn, not merely two turns alike.
    ///
    /// A caller that keeps "the turn under way" in one place needs this to
    /// put it down again without taking someone else's with it.
    pub fn is(&self, other: &Cancel) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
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

/// Take the whole characters off the front of `bytes`, leaving any that are
/// only part of one for the next chunk to finish.
///
/// Bytes that could never be a character, however much followed them, are not
/// waited for: they stand in as the replacement character, which is what a
/// lossy read would have done, and are dropped so the buffer cannot grow
/// without end.
fn whole_characters(bytes: &mut Vec<u8>) -> String {
    let (text, eaten) = match std::str::from_utf8(bytes) {
        Ok(all) => (all.to_owned(), bytes.len()),
        Err(e) => {
            let good = e.valid_up_to();
            let mut text = String::from_utf8_lossy(&bytes[..good]).into_owned();
            match e.error_len() {
                // Not a character and never will be.
                Some(bad) => {
                    text.push('\u{FFFD}');
                    (text, good + bad)
                }
                // Cut short: the rest is in the chunk still to come.
                None => (text, good),
            }
        }
    };
    bytes.drain(..eaten);
    text
}

/// Where OpenRouter is. A stand-in on this very machine can be named instead,
/// to try the whole application without an account; never anywhere else, or a
/// stray setting would send the user's key to a stranger.
fn address(instead: Option<String>) -> String {
    instead
        .filter(|a| {
            a.strip_prefix("http://127.0.0.1:")
                .and_then(|rest| rest.split('/').next())
                .is_some_and(|port| port.parse::<u16>().is_ok())
        })
        .unwrap_or_else(|| API.to_owned())
}

pub struct Client {
    http: reqwest::Client,
    api: String,
}

impl Client {
    pub fn new() -> Result<Self, Error> {
        Self::with_base(&address(std::env::var("HEXSKETCH_OPENROUTER").ok()))
    }

    /// A client pointed at another address, for tests against a local server.
    pub fn with_base(api: &str) -> Result<Self, Error> {
        let http = reqwest::Client::builder()
            .user_agent(concat!("HexSketch/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(CONNECT)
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
            .timeout(REPLY)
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
        let r = self
            .http
            .get(format!("{}/models", self.api))
            .timeout(REPLY)
            .send()
            .await?;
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
        // Bytes that do not yet make a whole character, kept back for the chunk
        // that finishes them. The network decides where a chunk ends, and that
        // can be in the middle of a character: chemistry is written with plenty
        // that take more than one byte -- ΔH, 25 °C, −92, Å, α, β, →, ⇌ -- and
        // reading each chunk on its own turns such a character into two
        // question marks, in the reply the user reads and in the arguments of
        // the tool calls that draw.
        let mut half = Vec::new();
        loop {
            let next = tokio::select! {
                chunk = body.next() => chunk,
                () = cancel.cancelled() => return Err(Error::Cancelled),
            };
            let Some(chunk) = next else { break };
            half.extend_from_slice(&chunk.map_err(|_| Error::Interrupted)?);
            for event in reader.feed(&whole_characters(&mut half))? {
                on_event(event);
            }
        }
        // A reply that stopped in the middle of a character: say so with the
        // replacement character rather than drop it without trace. The newline
        // ends a last line that came without one.
        let rest = String::from_utf8_lossy(&half).into_owned() + "\n";
        for event in reader.feed(&rest)? {
            on_event(event);
        }
        let (text, tool_calls) = reader.finish()?;
        Ok(Message::Assistant {
            content: if text.is_empty() { None } else { Some(text) },
            tool_calls,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::whole_characters;

    /// Feed bytes a piece at a time, the way the network hands them over.
    fn read_in_pieces(text: &str, size: usize) -> String {
        let mut half = Vec::new();
        let mut out = String::new();
        for piece in text.as_bytes().chunks(size) {
            half.extend_from_slice(piece);
            out.push_str(&whole_characters(&mut half));
        }
        out.push_str(&String::from_utf8_lossy(&half));
        out
    }

    #[test]
    fn chemistry_survives_being_cut_up_at_every_size() {
        let written = "ΔH = −92 kJ/mol at 25 °C; α→β ⇌ at 1 Å. 水";
        for size in 1..=written.len() {
            assert_eq!(read_in_pieces(written, size), written, "cut into {size}s");
        }
    }

    #[test]
    fn a_character_still_to_be_finished_is_kept_back() {
        let mut half = Vec::new();
        // The first two bytes of a three-byte arrow.
        half.extend_from_slice(&"→".as_bytes()[..2]);
        assert_eq!(whole_characters(&mut half), "");
        assert_eq!(half.len(), 2, "kept for the chunk that finishes it");
        half.extend_from_slice(&"→".as_bytes()[2..]);
        assert_eq!(whole_characters(&mut half), "→");
        assert!(half.is_empty());
    }

    #[test]
    fn bytes_that_could_never_be_a_character_are_not_waited_for() {
        // A lone continuation byte is not the start of anything. Waiting for
        // more would hold it for ever and the buffer would only grow.
        let mut half = vec![b'a', 0xFF, 0x9F, b'b'];
        let text = whole_characters(&mut half);
        assert!(text.starts_with('a'), "{text:?}");
        assert!(text.contains('\u{FFFD}'), "{text:?}");
        assert!(half.len() < 4, "the bad byte was dropped, not kept");
        // Everything is read in the end, and nothing is left behind.
        let mut all = text;
        while !half.is_empty() {
            let more = whole_characters(&mut half);
            assert!(!more.is_empty(), "no progress: {half:?}");
            all.push_str(&more);
        }
        assert!(all.ends_with('b'), "{all:?}");
    }

    #[test]
    fn a_stand_in_is_only_ever_on_this_machine() {
        let at = |a: &str| super::address(Some(a.to_owned()));
        assert_eq!(super::address(None), super::API);
        assert_eq!(at("http://127.0.0.1:8123/api/v1"), "http://127.0.0.1:8123/api/v1");
        for elsewhere in [
            "",
            "https://example.com/api/v1",
            "http://127.0.0.1.example.com/api/v1",
            "http://127.0.0.1:80@example.com/api/v1",
            "http://127.0.0.1:80\\@example.com/",
            "http://localhost:80/",
        ] {
            assert_eq!(at(elsewhere), super::API, "{elsewhere:?}");
        }
    }
}
