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

/// Prices come as strings of dollars per token. `None` means OpenRouter sent
/// none, or sent something this cannot read.
///
/// Which is not the same as nothing to pay, and must not be rounded to it: a
/// model marked free that is not sends the user off to spend their own credit
/// believing otherwise, and if the format ever changed, every model at once.
fn price(s: &Option<String>) -> Option<f64> {
    s.as_deref().and_then(|v| v.parse::<f64>().ok())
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
                // Free only where both prices were read and both were nought.
                free: prompt == Some(0.0) && completion == Some(0.0),
                prompt_price: prompt.unwrap_or(0.0) * 1_000_000.0,
                completion_price: completion.unwrap_or(0.0) * 1_000_000.0,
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

#[cfg(test)]
mod tests {
    use super::parse_listing;
    #[test]
    fn a_model_whose_price_cannot_be_read_is_not_called_free() {
        // Free means nothing to pay, and saying it wrongly sends the user off to
        // spend their own credit believing otherwise. If OpenRouter's pricing
        // ever stopped being a number this would have said it of every model.
        let listing = r#"{"data":[
          {"id":"a/free","name":"Really free","supported_parameters":["tools"],
           "pricing":{"prompt":"0","completion":"0"}},
          {"id":"a/paid","name":"Paid","supported_parameters":["tools"],
           "pricing":{"prompt":"0.000003","completion":"0.000015"}},
          {"id":"a/unreadable","name":"Price in a format we do not know",
           "supported_parameters":["tools"],
           "pricing":{"prompt":"$3 per million","completion":"$15 per million"}},
          {"id":"a/missing","name":"No pricing at all","supported_parameters":["tools"]}
        ]}"#;
        let models = parse_listing(listing).expect("a listing");
        let free = |id: &str| models.iter().find(|m| m.id == id).expect(id).free;
        assert!(free("a/free"), "nought is free");
        assert!(!free("a/paid"));
        assert!(!free("a/unreadable"), "unreadable is not free");
        assert!(!free("a/missing"), "absent is not free either");
    }
}
