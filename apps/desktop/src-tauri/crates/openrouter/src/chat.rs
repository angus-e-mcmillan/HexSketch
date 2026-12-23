//! A turn of the conversation: what goes to the model and what comes back.
//!
//! The shapes here are OpenRouter's (which are OpenAI's), so they serialise
//! straight into a request. HexSketch's own tools are not run here: they are
//! the chemistry engine, and they run where the drawing is. This crate
//! carries the call to the model and the answer back.

use serde::{Deserialize, Serialize};

/// One call the model wants made, with its arguments as the JSON text the
/// model wrote. It is not parsed here: whoever runs the tool knows its shape,
/// and a mistake in it belongs in the answer that goes back to the model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    /// Always `function`; OpenRouter sends it and expects it back.
    #[serde(rename = "type")]
    pub kind: String,
    pub function: FunctionCall,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FunctionCall {
    pub name: String,
    pub arguments: String,
}

/// A message in the conversation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "role", rename_all = "lowercase")]
pub enum Message {
    System {
        content: String,
    },
    User {
        content: String,
    },
    Assistant {
        /// None when the model only asked for tools and wrote nothing.
        content: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        tool_calls: Vec<ToolCall>,
    },
    Tool {
        tool_call_id: String,
        content: String,
    },
}

impl Message {
    pub fn system(content: impl Into<String>) -> Self {
        Message::System {
            content: content.into(),
        }
    }
    pub fn user(content: impl Into<String>) -> Self {
        Message::User {
            content: content.into(),
        }
    }
    pub fn tool(tool_call_id: impl Into<String>, content: impl Into<String>) -> Self {
        Message::Tool {
            tool_call_id: tool_call_id.into(),
            content: content.into(),
        }
    }
    fn role(&self) -> &'static str {
        match self {
            Message::System { .. } => "system",
            Message::User { .. } => "user",
            Message::Assistant { .. } => "assistant",
            Message::Tool { .. } => "tool",
        }
    }
}

/// A tool as the model is told about it: HexSketch's own schemas, passed through.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tool {
    pub name: String,
    pub description: String,
    pub parameters: serde_json::Value,
}

/// The most a turn may write.
///
/// Claude's thinking budget is a share of it (at low effort about a fifth), so
/// it stays small for Claude: about 1,000 tokens of thinking, the least Claude
/// takes. Other models set their own thinking by the effort, and a thinking
/// model needs room for it and then the answer: at 4,096, a free Nemotron was
/// cut off mid-thought on 21 of 24 benchmark questions.
pub fn max_tokens_for(model: &str) -> u32 {
    if model.starts_with("anthropic/") {
        4096
    } else {
        16384
    }
}

/// What goes to the model, with Claude's prompt cache marked.
///
/// The tools and instructions are most of every request and the same each
/// time, so they and the conversation up to the latest message are kept for
/// the next request: each round of tool calls is quicker and cheaper. Other
/// providers cache on their own; Claude only where asked.
pub(crate) fn cached(model: &str, messages: &[Message]) -> Vec<serde_json::Value> {
    let plain = |m: &Message| serde_json::to_value(m).expect("a message serialises");
    if !model.starts_with("anthropic/") {
        return messages.iter().map(plain).collect();
    }
    let last_user = messages.iter().rposition(|m| m.role() == "user");
    messages
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let mark = match m {
                Message::System { .. } => true,
                Message::User { .. } => Some(i) == last_user,
                _ => false,
            };
            let mut value = plain(m);
            if mark {
                if let Some(text) = value.get("content").and_then(|c| c.as_str()).map(str::to_owned) {
                    value["content"] = serde_json::json!([
                        { "type": "text", "text": text, "cache_control": { "type": "ephemeral" } }
                    ]);
                }
            }
            value
        })
        .collect()
}
