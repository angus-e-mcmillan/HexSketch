//! A stand-in for openrouter.ai: enough HTTP to answer the calls this crate
//! makes, so the client can be tested without a network or an account.

#![allow(dead_code)]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::sync::mpsc::{channel, Receiver};
use std::thread;

/// What the mock should answer with.
pub struct Reply {
    pub status: u16,
    pub body: String,
    /// Sent a piece at a time with a pause between, as a streamed reply is.
    pub stream: bool,
}

impl Reply {
    pub fn json(body: &str) -> Self {
        Self {
            status: 200,
            body: body.into(),
            stream: false,
        }
    }
    pub fn status(status: u16, body: &str) -> Self {
        Self {
            status,
            body: body.into(),
            stream: false,
        }
    }
    pub fn sse(body: &str) -> Self {
        Self {
            status: 200,
            body: body.into(),
            stream: true,
        }
    }
}

/// What the client sent, so a test can check the request as well as the reply.
#[derive(Debug, Clone)]
pub struct Seen {
    pub target: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl Seen {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
    pub fn json(&self) -> serde_json::Value {
        serde_json::from_str(&self.body).unwrap_or(serde_json::Value::Null)
    }
}

pub struct Server {
    pub base: String,
    seen: Receiver<Seen>,
}

impl Server {
    /// Answer each request in turn with the next reply, then stop.
    pub fn start(replies: Vec<Reply>) -> Self {
        let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))).expect("a port");
        let port = listener.local_addr().unwrap().port();
        let (tx, seen) = channel();
        thread::spawn(move || {
            for reply in replies {
                let Ok((stream, _)) = listener.accept() else { return };
                let mut stream = stream;
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).ok();
                let target = line.split_whitespace().nth(1).unwrap_or("").to_owned();
                let mut headers = Vec::new();
                let mut length = 0usize;
                loop {
                    let mut h = String::new();
                    if reader.read_line(&mut h).unwrap_or(0) == 0 || h.trim().is_empty() {
                        break;
                    }
                    if let Some((k, v)) = h.trim().split_once(':') {
                        if k.eq_ignore_ascii_case("content-length") {
                            length = v.trim().parse().unwrap_or(0);
                        }
                        headers.push((k.to_owned(), v.trim().to_owned()));
                    }
                }
                let mut body = vec![0u8; length];
                if length > 0 {
                    reader.read_exact(&mut body).ok();
                }
                tx.send(Seen {
                    target,
                    headers,
                    body: String::from_utf8_lossy(&body).into_owned(),
                })
                .ok();

                let kind = if reply.stream {
                    "text/event-stream"
                } else {
                    "application/json"
                };
                let head = format!(
                    "HTTP/1.1 {} OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    reply.status,
                    reply.body.len()
                );
                stream.write_all(head.as_bytes()).ok();
                if reply.stream {
                    // A few bytes at a time, so the reader really is reading a stream.
                    for piece in reply.body.as_bytes().chunks(7) {
                        if stream.write_all(piece).is_err() {
                            break;
                        }
                        stream.flush().ok();
                        thread::sleep(std::time::Duration::from_millis(1));
                    }
                } else {
                    stream.write_all(reply.body.as_bytes()).ok();
                }
                stream.flush().ok();
            }
        });
        Self {
            base: format!("http://127.0.0.1:{port}"),
            seen,
        }
    }

    /// The next request the client made.
    pub fn took(&self) -> Seen {
        self.seen
            .recv_timeout(std::time::Duration::from_secs(10))
            .expect("a request")
    }
}
