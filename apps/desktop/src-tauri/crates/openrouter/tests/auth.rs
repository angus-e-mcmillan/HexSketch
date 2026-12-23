//! Signing in: the PKCE exchange, and the port that catches the code.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::time::Duration;

use hexsketch_openrouter::auth::{Loopback, Pkce};

#[test]
fn the_challenge_is_the_sha256_of_the_verifier_as_rfc_7636_says() {
    // The worked example from RFC 7636 appendix B. If this holds, OpenRouter
    // will accept the exchange; if it does not, nothing else matters.
    let pkce = Pkce::from_verifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into());
    assert_eq!(pkce.challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
}

#[test]
fn a_fresh_verifier_is_long_random_and_url_safe() {
    let a = Pkce::new();
    let b = Pkce::new();
    assert_ne!(a.verifier, b.verifier, "each sign-in gets its own secret");
    // RFC 7636 wants 43 to 128 characters from the unreserved set.
    assert!((43..=128).contains(&a.verifier.len()), "{}", a.verifier.len());
    assert!(
        a.verifier
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-._~".contains(c)),
        "{}",
        a.verifier
    );
    assert!(
        a.challenge
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c)),
        "{}",
        a.challenge
    );
}

#[test]
fn the_sign_in_address_sends_the_user_back_to_this_machine_only() {
    let back = Loopback::bind().expect("a port");
    let url = back.sign_in_url();
    assert!(url.starts_with("https://openrouter.ai/auth?"), "{url}");
    // The loopback address, url-encoded, and never a public one: the code is a
    // secret, and the whole point is that it reaches no other machine.
    assert!(
        url.contains(&format!(
            "callback_url=http%3A%2F%2F127.0.0.1%3A{}%2Fcallback",
            back.port()
        )),
        "{url}"
    );
    assert!(url.contains("code_challenge_method=S256"), "{url}");
    assert!(
        url.contains(&format!("code_challenge={}", back.pkce.challenge)),
        "{url}"
    );
    // The secret itself is never in the address.
    assert!(
        !url.contains(&back.pkce.verifier),
        "the verifier must not leave this machine"
    );
}

/// Knock on the port the way a browser would, and read the reply.
fn visit(port: u16, target: &str) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", port)).expect("connects");
    write!(s, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
    s.flush().unwrap();
    let mut out = String::new();
    let mut reader = BufReader::new(s);
    let mut line = String::new();
    while reader.read_line(&mut line).map(|n| n > 0).unwrap_or(false) {
        out.push_str(&line);
        line.clear();
    }
    out
}

#[test]
fn the_code_is_caught_from_the_browser_and_the_user_is_told_they_can_close_it() {
    let back = Loopback::bind().expect("a port");
    let port = back.port();
    let waiting = std::thread::spawn(move || back.wait_for_code(Duration::from_secs(10)));
    let page = visit(port, "/callback?code=abc123&scope=openrouter");
    assert!(page.starts_with("HTTP/1.1 200 OK"), "{page}");
    assert!(page.contains("You can close this window"), "{page}");
    assert_eq!(waiting.join().unwrap().unwrap(), "abc123");
}

#[test]
fn a_knock_with_no_code_is_answered_and_the_wait_goes_on() {
    // A browser pre-fetch, a port scanner, or the user's own favicon request:
    // none of them is OpenRouter coming back, and none should end the sign-in.
    let back = Loopback::bind().expect("a port");
    let port = back.port();
    let waiting = std::thread::spawn(move || back.wait_for_code(Duration::from_secs(10)));
    let page = visit(port, "/favicon.ico");
    assert!(page.contains("Not signed in"), "{page}");
    // The real one still gets through.
    visit(port, "/callback?code=second");
    assert_eq!(waiting.join().unwrap().unwrap(), "second");
}

#[test]
fn a_code_with_escaped_characters_comes_back_as_it_was_sent() {
    let back = Loopback::bind().expect("a port");
    let port = back.port();
    let waiting = std::thread::spawn(move || back.wait_for_code(Duration::from_secs(10)));
    visit(port, "/callback?state=x&code=a%2Bb%2Fc%3D");
    assert_eq!(waiting.join().unwrap().unwrap(), "a+b/c=");
}

#[test]
fn giving_up_is_not_an_endless_wait() {
    // Nobody knocks on the port at all: this is the user who closes the
    // sign-in window and never comes back. The wait has to end on its own,
    // and an earlier version of this test knocked once to wake it, which hid
    // the fact that without the knock it would have waited for ever.
    let back = Loopback::bind().expect("a port");
    let started = std::time::Instant::now();
    let waiting = std::thread::spawn(move || back.wait_for_code(Duration::from_millis(150)));
    assert!(waiting.join().unwrap().is_err());
    let took = started.elapsed();
    assert!(took >= Duration::from_millis(150), "gave up early: {took:?}");
    assert!(took < Duration::from_secs(5), "took {took:?}");
}
