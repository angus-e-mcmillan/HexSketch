//! The HexSketch account the desktop application needs before it opens.
//!
//! Accounts are free, and live at hexsketch.com (`apps/web/accounts.ts`).
//! Signing in is an emailed code; what comes back is a token, to ask again
//! with, and a [`Pass`], which is what lets the application open. The two are
//! kept together ([`Saved`]) in a file of the user's own.
//!
//! This crate knows nothing of the window, so all of it is tested on its own.

mod pass;

use std::time::Duration;

pub use pass::{Pass, Standing};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const SITE: &str = "https://hexsketch.com";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// In hexsketch.com's own words, which are written for people.
    #[error("{0}")]
    Said(String),
    /// The account is closed or deleted, or was signed out from another
    /// computer: the sign-in here is worth nothing any more.
    #[error("{0}")]
    SignedOut(String),
    #[error("Could not reach hexsketch.com: check your connection and try again")]
    Unreachable,
    #[error("hexsketch.com gave an answer this version of HexSketch does not understand. Get the newest one from hexsketch.com/download")]
    NotUnderstood,
}

/// What is kept between runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Saved {
    pub token: String,
    pub pass: String,
}

/// What a correct code leads to.
#[derive(Debug)]
pub enum Verified {
    SignedIn(Saved),
    /// Nobody has an account with that address yet; the ticket makes one.
    New(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Details {
    pub name: String,
    pub institution: String,
    pub role: String,
    pub news: bool,
}

/// hexsketch.com, or a stand-in on this very machine to try the application
/// with. A stand-in can sign nobody in to an application as it is shipped: the
/// passes it writes are not signed with the key that is in it.
fn address(instead: Option<String>) -> String {
    instead
        .filter(|a| {
            a.strip_prefix("http://127.0.0.1:")
                .is_some_and(|port| port.parse::<u16>().is_ok())
        })
        .unwrap_or_else(|| SITE.to_owned())
}

pub struct Client {
    http: reqwest::Client,
    site: String,
    key: String,
}

impl Client {
    /// `key` is the public half of the key passes are signed with, in base64.
    pub fn new(key: &str) -> Self {
        Self::at(&address(std::env::var("HEXSKETCH_ACCOUNTS").ok()), key)
    }

    pub fn at(site: &str, key: &str) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(concat!("HexSketch/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build()
            .expect("an HTTP client");
        Self {
            http,
            site: site.to_owned(),
            key: key.trim().to_owned(),
        }
    }

    /// The pass in `saved`, if hexsketch.com wrote it.
    pub fn read(&self, saved: &Saved) -> Option<Pass> {
        Pass::read(&saved.pass, &self.key)
    }

    async fn ask(&self, what: &str, body: Value, token: Option<&str>) -> Result<Value, Error> {
        let mut request = self.http.post(format!("{}/api/account/{what}", self.site)).json(&body);
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        let reply = request.send().await.map_err(|_| Error::Unreachable)?;
        let good = reply.status().is_success();
        // A hotel's sign-in page or a proxy's own error is not an answer from
        // hexsketch.com, whatever status it comes with, and must sign nobody out.
        let said: Value = reply.json().await.map_err(|_| Error::Unreachable)?;
        if good {
            return Ok(said);
        }
        let words = said["error"].as_str().ok_or(Error::Unreachable)?.to_owned();
        Err(if said["signedOut"] == true {
            Error::SignedOut(words)
        } else {
            Error::Said(words)
        })
    }

    /// A sign-in out of what hexsketch.com said, once its pass has been checked.
    fn sign_in(&self, said: &Value, token: &str) -> Result<Saved, Error> {
        let pass = said["pass"].as_str().ok_or(Error::NotUnderstood)?;
        Pass::read(pass, &self.key).ok_or(Error::NotUnderstood)?;
        Ok(Saved {
            token: token.to_owned(),
            pass: pass.to_owned(),
        })
    }

    /// Have a code sent to an address.
    pub async fn code(&self, email: &str) -> Result<(), Error> {
        self.ask("code", json!({ "email": email }), None).await.map(drop)
    }

    pub async fn verify(&self, email: &str, code: &str) -> Result<Verified, Error> {
        let body = json!({ "email": email, "code": code, "device": std::env::consts::OS });
        let said = self.ask("verify", body, None).await?;
        if let Some(ticket) = said["ticket"].as_str() {
            return Ok(Verified::New(ticket.to_owned()));
        }
        let token = said["token"].as_str().ok_or(Error::NotUnderstood)?;
        Ok(Verified::SignedIn(self.sign_in(&said, token)?))
    }

    pub async fn create(&self, ticket: &str, details: &Details) -> Result<Saved, Error> {
        let mut body = serde_json::to_value(details).map_err(|_| Error::NotUnderstood)?;
        body["ticket"] = ticket.into();
        body["device"] = std::env::consts::OS.into();
        let said = self.ask("create", body, None).await?;
        let token = said["token"].as_str().ok_or(Error::NotUnderstood)?;
        self.sign_in(&said, token)
    }

    /// Where a browser hands its own sign-in on to this application, once it
    /// is told the port that is listening and what to send with the code.
    /// After a `#`, so that none of it reaches a server or its records.
    pub fn connect_url(&self, port: u16, challenge: &str, state: &str) -> String {
        format!("{}/connect#port={port}&challenge={challenge}&state={state}", self.site)
    }

    /// What the browser came back with, for a sign-in of this application's own.
    pub async fn exchange(&self, code: &str, verifier: &str) -> Result<Saved, Error> {
        let body = json!({ "code": code, "verifier": verifier, "device": std::env::consts::OS });
        let said = self.ask("exchange", body, None).await?;
        let token = said["token"].as_str().ok_or(Error::NotUnderstood)?;
        self.sign_in(&said, token)
    }

    /// A new pass for the same sign-in, which puts off the day it runs out.
    pub async fn renew(&self, saved: &Saved) -> Result<Saved, Error> {
        let said = self.ask("pass", json!({}), Some(&saved.token)).await?;
        self.sign_in(&said, &saved.token)
    }

    pub async fn sign_out(&self, saved: &Saved) -> Result<(), Error> {
        self.ask("signout", json!({}), Some(&saved.token)).await.map(drop)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pass::tests::{pair, write};
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// A server that gives one answer, and what it was asked.
    fn answering(status: u16, body: String) -> (String, std::thread::JoinHandle<String>) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}", server.local_addr().unwrap());
        let asked = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut got = Vec::new();
            let mut piece = [0; 4096];
            // The headers, and then as much as they promise.
            loop {
                let n = stream.read(&mut piece).unwrap();
                got.extend_from_slice(&piece[..n]);
                let text = String::from_utf8_lossy(&got).to_lowercase();
                if let Some((head, rest)) = text.split_once("\r\n\r\n") {
                    let length = head
                        .split("content-length: ")
                        .nth(1)
                        .and_then(|l| l.lines().next()?.parse::<usize>().ok())
                        .unwrap_or(0);
                    if n == 0 || rest.len() >= length {
                        break;
                    }
                }
            }
            write!(stream, "HTTP/1.1 {status} x\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).unwrap();
            String::from_utf8_lossy(&got).into_owned()
        });
        (at, asked)
    }

    fn saved() -> Saved {
        Saved {
            token: "the-token".into(),
            pass: "old".into(),
        }
    }

    #[test]
    fn a_stand_in_is_only_ever_on_this_machine() {
        assert_eq!(address(None), SITE);
        assert_eq!(address(Some("http://127.0.0.1:8124".into())), "http://127.0.0.1:8124");
        for no in [
            "https://example.com",
            "http://127.0.0.1:80@example.com",
            "http://127.0.0.1.example.com",
            "http://127.0.0.1:x",
            "",
        ] {
            assert_eq!(address(Some(no.into())), SITE, "{no}");
        }
    }

    #[tokio::test]
    async fn a_pass_is_renewed_with_the_token() {
        let (pair, open) = pair(1);
        let pass = write(&pair, 1, 2);
        let (at, asked) = answering(200, json!({ "pass": pass }).to_string());
        let new = Client::at(&at, &open).renew(&saved()).await.unwrap();
        assert_eq!((new.token.as_str(), new.pass), ("the-token", pass));
        assert!(asked
            .join()
            .unwrap()
            .to_lowercase()
            .contains("authorization: bearer the-token"));
    }

    #[tokio::test]
    async fn a_stand_in_gets_nobody_in() {
        let (stranger, _) = pair(2);
        let (at, _) = answering(
            200,
            json!({ "token": "t", "pass": write(&stranger, 1, u64::MAX) }).to_string(),
        );
        let got = Client::at(&at, &pair(1).1).verify("a@example.org", "123456").await;
        assert!(matches!(got, Err(Error::NotUnderstood)), "{got:?}");
    }

    #[tokio::test]
    async fn only_hexsketch_com_itself_signs_anybody_out() {
        let open = pair(1).1;
        let (at, _) = answering(401, json!({ "error": "Sign in first", "signedOut": true }).to_string());
        assert!(matches!(
            Client::at(&at, &open).renew(&saved()).await,
            Err(Error::SignedOut(_))
        ));
        // A proxy, a hotel's front page, a fault at our end, and nobody there at all.
        for (status, body) in [
            (401, "<html>Sign in to the Wi-Fi</html>"),
            (200, "<html>Welcome</html>"),
            (403, "{}"),
            (500, r#"{"error":"Something went wrong"}"#),
        ] {
            let (at, _) = answering(status, body.into());
            let got = Client::at(&at, &open).renew(&saved()).await;
            assert!(!matches!(got, Err(Error::SignedOut(_)) | Ok(_)), "{status} {got:?}");
        }
        assert!(matches!(
            Client::at("http://127.0.0.1:1", &open).renew(&saved()).await,
            Err(Error::Unreachable)
        ));
    }
}
