//! Reading a streamed reply, fed the bytes a provider really sends.

use hexsketch_openrouter::stream::{Event, Reader};

/// Feed a whole response in one go.
fn read(body: &str) -> Reader {
    let mut r = Reader::new();
    r.feed(body).expect("reads");
    r
}

const CHUNK: &str = r#"{"choices":[{"delta":{"content":"Hello"}}]}"#;

#[test]
fn reads_text_as_it_arrives_and_reports_the_whole_reply_each_time() {
    let mut r = Reader::new();
    let events = r.feed(&format!("data: {CHUNK}\n")).unwrap();
    assert_eq!(events, vec![Event::Text("Hello".into())]);
    // The next piece comes with everything before it, which is what a chat shows.
    let more = r
        .feed("data: {\"choices\":[{\"delta\":{\"content\":\" there\"}}]}\n")
        .unwrap();
    assert_eq!(more, vec![Event::Text("Hello there".into())]);
    assert_eq!(r.finish().unwrap(), ("Hello there".into(), vec![]));
}

#[test]
fn a_line_split_between_two_chunks_is_joined_up() {
    // The network splits where it likes: mid-line, mid-word, mid-character.
    let whole = format!("data: {CHUNK}\ndata: [DONE]\n");
    for cut in 1..whole.len() {
        if !whole.is_char_boundary(cut) {
            continue;
        }
        let mut r = Reader::new();
        let mut text = Vec::new();
        for part in [&whole[..cut], &whole[cut..]] {
            for e in r.feed(part).unwrap() {
                if let Event::Text(t) = e {
                    text.push(t);
                }
            }
        }
        assert!(r.is_done(), "cut at {cut} should still see the end");
        assert_eq!(text, vec!["Hello".to_string()], "cut at {cut}");
    }
}

#[test]
fn comments_and_unreadable_chunks_are_skipped_rather_than_failing_the_reply() {
    // OpenRouter sends ": OPENROUTER PROCESSING" while it waits for a provider.
    let r = read(&format!(
        ": OPENROUTER PROCESSING\ndata: not json\ndata: {CHUNK}\ndata: [DONE]\n"
    ));
    assert!(r.is_done());
    assert_eq!(r.finish().unwrap().0, "Hello");
}

#[test]
fn a_tool_call_is_put_back_together_from_its_pieces() {
    // Its id and name come first, then its arguments a few characters at a time.
    let body = concat!(
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"show_in_\"}}]}}]}\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"name\":\"sketcher\",\"arguments\":\"{\\\"struct\"}}]}}]}\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"ure\\\":\\\"CCO\\\"}\"}}]}}]}\n",
        "data: [DONE]\n",
    );
    let (text, calls) = read(body).finish().unwrap();
    assert_eq!(text, "");
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].id, "call_1");
    assert_eq!(calls[0].kind, "function");
    assert_eq!(calls[0].function.name, "show_in_sketcher");
    assert_eq!(calls[0].function.arguments, r#"{"structure":"CCO"}"#);
}

#[test]
fn several_tool_calls_keep_their_own_arguments_whatever_order_they_arrive_in() {
    let body = concat!(
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":1,\"id\":\"b\",\"function\":{\"name\":\"name_structure\",\"arguments\":\"{\\\"b\\\":1}\"}}]}}]}\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"a\",\"function\":{\"name\":\"validate_structure\",\"arguments\":\"{\\\"a\\\":1}\"}}]}}]}\n",
        "data: [DONE]\n",
    );
    let (_, calls) = read(body).finish().unwrap();
    // Returned in the index order the model gave them, not the order they arrived.
    assert_eq!(calls.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
    assert_eq!(calls[0].function.arguments, r#"{"a":1}"#);
    assert_eq!(calls[1].function.arguments, r#"{"b":1}"#);
}

#[test]
fn the_cost_of_the_turn_comes_with_the_last_chunk() {
    let body = format!("data: {CHUNK}\ndata: {{\"usage\":{{\"cost\":0.00123}}}}\ndata: [DONE]\n");
    let mut r = Reader::new();
    let events = r.feed(&body).unwrap();
    assert!(events.contains(&Event::Cost(0.00123)), "{events:?}");
}

#[test]
fn an_error_chunk_ends_the_reply_with_what_the_provider_said() {
    let mut r = Reader::new();
    let err = r
        .feed("data: {\"error\":{\"message\":\"upstream is down\"}}\n")
        .expect_err("an error chunk fails");
    assert!(err.to_string().contains("upstream is down"), "{err}");
}

#[test]
fn a_model_that_spends_its_whole_allowance_thinking_says_so() {
    // Not a fault: the reply is empty because the thinking budget ran out, and
    // telling the user that is the difference between a dead end and a retry.
    let r = read("data: {\"choices\":[{\"finish_reason\":\"length\",\"delta\":{}}]}\ndata: [DONE]\n");
    let err = r.finish().expect_err("no answer");
    assert!(err.to_string().contains("thought for as long as it may"), "{err}");
}

#[test]
fn an_empty_reply_with_no_reason_is_reported_as_one() {
    let r = read("data: {\"choices\":[{\"delta\":{}}]}\ndata: [DONE]\n");
    let err = r.finish().expect_err("no answer");
    assert!(err.to_string().contains("empty reply"), "{err}");
}

#[test]
fn nothing_is_emitted_until_a_line_is_whole() {
    let mut r = Reader::new();
    // No newline yet, so the chunk is not a line and nothing has been read.
    assert_eq!(
        r.feed("data: {\"choices\":[{\"delta\":{\"content\":\"Hi").unwrap(),
        vec![]
    );
    assert_eq!(r.feed("\"}}]}\n").unwrap(), vec![Event::Text("Hi".into())]);
}

#[test]
fn a_wild_tool_call_index_is_ignored_rather_than_made_room_for() {
    // The index says where a piece of a tool call belongs, and room is made
    // up to it. One number out of a corrupted or buggy stream used to mean an
    // allocation of that size -- for this index, hundreds of gigabytes, and
    // the application killed for asking while the drawing was still open.
    let mut r = Reader::new();
    let wild = "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":4000000000,\
        \"id\":\"x\",\"function\":{\"name\":\"draw\",\"arguments\":\"{}\"}}]}}]}\n";
    assert_eq!(r.feed(wild).unwrap(), vec![]);
    // A real call alongside it still arrives.
    r.feed(
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\
        \"id\":\"call_1\",\"function\":{\"name\":\"show\",\"arguments\":\"{\\\"smiles\\\":\\\"CCO\\\"}\"}}]}}]}\n",
    )
    .unwrap();
    let (text, calls) = r.finish().expect("a reply");
    assert_eq!(text, "");
    assert_eq!(calls.len(), 1, "only the call that could be real");
    assert_eq!(calls[0].id, "call_1");
    assert_eq!(calls[0].function.name, "show");
}

#[test]
fn tool_calls_in_any_order_still_come_out_in_order() {
    let mut r = Reader::new();
    for (index, name) in [(2usize, "third"), (0, "first"), (1, "second")] {
        r.feed(&format!(
            "data: {{\"choices\":[{{\"delta\":{{\"tool_calls\":[{{\"index\":{index},\
            \"id\":\"c{index}\",\"function\":{{\"name\":\"{name}\",\"arguments\":\"{{}}\"}}}}]}}}}]}}\n"
        ))
        .unwrap();
    }
    let (_, calls) = r.finish().expect("a reply");
    let names: Vec<&str> = calls.iter().map(|c| c.function.name.as_str()).collect();
    assert_eq!(names, ["first", "second", "third"]);
}

#[test]
fn a_null_list_does_not_lose_the_text_beside_it() {
    let r = read(
        "data: {\"choices\":[{\"delta\":{\"content\":\"Hi\",\"tool_calls\":null}}]}\ndata: {\"choices\":null,\"usage\":{\"cost\":0.1}}\n",
    );
    assert_eq!(r.finish().unwrap().0, "Hi");
}

#[test]
fn calls_that_are_not_numbered_are_told_apart_by_their_ids() {
    let piece = |id: &str, name: &str, args: &str| serde_json::json!({"choices":[{"delta":{"tool_calls":[{"id": if id.is_empty() { None } else { Some(id) }, "function":{"name": if name.is_empty() { None } else { Some(name) },"arguments":args}}]}}]});
    // No space after "data:" either, which the format allows.
    let r = read(&format!(
        "data:{}\ndata:{}\ndata:{}\n",
        piece("a", "one", "{"),
        piece("", "", "}"),
        piece("b", "two", "{}")
    ));
    let calls = r.finish().unwrap().1;
    let seen: Vec<_> = calls
        .iter()
        .map(|c| (c.id.as_str(), c.function.name.as_str(), c.function.arguments.as_str()))
        .collect();
    assert_eq!(seen, vec![("a", "one", "{}"), ("b", "two", "{}")]);
}
