//! The models on offer.
//!
//! OpenRouter's list is public, so it loads before the user has signed in and
//! the chat can show what it would cost before they commit to anything.

use serde::{Deserialize, Serialize};

use crate::error::Error;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Model {
    pub id: String,
    pub name: String,
    pub created: i64,
    /// Costs nothing to use: OpenRouter's free tier, rate-limited but real.
    pub free: bool,
    /// Dollars per million prompt tokens, for the chat to show.
    pub prompt_price: f64,
    pub completion_price: f64,
}

#[derive(Deserialize)]
pub(crate) struct Listing {
    #[serde(default)]
    pub data: Vec<Entry>,
}

#[derive(Deserialize)]
pub(crate) struct Entry {
    id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    created: Option<i64>,
    #[serde(default)]
    supported_parameters: Vec<String>,
    #[serde(default)]
    pricing: Pricing,
}

#[derive(Deserialize, Default)]
struct Pricing {
    #[serde(default)]
    prompt: Option<String>,
    #[serde(default)]
    completion: Option<String>,
}

/// Prices come as strings of dollars per token; a missing or unreadable one is
/// treated as zero, which only ever makes a model look cheaper than it is, so
/// the caller must not bill from this -- it is for the chat's own label.
fn price(s: &Option<String>) -> f64 {
    s.as_deref().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0)
}

/// The models that can use tools, which HexSketch's chat needs.
pub(crate) fn tool_models(listing: Listing) -> Vec<Model> {
    let mut out: Vec<Model> = listing
        .data
        .into_iter()
        .filter(|m| m.supported_parameters.iter().any(|p| p == "tools"))
        .map(|m| {
            let prompt = price(&m.pricing.prompt);
            let completion = price(&m.pricing.completion);
            Model {
                name: m.name.unwrap_or_else(|| m.id.clone()),
                id: m.id,
                created: m.created.unwrap_or(0),
                free: prompt == 0.0 && completion == 0.0,
                prompt_price: prompt * 1_000_000.0,
                completion_price: completion * 1_000_000.0,
            }
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// Whether a model is one to put in front of somebody drawing a structure.
///
/// OpenRouter lists variants after a colon: `:batch` is answered when the
/// provider gets round to it, which can be hours, and `:free` and the rest are
/// the same model under other terms. The plain id is always listed too, so
/// skipping every variant loses nothing. Image models take tools and are
/// listed with the rest, and are not what a chemist wants to ask about a
/// mechanism.
fn usable(id: &str) -> bool {
    !id.contains(':') && !id.contains("-image")
}

/// A few to start from: the newest paid model of each family that does well
/// with HexSketch's tools. Matched on the id, as OpenRouter writes it.
pub fn suggested(models: &[Model]) -> Vec<Model> {
    // Written out rather than as patterns: the families are few and fixed, and
    // this keeps a regular-expression dependency out of the build.
    let families: [&dyn Fn(&str) -> bool; 7] = [
        &|id: &str| id.starts_with("anthropic/claude-sonnet"),
        &|id: &str| id.starts_with("anthropic/claude-opus"),
        &|id: &str| id.starts_with("openai/gpt-") && !["mini", "nano", "oss"].iter().any(|x| id.contains(x)),
        &|id: &str| id.starts_with("google/gemini-") && id.contains("pro"),
        &|id: &str| id.starts_with("qwen/qwen"),
        &|id: &str| id.starts_with("deepseek/"),
        &|id: &str| id.starts_with("openai/gpt-oss"),
    ];
    let mut out: Vec<Model> = Vec::new();
    for matches in families {
        let newest = models
            .iter()
            .filter(|m| !m.free && usable(&m.id) && matches(&m.id))
            .max_by_key(|m| m.created);
        if let Some(m) = newest {
            if !out.iter().any(|x| x.id == m.id) {
                out.push(m.clone());
            }
        }
    }
    out
}

pub(crate) fn parse_listing(body: &str) -> Result<Vec<Model>, Error> {
    let listing: Listing =
        serde_json::from_str(body).map_err(|e| Error::Api(format!("the model list could not be read ({e})")))?;
    Ok(tool_models(listing))
}
