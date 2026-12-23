//! Signing in to OpenRouter from a desktop application.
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

use std::io::{BufRead, BufReader, Write};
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

/// A port on this machine, listening for OpenRouter to send the user back.
pub struct Loopback {
    listener: TcpListener,
    pub pkce: Pkce,
}

/// What the browser is shown once the code is in: the user never types
/// anything here, so it only has to say the window can be closed.
const DONE_PAGE: &str = "<!doctype html><html><head><meta charset=\"utf-8\"><title>Signed in</title>\
<style>body{font:16px/1.5 system-ui,sans-serif;margin:4rem auto;max-width:28rem;padding:0 1rem;color:#222}\
h1{font-size:1.25rem}</style></head><body><h1>Signed in to OpenRouter</h1>\
<p>You can close this window and go back to HexSketch.</p></body></html>";

const FAILED_PAGE: &str = "<!doctype html><html><head><meta charset=\"utf-8\"><title>Not signed in</title>\
<style>body{font:16px/1.5 system-ui,sans-serif;margin:4rem auto;max-width:28rem;padding:0 1rem;color:#222}\
h1{font-size:1.25rem}</style></head><body><h1>Not signed in</h1>\
<p>OpenRouter sent no code back. Go back to HexSketch and try again.</p></body></html>";

impl Loopback {
    /// Take a port the operating system picks, on this machine only.
    pub fn bind() -> Result<Self, Error> {
        let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
            .map_err(|e| Error::SignIn(format!("Could not listen for the sign-in to come back: {e}")))?;
        Ok(Self {
            listener,
            pkce: Pkce::new(),
        })
    }

    pub fn port(&self) -> u16 {
        self.listener.local_addr().map(|a| a.port()).unwrap_or(0)
    }

    pub fn callback_url(&self) -> String {
        format!("http://127.0.0.1:{}/callback", self.port())
    }

    /// Where to send the user's browser.
    pub fn sign_in_url(&self) -> String {
        let callback = urlencode(&self.callback_url());
        format!(
            "https://openrouter.ai/auth?callback_url={callback}&code_challenge={}&code_challenge_method=S256",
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
                    if let Some(code) = read_code(stream) {
                        return Ok(code);
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    // Nothing yet. Long enough not to spin, short enough that
                    // the browser coming back feels immediate.
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(_) => continue,
            }
        }
        Err(Error::SignIn("The sign-in was not finished".into()))
    }
}

/// Read one request and, if it carries a code, answer and return it.
fn read_code(mut stream: TcpStream) -> Option<String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let mut line = String::new();
    // Only the request line is needed: "GET /callback?code=… HTTP/1.1".
    if BufReader::new(stream.try_clone().ok()?).read_line(&mut line).is_err() {
        return None;
    }
    let target = line.split_whitespace().nth(1).unwrap_or("");
    let code = code_in(target);
    let page = if code.is_some() { DONE_PAGE } else { FAILED_PAGE };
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
    let query = target.split_once('?')?.1;
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == "code" && !v.is_empty()).then(|| urldecode(v))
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

fn urldecode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => match u8::from_str_radix(&s[i + 1..i + 3], 16) {
                Ok(b) => {
                    out.push(b);
                    i += 3;
                }
                Err(_) => {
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
