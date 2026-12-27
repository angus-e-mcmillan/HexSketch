//! The pass: who is signed in and until when, signed by hexsketch.com.
//!
//! The application holds only the public half of the key, so it can tell a
//! pass hexsketch.com wrote from one it did not, and can write none itself.
//! That is what lets it open without a connection, and why pointing it at
//! another server, or editing what it saved, gets nobody in.
//!
//! `base64url(JSON).base64url(signature)`; `apps/web/accounts.ts` writes it.

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::Deserialize;

/// How far this computer's clock may be behind hexsketch.com's. Further, and
/// it has been put back: to make a pass last, or by a flat battery.
const CLOCK: u64 = 24 * 60 * 60;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Pass {
    v: u32,
    pub id: String,
    pub email: String,
    /// When it was written, and when it runs out: Unix seconds.
    pub from: u64,
    pub until: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Standing {
    Good,
    /// Too long without a connection.
    RunOut,
    /// Written in what this computer calls the future.
    ClockWrong,
}

impl Pass {
    /// Read a pass, if hexsketch.com wrote it. Says nothing of whether it has run out.
    pub fn read(text: &str, key: &str) -> Option<Self> {
        let key = STANDARD.decode(key.trim()).ok()?;
        let (body, signature) = text.split_once('.')?;
        let signature = URL_SAFE_NO_PAD.decode(signature).ok()?;
        UnparsedPublicKey::new(&ED25519, key)
            .verify(format!("hexsketch-pass.{body}").as_bytes(), &signature)
            .ok()?;
        let pass: Self = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(body).ok()?).ok()?;
        (pass.v == 1).then_some(pass)
    }

    pub fn standing(&self, now: u64) -> Standing {
        if now + CLOCK < self.from {
            Standing::ClockWrong
        } else if now >= self.until {
            Standing::RunOut
        } else {
            Standing::Good
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::{Pass, Standing};
    use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
    use base64::Engine;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    pub fn pair(seed: u8) -> (Ed25519KeyPair, String) {
        let pair = Ed25519KeyPair::from_seed_unchecked(&[seed; 32]).expect("a key pair");
        let open = STANDARD.encode(pair.public_key().as_ref());
        (pair, open)
    }

    pub fn write(pair: &Ed25519KeyPair, from: u64, until: u64) -> String {
        let body = URL_SAFE_NO_PAD.encode(format!(
            r#"{{"v":1,"id":"a","email":"marie@example.org","from":{from},"until":{until}}}"#
        ));
        let signature = pair.sign(format!("hexsketch-pass.{body}").as_bytes());
        format!("{body}.{}", URL_SAFE_NO_PAD.encode(signature.as_ref()))
    }

    #[test]
    fn a_pass_is_good_until_it_runs_out() {
        let (pair, open) = pair(1);
        let pass = Pass::read(&write(&pair, 1_000_000, 2_000_000), &open).expect("a pass");
        assert_eq!(pass.email, "marie@example.org");
        assert_eq!(pass.standing(1_999_999), Standing::Good);
        assert_eq!(pass.standing(2_000_000), Standing::RunOut);
        // A clock a little behind is nothing; one put back a month is.
        assert_eq!(pass.standing(1_000_000 - 3600), Standing::Good);
        assert_eq!(pass.standing(1_000_000 - 90_000), Standing::ClockWrong);
    }

    #[test]
    fn nobody_else_can_write_one_or_change_one() {
        let (pair_, open) = pair(1);
        let (stranger, _) = pair(2);
        assert_eq!(Pass::read(&write(&stranger, 1, u64::MAX), &open), None);
        let good = write(&pair_, 1, 2);
        let (_, signature) = good.split_once('.').unwrap();
        let longer = write(&stranger, 1, u64::MAX);
        let (body, _) = longer.split_once('.').unwrap();
        for bad in [
            format!("{body}.{signature}"),
            body.to_owned(),
            format!("{body}."),
            String::new(),
            ".".into(),
            "é.é".into(),
        ] {
            assert_eq!(Pass::read(&bad, &open), None, "{bad}");
        }
    }

    /// Written by `apps/web/accounts.ts` in Node: the two must agree for good.
    #[test]
    fn a_pass_from_the_website_is_read() {
        let [open, pass] = include_str!("../tests/pass-from-the-website.txt")
            .lines()
            .collect::<Vec<_>>()[..]
        else {
            panic!("a key and a pass")
        };
        let pass = Pass::read(pass, open).expect("the website's own pass");
        assert_eq!(pass.email, "marie@example.org");
        assert_eq!(pass.until - pass.from, 30 * 24 * 60 * 60);
    }
}
