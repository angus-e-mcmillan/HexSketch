//! The client against a stand-in OpenRouter: what it sends, and what it makes
//! of what comes back.

mod mock;

use hexsketch_openrouter::{Cancel, Client, Event, Message, Tool};
use mock::{Reply, Server};

fn tools() -> Vec<Tool> {
    vec![Tool {
        name: "name_structure".into(),
        description: "The IUPAC name of a structure".into(),
        parameters: serde_json::json!({ "type": "object", "properties": { "structure": { "type": "string" } } }),
    }]
}

const STREAM: &str = concat!(
    "data: {\"choices\":[{\"delta\":{\"content\":\"Ethanol.\"}}]}\n",
    "data: {\"usage\":{\"cost\":0.0004}}\n",
    "data: [DONE]\n",
);

#[tokio::test]
async fn a_turn_is_sent_as_a_streamed_request_and_read_back_as_it_arrives() {
    let server = Server::start(vec![Reply::sse(STREAM)]);
    let client = Client::with_base(&server.base).unwrap();
    let mut seen: Vec<Event> = Vec::new();
    let reply = client
        .complete(
            "sk-or-test",
            "openai/gpt-5.2",
            &[Message::system("Draw chemistry"), Message::user("Name CCO")],
            &tools(),
            &Cancel::new(),
            |e| seen.push(e),
        )
        .await
        .expect("a reply");

    assert_eq!(
        reply,
        Message::Assistant {
            content: Some("Ethanol.".into()),
            tool_calls: vec![]
        }
    );
    assert_eq!(seen, vec![Event::Text("Ethanol.".into()), Event::Cost(0.0004)]);

    let sent = server.took();
    assert_eq!(sent.target, "/chat/completions");
    assert_eq!(sent.header("authorization"), Some("Bearer sk-or-test"));
    // OpenRouter's guidance asks for these two, which name the application and nothing about the user.
    assert_eq!(sent.header("http-referer"), Some("https://hexsketch.com"));
    assert_eq!(sent.header("x-title"), Some("HexSketch"));
    let body = sent.json();
    assert_eq!(body["model"], "openai/gpt-5.2");
    assert_eq!(body["stream"], true);
    assert_eq!(body["usage"]["include"], true);
    assert_eq!(body["reasoning"]["effort"], "low");
    assert_eq!(body["max_tokens"], 16384);
    assert_eq!(body["tools"][0]["type"], "function");
    assert_eq!(body["tools"][0]["function"]["name"], "name_structure");
    // The messages go as they were written, with the roles OpenRouter expects.
    assert_eq!(body["messages"][0]["role"], "system");
    assert_eq!(body["messages"][0]["content"], "Draw chemistry");
    assert_eq!(body["messages"][1]["content"], "Name CCO");
}

#[tokio::test]
async fn claude_is_sent_the_cache_marks_and_a_smaller_allowance() {
    let server = Server::start(vec![Reply::sse(STREAM)]);
    let client = Client::with_base(&server.base).unwrap();
    let messages = [
        Message::system("Draw chemistry"),
        Message::user("first"),
        Message::Assistant {
            content: Some("ok".into()),
            tool_calls: vec![],
        },
        Message::user("second"),
    ];
    client
        .complete(
            "k",
            "anthropic/claude-sonnet-5-5",
            &messages,
            &tools(),
            &Cancel::new(),
            |_| {},
        )
        .await
        .unwrap();
    let body = server.took().json();
    // Claude's thinking budget is a share of max_tokens, so it stays small.
    assert_eq!(body["max_tokens"], 4096);
    // The instructions and the latest message are kept for the next request.
    assert_eq!(body["messages"][0]["content"][0]["cache_control"]["type"], "ephemeral");
    assert_eq!(body["messages"][0]["content"][0]["text"], "Draw chemistry");
    assert_eq!(body["messages"][3]["content"][0]["cache_control"]["type"], "ephemeral");
    // The earlier user message is not marked: only the latest one is worth a mark.
    assert_eq!(body["messages"][1]["content"], "first");
    assert_eq!(body["messages"][2]["content"], "ok");
}

#[tokio::test]
async fn another_provider_gets_plain_messages() {
    let server = Server::start(vec![Reply::sse(STREAM)]);
    let client = Client::with_base(&server.base).unwrap();
    client
        .complete(
            "k",
            "google/gemini-3.1-pro",
            &[Message::system("s"), Message::user("u")],
            &[],
            &Cancel::new(),
            |_| {},
        )
        .await
        .unwrap();
    let body = server.took().json();
    assert_eq!(body["messages"][0]["content"], "s");
    assert_eq!(body["messages"][1]["content"], "u");
}

#[tokio::test]
async fn a_tool_result_goes_back_with_the_id_of_the_call_it_answers() {
    let server = Server::start(vec![Reply::sse(STREAM)]);
    let client = Client::with_base(&server.base).unwrap();
    let messages = [
        Message::user("name it"),
        Message::Assistant {
            content: None,
            tool_calls: vec![hexsketch_openrouter::ToolCall {
                id: "call_1".into(),
                kind: "function".into(),
                function: hexsketch_openrouter::FunctionCall {
                    name: "name_structure".into(),
                    arguments: "{}".into(),
                },
            }],
        },
        Message::tool("call_1", r#"{"name":"ethanol"}"#),
    ];
    client
        .complete("k", "x/y", &messages, &[], &Cancel::new(), |_| {})
        .await
        .unwrap();
    let body = server.took().json();
    assert_eq!(body["messages"][1]["role"], "assistant");
    assert_eq!(body["messages"][1]["content"], serde_json::Value::Null);
    assert_eq!(body["messages"][1]["tool_calls"][0]["id"], "call_1");
    assert_eq!(body["messages"][1]["tool_calls"][0]["type"], "function");
    assert_eq!(body["messages"][2]["role"], "tool");
    assert_eq!(body["messages"][2]["tool_call_id"], "call_1");
}

#[tokio::test]
async fn signing_out_is_asked_for_only_where_the_key_is_the_problem() {
    for (status, body, signs_out, says) in [
        (401u16, "{}", true, "sign in again"),
        (402, "{}", false, "credit has run out"),
        (429, "{}", false, "Too many requests"),
        (
            500,
            r#"{"error":{"message":"the provider fell over"}}"#,
            false,
            "the provider fell over",
        ),
    ] {
        let server = Server::start(vec![Reply::status(status, body)]);
        let client = Client::with_base(&server.base).unwrap();
        let err = client
            .complete("k", "x/y", &[Message::user("hi")], &[], &Cancel::new(), |_| {})
            .await
            .expect_err("fails");
        assert_eq!(err.signs_out(), signs_out, "{status}: {err}");
        assert!(err.to_string().contains(says), "{status}: {err}");
    }
}

#[tokio::test]
async fn with_no_key_nothing_is_sent_at_all() {
    let server = Server::start(vec![]);
    let client = Client::with_base(&server.base).unwrap();
    let err = client
        .complete("", "x/y", &[Message::user("hi")], &[], &Cancel::new(), |_| {})
        .await
        .expect_err("fails");
    assert!(err.signs_out());
    assert!(err.to_string().contains("Sign in to OpenRouter"), "{err}");
}

#[tokio::test]
async fn stopping_a_turn_ends_it_and_is_not_an_error_to_show() {
    // A reply that never comes: the server takes the request and says nothing.
    let server = Server::start(vec![Reply::sse(
        &"data: {\"choices\":[{\"delta\":{\"content\":\"x\"}}]}\n".repeat(400),
    )]);
    let client = Client::with_base(&server.base).unwrap();
    let cancel = Cancel::new();
    let stopper = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        stopper.stop();
    });
    let err = client
        .complete("k", "x/y", &[Message::user("hi")], &[], &cancel, |_| {})
        .await
        .expect_err("stopped");
    assert!(err.is_cancelled(), "{err}");
    assert!(!err.signs_out());
}

#[tokio::test]
async fn the_model_list_keeps_only_what_can_use_tools() {
    let listing = r#"{"data":[
      {"id":"anthropic/claude-sonnet-5-5","name":"Claude Sonnet 5.5","created":40,"supported_parameters":["tools"],"pricing":{"prompt":"0.000003","completion":"0.000015"}},
      {"id":"some/plain-model","name":"Plain","created":10,"supported_parameters":[],"pricing":{"prompt":"0.000001","completion":"0.000002"}},
      {"id":"free/thing","name":"A Free Thing","created":20,"supported_parameters":["tools"],"pricing":{"prompt":"0","completion":"0"}}
    ]}"#;
    let server = Server::start(vec![Reply::json(listing)]);
    let models = Client::with_base(&server.base).unwrap().tool_models().await.unwrap();
    assert_eq!(
        models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
        ["free/thing", "anthropic/claude-sonnet-5-5"]
    );
    assert!(models[0].free, "no charge either way means free");
    assert!(!models[1].free);
    // Shown per million tokens, which is how prices are quoted.
    assert!(
        (models[1].prompt_price - 3.0).abs() < 1e-9,
        "{}",
        models[1].prompt_price
    );
    assert!((models[1].completion_price - 15.0).abs() < 1e-9);
    assert_eq!(server.took().target, "/models");
}

#[tokio::test]
async fn the_code_is_swapped_for_a_key_with_the_secret_that_never_left() {
    let server = Server::start(vec![Reply::json(r#"{"key":"sk-or-v1-real"}"#)]);
    let client = Client::with_base(&server.base).unwrap();
    let pkce = hexsketch_openrouter::Pkce::new();
    let key = client.exchange_code("the-code", &pkce).await.unwrap();
    assert_eq!(key, "sk-or-v1-real");
    let sent = server.took();
    assert_eq!(sent.target, "/auth/keys");
    let body = sent.json();
    assert_eq!(body["code"], "the-code");
    assert_eq!(body["code_verifier"], pkce.verifier);
    assert_eq!(body["code_challenge_method"], "S256");
}

#[tokio::test]
async fn a_refused_sign_in_says_so_rather_than_storing_an_empty_key() {
    let server = Server::start(vec![Reply::status(400, "{}")]);
    let err = Client::with_base(&server.base)
        .unwrap()
        .exchange_code("stale", &hexsketch_openrouter::Pkce::new())
        .await
        .expect_err("refused");
    assert!(err.to_string().contains("did not sign you in"), "{err}");
}

/// Chemistry is full of characters that take more than one byte: ΔH, 25 °C,
/// −92, Å, α, β, →, ⇌. The network hands a streamed reply over in pieces of
/// whatever size it likes, and a piece can end in the middle of one of them.
#[tokio::test]
async fn a_character_cut_in_half_by_the_network_arrives_whole() {
    const WRITTEN: &str = "ΔH = −92 kJ/mol at 25 °C; the α→β change is ⇌ at 1 Å.";
    let body = format!(
        "data: {}\n\ndata: [DONE]\n\n",
        serde_json::json!({ "choices": [{ "delta": { "content": WRITTEN } }] })
    );
    let server = Server::start(vec![Reply::sse(&body)]);
    let client = Client::with_base(&server.base).unwrap();
    let mut seen: Vec<Event> = Vec::new();
    let reply = client
        .complete(
            "sk-or-test",
            "openai/gpt-5.2",
            &[Message::user("What is the enthalpy?")],
            &tools(),
            &Cancel::new(),
            |e| seen.push(e),
        )
        .await
        .expect("a reply");

    let Message::Assistant { content, .. } = &reply else {
        panic!("an assistant message, got {reply:?}");
    };
    let content = content.as_deref().unwrap_or("");
    assert!(
        !content.contains('\u{FFFD}'),
        "a character was lost at a chunk boundary: {content}"
    );
    assert_eq!(content, WRITTEN);
}

#[tokio::test]
async fn openrouter_being_out_of_reach_says_so_in_words() {
    // Port 1: nothing is listening, so the connection is refused at once.
    let client = Client::with_base("http://127.0.0.1:1").unwrap();
    let err = client.tool_models().await.expect_err("no connection");
    let said = err.to_string();
    assert!(said.starts_with("Could not reach OpenRouter"), "{said}");
    assert!(said.contains("Check your connection"), "{said}");
    // Not reqwest's own wording, which says only that a request was sent.
    assert!(!said.contains("error sending request"), "{said}");
    // Nothing a sign-out should be triggered by.
    assert!(!err.signs_out(), "{said}");
}

#[test]
fn a_turn_knows_itself_apart_from_another() {
    use hexsketch_openrouter::Cancel;
    let turn = Cancel::new();
    let same = turn.clone();
    let other = Cancel::new();
    assert!(turn.is(&same), "a clone is the same turn");
    assert!(!turn.is(&other), "a second turn is not this one");
    // Alike in every visible way, and still not the same turn.
    turn.stop();
    other.stop();
    assert_eq!(turn.is_stopped(), other.is_stopped());
    assert!(!turn.is(&other));
}

#[tokio::test]
async fn a_reply_cut_off_says_the_connection_was_lost() {
    use hexsketch_openrouter::{Cancel, Error};
    use std::io::{Read, Write};
    // More is promised than is ever sent.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let _ = stream.read(&mut [0u8; 4096]);
        let _ = stream.write_all(
            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: 9999\r\n\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"Half\"}}]}\n\n",
        );
    });
    let client = Client::with_base(&base).unwrap();
    let err = client
        .complete("not-a-key", "x/y", &[], &[], &Cancel::new(), |_| {})
        .await
        .expect_err("half a reply is not a reply");
    assert!(matches!(err, Error::Interrupted), "{err:?}");
}
