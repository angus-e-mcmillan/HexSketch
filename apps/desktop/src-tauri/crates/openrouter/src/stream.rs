//! Reading a streamed reply.
//!
//! OpenRouter answers a streaming request with server-sent events: `data: {…}`
//! lines carrying one chunk each, `: …` comments while it waits for the model,
//! and `data: [DONE]` at the end. A chunk holds a scrap of the reply, a scrap
//! of a tool call, or the usage that says what the turn cost.
//!
//! The reading is kept apart from the sending so it can be tested without a
//! server: feed it the bytes a provider sent, in whatever pieces they arrived
//! in, and see what comes out.

use serde::{Deserialize, Deserializer};

use crate::chat::{FunctionCall, ToolCall};
use crate::error::Error;

/// How many tool calls one turn of the model may ask for.
///
/// Far above anything a model does -- a crowded scheme is a handful -- and
/// low enough that the room made for them cannot be turned into a way of
/// killing the application.
const MOST_CALLS: usize = 256;

/// What reading a chunk told us.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// The reply so far, as the model has written it (not just the new piece),
    /// which is what a chat shows while it waits.
    Text(String),
    /// What the turn has cost on the user's account, sent with the last chunk.
    Cost(f64),
}

/// A reply being read: the text so far, the tool calls so far, and why it stopped.
#[derive(Debug, Default)]
pub struct Reader {
    /// Bytes of a line that has not ended yet.
    pending: String,
    text: String,
    /// Tool calls by the index the provider gives them, which is not always in order.
    calls: Vec<Option<ToolCall>>,
    /// The call the last piece went to, for providers that number none.
    latest: usize,
    finish: String,
    done: bool,
}

/// A list that may also be sent as `null`, which means the same as leaving it
/// out. Refusing it would lose the rest of its chunk, the text included.
fn list<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Vec<T>, D::Error> {
    Ok(Option::<Vec<T>>::deserialize(d)?.unwrap_or_default())
}

#[derive(Deserialize)]
struct Chunk {
    #[serde(default, deserialize_with = "list")]
    choices: Vec<Choice>,
    #[serde(default)]
    error: Option<ApiError>,
    #[serde(default)]
    usage: Option<Usage>,
}

#[derive(Deserialize)]
struct Choice {
    #[serde(default)]
    finish_reason: Option<String>,
    #[serde(default)]
    delta: Option<Delta>,
}

#[derive(Deserialize)]
struct Delta {
    #[serde(default)]
    content: Option<String>,
    #[serde(default, deserialize_with = "list")]
    tool_calls: Vec<ToolCallDelta>,
}

#[derive(Deserialize)]
struct ToolCallDelta {
    #[serde(default)]
    index: Option<usize>,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    function: Option<FunctionDelta>,
}

#[derive(Deserialize)]
struct FunctionDelta {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    arguments: Option<String>,
}

#[derive(Deserialize)]
struct ApiError {
    #[serde(default)]
    message: Option<String>,
}

#[derive(Deserialize)]
struct Usage {
    #[serde(default)]
    cost: Option<f64>,
}

impl Reader {
    pub fn new() -> Self {
        Self::default()
    }

    /// Read whatever has arrived. The bytes are split wherever the network
    /// split them, so a line -- even a character of a word -- may be cut in
    /// half between two calls; what is left over waits here for the rest.
    pub fn feed(&mut self, bytes: &str) -> Result<Vec<Event>, Error> {
        self.pending.push_str(bytes);
        let mut events = Vec::new();
        // Everything up to the last newline is whole lines; keep the rest for next time.
        let Some(end) = self.pending.rfind('\n') else {
            return Ok(events);
        };
        let lines: Vec<String> = self.pending[..end].lines().map(str::to_owned).collect();
        self.pending.drain(..=end);
        for line in lines {
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                self.done = true;
                continue;
            }
            // A chunk that will not parse is skipped rather than failing the reply:
            // a keep-alive or a provider's own framing is not the model stopping.
            let Ok(chunk) = serde_json::from_str::<Chunk>(data) else {
                continue;
            };
            if let Some(err) = chunk.error {
                return Err(Error::Api(err.message.unwrap_or_else(|| "the model stopped".into())));
            }
            if let Some(cost) = chunk.usage.and_then(|u| u.cost) {
                events.push(Event::Cost(cost));
            }
            let Some(choice) = chunk.choices.into_iter().next() else {
                continue;
            };
            if let Some(reason) = choice.finish_reason {
                self.finish = reason;
            }
            let Some(delta) = choice.delta else { continue };
            if let Some(content) = delta.content.filter(|c| !c.is_empty()) {
                self.text.push_str(&content);
                events.push(Event::Text(self.text.clone()));
            }
            // A tool call arrives in pieces: its id and name first, then its
            // arguments a few characters at a time.
            for d in delta.tool_calls {
                // The index is the provider's word for where this piece goes,
                // and it is used to make room. Taken at face value, one wrong
                // or corrupted number asks for a list that size: an index in
                // the billions is hundreds of gigabytes, and the application
                // is killed for asking, with the drawing still in the window.
                // No model makes this many calls in one turn.
                let another =
                    d.id.as_ref()
                        .is_some_and(|id| matches!(self.calls.get(self.latest), Some(Some(c)) if c.id != *id));
                // Not numbered: a new id is a new call, and anything else goes
                // on with the last one.
                let index = match d.index {
                    Some(i) => i,
                    None if another => self.calls.len(),
                    None => self.latest,
                };
                if index >= MOST_CALLS {
                    continue;
                }
                self.latest = index;
                if self.calls.len() <= index {
                    self.calls.resize(index + 1, None);
                }
                let call = self.calls[index].get_or_insert_with(ToolCall::empty);
                if let Some(id) = d.id {
                    call.id = id;
                }
                if let Some(f) = d.function {
                    if let Some(name) = f.name {
                        call.function.name.push_str(&name);
                    }
                    if let Some(args) = f.arguments {
                        call.function.arguments.push_str(&args);
                    }
                }
            }
        }
        Ok(events)
    }

    /// Whether the stream said it had finished (`data: [DONE]`).
    pub fn is_done(&self) -> bool {
        self.done
    }

    /// The reply, once the stream has ended.
    pub fn finish(self) -> Result<(String, Vec<ToolCall>), Error> {
        let calls: Vec<ToolCall> = self.calls.into_iter().flatten().collect();
        if self.text.is_empty() && calls.is_empty() {
            // A model that spends its whole allowance thinking returns nothing at all,
            // which looks like a fault and is not one: say which it was.
            if self.finish == "length" {
                return Err(Error::Api(
                    "The model thought for as long as it may and wrote no answer: ask again, or choose another model"
                        .into(),
                ));
            }
            return Err(Error::Api("the model sent an empty reply".into()));
        }
        Ok((self.text, calls))
    }
}

impl ToolCall {
    fn empty() -> Self {
        Self {
            id: String::new(),
            kind: "function".into(),
            function: FunctionCall {
                name: String::new(),
                arguments: String::new(),
            },
        }
    }
}
