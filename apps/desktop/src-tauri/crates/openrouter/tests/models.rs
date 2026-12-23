//! Which models the chat offers to start from.

use hexsketch_openrouter::{suggested, Model};

fn model(id: &str, created: i64, price: f64) -> Model {
    Model {
        id: id.into(),
        name: id.into(),
        created,
        free: price == 0.0,
        prompt_price: price,
        completion_price: price,
    }
}

#[test]
fn the_newest_of_each_family_is_offered_once() {
    let models = vec![
        model("anthropic/claude-sonnet-5-5", 10, 3.0),
        model("anthropic/claude-sonnet-5-6", 20, 3.0),
        model("anthropic/claude-opus-5-6", 15, 15.0),
        model("openai/gpt-6", 30, 2.0),
        model("deepseek/deepseek-v4", 5, 0.3),
        model("some/other-model", 99, 1.0),
    ];
    let picked = suggested(&models);
    let ids: Vec<&str> = picked.iter().map(|m| m.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "anthropic/claude-sonnet-5-6",
            "anthropic/claude-opus-5-6",
            "openai/gpt-6",
            "deepseek/deepseek-v4",
        ]
    );
}

#[test]
fn a_batch_variant_is_never_offered_however_new_it_is() {
    // `:batch` is answered when the provider gets round to it, which can be
    // hours: it is the same model, and useless for a chat. The plain id is
    // always listed as well, so nothing is lost by passing it over.
    let models = vec![
        model("anthropic/claude-sonnet-5-6", 10, 3.0),
        model("anthropic/claude-sonnet-5-6:batch", 20, 1.5),
    ];
    let picked = suggested(&models);
    let ids: Vec<&str> = picked.iter().map(|m| m.id.as_str()).collect();
    assert_eq!(ids, ["anthropic/claude-sonnet-5-6"]);
}

#[test]
fn an_image_model_is_not_offered_to_somebody_drawing_a_structure() {
    let models = vec![
        model("google/gemini-3-pro", 10, 2.0),
        model("google/gemini-3-pro-image", 20, 2.0),
    ];
    let picked = suggested(&models);
    let ids: Vec<&str> = picked.iter().map(|m| m.id.as_str()).collect();
    assert_eq!(ids, ["google/gemini-3-pro"]);
}

#[test]
fn the_cheap_small_models_are_not_what_the_chat_opens_on() {
    // A mechanism is hard: mini and nano models get it wrong, so the chat does
    // not put them forward, though the user may still pick them from the list.
    let models = vec![
        model("openai/gpt-6", 10, 2.0),
        model("openai/gpt-6-mini", 20, 0.2),
        model("openai/gpt-6-nano", 30, 0.1),
    ];
    let picked = suggested(&models);
    let ids: Vec<&str> = picked.iter().map(|m| m.id.as_str()).collect();
    assert_eq!(ids, ["openai/gpt-6"]);
}

#[test]
fn a_free_model_is_not_offered_first_but_is_still_in_the_list() {
    // Free models are rate-limited and often weaker; they are in the chat's
    // list, under "free", but are not what it opens on.
    let models = vec![model("deepseek/deepseek-v4", 10, 0.0)];
    assert!(suggested(&models).is_empty());
    assert!(models[0].free);
}

#[test]
fn nothing_is_offered_when_nothing_matches() {
    let models = vec![model("some/unknown-model", 10, 1.0)];
    assert!(suggested(&models).is_empty());
}
