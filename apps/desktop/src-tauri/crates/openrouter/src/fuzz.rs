//! Nonsense in, no panic out.
//!
//! Everything here reads something HexSketch did not write: bytes off a socket
//! during sign-in, a stream from whichever provider OpenRouter routed to, a
//! model list from the network. A panic in any of them is not a wrong answer
//! -- it unwinds through a Tauri command or kills the thread a sign-in is
//! waiting on, with the drawing still in the window. So they are fed rubbish
//! on purpose, and are only required to not fall over.

use crate::auth::{code_in, state_fits};
use crate::models::parse_listing;
use crate::stream::Reader;
use crate::whole_characters;

/// xorshift: the same nonsense on every machine and every run.
fn rng(seed: &mut u64) -> u64 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    *seed
}

/// A string built out of the pieces that actually turn up in these formats,
/// which finds far more than random letters would.
fn brew(seed: &mut u64, parts: &[&str], most: u64) -> String {
    let n = rng(seed) % most;
    let mut s = String::new();
    for _ in 0..n {
        s.push_str(parts[(rng(seed) as usize) % parts.len()]);
    }
    s
}

#[test]
fn a_callback_of_nonsense_is_read_without_falling_over() {
    // Anything at all may knock on a listening port.
    let parts = [
        "/callback",
        "?",
        "&",
        "=",
        "code",
        "state",
        "%",
        "%2",
        "%zz",
        "%e9",
        "%c3",
        "%c3%28",
        "+",
        " ",
        "\t",
        "é",
        "\u{1F9EA}",
        "a",
        "..",
        "#",
        "//",
        "\u{0}",
        "\u{7f}",
    ];
    let mut seed = 0xC0FF_EE00_u64;
    for _ in 0..40_000 {
        let target = brew(&mut seed, &parts, 20);
        let expected = brew(&mut seed, &parts, 4);
        let _ = code_in(&target);
        let _ = state_fits(&target, &expected);
    }
}

#[test]
fn a_model_list_of_nonsense_is_parsed_without_falling_over() {
    let parts = [
        "{",
        "}",
        "[",
        "]",
        "\"",
        ":",
        ",",
        "data",
        "id",
        "name",
        "pricing",
        "prompt",
        "completion",
        "supported_parameters",
        "tools",
        "created",
        "0",
        "-1",
        "1e400",
        "null",
        "true",
        "9999999999999999999999",
        "\u{1F9EA}",
        "\\",
        "\\u0000",
        " ",
    ];
    let mut seed = 0xBEEF_0001_u64;
    for _ in 0..20_000 {
        let _ = parse_listing(&brew(&mut seed, &parts, 30));
    }
}

#[test]
fn a_stream_of_nonsense_is_read_without_falling_over() {
    let parts = [
        "data:",
        "data: ",
        "{",
        "}",
        "[",
        "]",
        "\"",
        ":",
        ",",
        "\n",
        "\r\n",
        " ",
        "choices",
        "delta",
        "content",
        "tool_calls",
        "index",
        "function",
        "arguments",
        "name",
        "id",
        "usage",
        "cost",
        "finish_reason",
        "length",
        "error",
        "message",
        "[DONE]",
        "null",
        "0",
        "-1",
        "99999999999999999999",
        "1e400",
        "\u{1F9EA}",
        "\\u",
        "\\",
        "é",
        ": ping",
    ];
    let mut seed = 0x5EED_1234_u64;
    for _ in 0..40_000 {
        let mut r = Reader::new();
        // Fed in several goes, because a provider's chunks fall where they fall.
        for _ in 0..(rng(&mut seed) % 4) {
            let _ = r.feed(&brew(&mut seed, &parts, 14));
        }
        let _ = r.finish();
    }
}

#[test]
fn bytes_that_are_not_text_are_taken_without_falling_over() {
    // The network cuts a reply wherever it likes, including inside a character.
    let mut seed = 0x1234_ABCD_u64;
    for _ in 0..20_000 {
        let n = (rng(&mut seed) % 40) as usize;
        let mut bytes: Vec<u8> = (0..n).map(|_| (rng(&mut seed) % 256) as u8).collect();
        let mut taken = String::new();
        // Drained a few times over, as the streaming loop does.
        for _ in 0..3 {
            taken.push_str(&whole_characters(&mut bytes));
        }
        // Whatever came out must be text, and nothing may be invented.
        assert!(taken.len() <= n + 3 * 3, "more came out than went in");
    }
}
