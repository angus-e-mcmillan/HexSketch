//! Signing in to OpenRouter from a desktop application, and to HexSketch itself.
//!
//! The website signs in through a popup that comes back to hexsketch.com. A
//! desktop application has no origin to come back to, and handing the code to
//! a website would be handing it to somebody else, so it does what native
//! applications do: it listens on a port on this machine, sends the user to
//! openrouter.ai with `http://127.0.0.1:<port>` as the address to return to,
//! and catches the code itself. Nothing but this machine ever sees it.
//!
//! The exchange is PKCE (RFC 7636): a random secret is kept here and only its
//! SHA-256 is sent out, so the code is worthless to anyone who intercepts it.
//!
//! hexsketch.com's `/connect` hands over a HexSketch sign-in in the same way.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::time::Duration;

use base64::Engine;
use sha2::{Digest, Sha256};

use crate::error::Error;

/// The secret kept on this machine, and the challenge sent to OpenRouter.
#[derive(Debug, Clone)]
pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
}

fn base64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

impl Pkce {
    pub fn new() -> Self {
        let mut bytes = [0u8; 32];
        rand::fill(&mut bytes);
        Self::from_verifier(base64url(&bytes))
    }

    pub fn from_verifier(verifier: String) -> Self {
        let challenge = base64url(&Sha256::digest(verifier.as_bytes()));
        Self { verifier, challenge }
    }
}

impl Default for Pkce {
    fn default() -> Self {
        Self::new()
    }
}

/// A port on this machine, listening for a website to send the user back.
pub struct Loopback {
    listener: TcpListener,
    pub pkce: Pkce,
    /// Sent to OpenRouter and handed back unchanged, so a callback can be
    /// told from anything else that knocks on the port.
    state: String,
    /// The website, by name, for the page the browser is left on.
    who: &'static str,
}

/// What the key OpenRouter makes is called in the user's own account.
///
/// Without it the key is labelled after the loopback address, and the port in
/// that address is a fresh random one each time: a user who signs in twice
/// gets `localhost:49812` and `localhost:51423`, and no way to tell which key
/// is HexSketch's when they come to revoke one.
const KEY_LABEL: &str = "HexSketch";

/// What the browser is left on: the user never types anything here, so it only
/// has to say the window can be closed, or that nothing came of it.
fn page(who: &str, done: bool) -> String {
    let (title, says) = if done {
        (
            format!("You\u{2019}re signed in to {who}"),
            "You can close this window. HexSketch is open and ready.".to_owned(),
        )
    } else {
        (
            "Not signed in".to_owned(),
            format!("{who} sent no code back. Go back to HexSketch and try again."),
        )
    };
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>{title}</title>\
<style>:root{{color-scheme:light dark}}body{{font:16px/1.5 system-ui,sans-serif;margin:0;min-height:90vh;display:grid;place-content:center;justify-items:center;text-align:center;padding:0 1rem}}\
svg{{width:52px;height:52px}}h1{{font-size:1.4rem;margin:18px 0 4px}}p{{margin:0;opacity:.7}}</style></head><body>\
<svg viewBox=\"0 0 32 32\"><rect width=\"32\" height=\"32\" rx=\"7\" fill=\"#11102a\"/><g fill=\"none\" stroke=\"#fff\" stroke-width=\"2.2\" stroke-linejoin=\"round\"><path d=\"M16 5.5l9.1 5.25v10.5L16 26.5l-9.1-5.25v-10.5z\"/><path d=\"M16 9.6l5.5 3.2M21.5 19.2L16 22.4M10.5 12.8v6.4\" stroke-width=\"1.7\"/></g></svg>\
<h1>{title}</h1><p>{says}</p></body></html>"
    )
}

impl Loopback {
    /// Take a port the operating system picks, on this machine only.
    pub fn bind() -> Result<Self, Error> {
        Self::bind_for("OpenRouter")
    }

    /// The same, for a sign-in to somewhere else.
    pub fn bind_for(who: &'static str) -> Result<Self, Error> {
        let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
            .map_err(|e| Error::SignIn(format!("Could not listen for the sign-in to come back: {e}")))?;
        let mut bytes = [0u8; 16];
        rand::fill(&mut bytes);
        Ok(Self {
            listener,
            pkce: Pkce::new(),
            state: base64url(&bytes),
            who,
        })
    }

    pub fn port(&self) -> u16 {
        self.listener.local_addr().map(|a| a.port()).unwrap_or(0)
    }

    /// What has to come back with the code.
    pub fn state(&self) -> &str {
        &self.state
    }

    pub fn callback_url(&self) -> String {
        format!("http://127.0.0.1:{}/callback", self.port())
    }

    /// Where to send the user's browser.
    pub fn sign_in_url(&self) -> String {
        let callback = urlencode(&self.callback_url());
        let state = urlencode(&self.state);
        let label = urlencode(KEY_LABEL);
        format!(
            "https://openrouter.ai/auth?callback_url={callback}&code_challenge={}&code_challenge_method=S256&state={state}&key_label={label}",
            self.pkce.challenge
        )
    }

    /// Wait for the browser to come back, and give up after `timeout` so a
    /// user who closes the window without signing in is not left waiting.
    ///
    /// Anything may knock on a listening port, so requests that carry no code
    /// are answered and ignored rather than ending the wait.
    pub fn wait_for_code(&self, timeout: Duration) -> Result<String, Error> {
        // Asked for connections rather than waiting for one, because waiting
        // for one never ends: someone who closes the sign-in window without
        // finishing it never connects at all, and a blocking accept would sit
        // there for as long as the application ran, holding the port and a
        // thread. The deadline has to be looked at while nothing is arriving,
        // which means asking every so often and giving up when the time is up.
        self.listener
            .set_nonblocking(true)
            .map_err(|e| Error::SignIn(format!("Could not wait for the sign-in: {e}")))?;
        let deadline = std::time::Instant::now() + timeout;
        while std::time::Instant::now() < deadline {
            match self.listener.accept() {
                Ok((stream, _)) => {
                    // This one conversation is read the ordinary way; only the
                    // waiting had to be interruptible.
                    let _ = stream.set_nonblocking(false);
                    if let Some(code) = read_code(stream, &self.state, self.who) {
                        return Ok(code);
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    // Nothing yet. Long enough not to spin, short enough that
                    // the browser coming back feels immediate.
                    std::thread::sleep(Duration::from_millis(20));
                }
                // Something else went wrong with this one connection. Carry
                // on waiting -- but wait, rather than ask again at once: an
                // error that does not clear (no file handles left, say) would
                // otherwise spin a processor flat out for the whole five
                // minutes while the user sits looking at a sign-in page.
                Err(_) => std::thread::sleep(Duration::from_millis(20)),
            }
        }
        Err(Error::SignIn("The sign-in was not finished".into()))
    }
}

/// Read one request and, if it carries a code meant for us, answer and return it.
/// How much of a request will be read before giving up on it.
///
/// Only the first line is wanted, and a real one is a couple of hundred bytes.
/// Without a limit, read_line goes on until it meets a newline: anything else
/// on this machine could connect and pour bytes in with none, and the
/// application would grow until it was killed. The ten-second timeout does not
/// help, because over loopback ten seconds is gigabytes.
const MOST_REQUEST: u64 = 16 * 1024;

/// The first line of an HTTP request, up to what is worth reading.
///
/// Separate from the socket so that it can be given a stream of nonsense in a
/// test without one.
fn request_line(from: impl Read) -> Option<String> {
    let mut line = String::new();
    // Only the request line is needed: "GET /callback?code=… HTTP/1.1".
    // Invalid UTF-8 fails here too, which is right: a real request is ASCII.
    BufReader::new(from.take(MOST_REQUEST)).read_line(&mut line).ok()?;
    Some(line)
}

fn read_code(mut stream: TcpStream, state: &str, who: &str) -> Option<String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let line = request_line(stream.try_clone().ok()?)?;
    let target = line.split_whitespace().nth(1).unwrap_or("");
    let code = code_in(target).filter(|_| state_fits(target, state));
    let page = page(who, code.is_some());
    let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
    code
}

/// The `code` in a request target such as `/callback?code=abc&scope=x`.
pub(crate) fn code_in(target: &str) -> Option<String> {
    value_in(target, "code")
}

/// Whether this callback is the one this sign-in asked for.
///
/// OpenRouter hands `state` back unchanged, so a callback carrying somebody
/// else's is not an answer to this request and its code is not taken.
///
/// A callback carrying none at all is allowed through, because what stands
/// between a stray code and the user's account is PKCE, not this: the code is
/// issued against a challenge, and OpenRouter will not exchange it without
/// the verifier that made that challenge, which never leaves this machine.
/// `state` is the second lock, and refusing a callback for want of it would
/// mean no one could sign in at all if OpenRouter ever stopped sending it.
pub(crate) fn state_fits(target: &str, expected: &str) -> bool {
    match value_in(target, "state") {
        Some(sent) => sent == expected,
        None => true,
    }
}

fn value_in(target: &str, name: &str) -> Option<String> {
    let query = target.split_once('?')?.1;
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == name && !v.is_empty()).then(|| urldecode(v))
    })
}

fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// One hex digit, or nothing if it is not one.
fn nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Read the escapes in a query value, as a browser wrote them.
///
/// Byte by byte, never by slicing the string. Slicing it panics where the
/// slice would cut a character in half, and `%` followed by anything that is
/// not plain ASCII does exactly that -- in a request that anything on this
/// machine can send to the port the sign-in listens on.
fn urldecode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => match nibble(bytes[i + 1]).zip(nibble(bytes[i + 2])) {
                Some((hi, lo)) => {
                    out.push(hi << 4 | lo);
                    i += 3;
                }
                None => {
                    out.push(b'%');
                    i += 1;
                }
            },
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::code_in;

    fn code(target: &str) -> Option<String> {
        code_in(target)
    }

    #[test]
    fn escapes_are_read_and_half_written_ones_are_left_as_they_are() {
        assert_eq!(code("/callback?code=a%2Bb%2Fc%3D").as_deref(), Some("a+b/c="));
        assert_eq!(code("/callback?code=one%20two").as_deref(), Some("one two"));
        // A per cent with nothing usable after it stands for itself rather
        // than swallowing what follows or ending the read.
        assert_eq!(code("/callback?code=abc%").as_deref(), Some("abc%"));
        assert_eq!(code("/callback?code=ab%zz").as_deref(), Some("ab%zz"));
        assert_eq!(code("/callback?code=ab%f").as_deref(), Some("ab%f"));
        // The case that used to panic: a per cent in front of a character
        // that is more than one byte.
        assert_eq!(code("/callback?code=%aé").as_deref(), Some("%aé"));
    }

    #[test]
    fn a_request_with_no_code_in_it_has_no_code() {
        assert_eq!(code("/favicon.ico"), None);
        assert_eq!(code("/callback"), None);
        assert_eq!(code("/callback?scope=openrouter"), None);
        // An empty one is not a code either.
        assert_eq!(code("/callback?code="), None);
    }

    #[test]
    fn the_code_is_found_wherever_it_sits_among_the_rest() {
        assert_eq!(code("/callback?state=x&code=abc&scope=y").as_deref(), Some("abc"));
        // Everything after the first equals belongs to the value.
        assert_eq!(code("/callback?code=a=b").as_deref(), Some("a=b"));
    }
}

#[cfg(test)]
mod request_tests {
    use super::*;

    /// A reader that never stops and never sends a newline.
    struct Endless;
    impl Read for Endless {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            buf.fill(b'A');
            Ok(buf.len())
        }
    }

    #[test]
    fn a_request_that_never_ends_is_not_read_for_ever() {
        // Without a limit this never returns, and the application grows until
        // it is killed. With one it comes back holding at most the limit.
        let line = request_line(Endless).expect("a line, cut short");
        assert!(line.len() as u64 <= MOST_REQUEST, "read {} bytes", line.len());
    }

    #[test]
    fn a_request_cut_short_yields_no_code() {
        // What comes back is not a request line, so nothing is taken from it.
        let line = request_line(Endless).expect("a line");
        let target = line.split_whitespace().nth(1).unwrap_or("");
        assert_eq!(code_in(target), None);
    }

    #[test]
    fn an_ordinary_request_line_is_read_whole() {
        let request = b"GET /callback?code=abc123&state=xyz HTTP/1.1\r\nHost: localhost\r\n\r\n";
        let line = request_line(&request[..]).expect("a line");
        assert!(line.starts_with("GET /callback?code=abc123"), "{line}");
        let target = line.split_whitespace().nth(1).unwrap_or("");
        assert_eq!(code_in(target).as_deref(), Some("abc123"));
        assert!(state_fits(target, "xyz"));
    }

    #[test]
    fn a_long_but_valid_request_line_still_fits() {
        // Real callbacks carry a scope and other parameters; none of that
        // comes near the limit.
        let mut target = String::from("GET /callback?code=abc123&state=xyz&scope=");
        target.push_str(&"a".repeat(1000));
        target.push_str(" HTTP/1.1\r\n");
        let line = request_line(target.as_bytes()).expect("a line");
        let t = line.split_whitespace().nth(1).unwrap_or("");
        assert_eq!(code_in(t).as_deref(), Some("abc123"));
    }
}
