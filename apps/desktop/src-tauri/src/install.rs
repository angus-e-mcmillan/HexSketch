//! Installing on a Mac by opening the application.
//!
//! A Mac's disk image asks people to drag the application onto Applications.
//! Many double-click it where it is instead, and then use it from the disk
//! image for weeks, looking for it again each time. So that works too: opened
//! from the image, HexSketch copies itself to Applications, starts again from
//! there and puts the image away.
//!
//! macOS may be running it from somewhere else altogether: an application that
//! was downloaded is shown to itself at a made-up address ("translocation").
//! `mount` says what is really there, and which disks are read-only, which a
//! disk image is and a disk somebody keeps their applications on is not.

use std::path::{Path, PathBuf};

const NAME: &str = "HexSketch.app";

/// What `mount` says of one disk: what is there, where, and how.
struct Mount<'a> {
    what: &'a str,
    at: &'a str,
    read_only: bool,
}

/// `/dev/disk4s1 on /Volumes/HexSketch (hfs, local, read-only, noowners)`
fn mounts(said: &str) -> impl Iterator<Item = Mount<'_>> {
    said.lines().filter_map(|line| {
        let (rest, how) = line.rsplit_once(" (")?;
        let (what, at) = rest.split_once(" on ")?;
        Some(Mount {
            what,
            at,
            read_only: how.trim_end_matches(')').split(", ").any(|h| h == "read-only"),
        })
    })
}

/// The disk image `bundle` is being run from, if it is.
fn image_of(bundle: &Path, said: &str) -> Option<PathBuf> {
    // Where it really is, if this is a made-up address.
    let real = mounts(said)
        .filter(|m| m.at.contains("/AppTranslocation/"))
        .find(|m| bundle.starts_with(m.at) || bundle.starts_with(m.at.trim_start_matches("/private")))
        .map_or_else(|| bundle.to_owned(), |m| PathBuf::from(m.what));
    let volume = mounts(said).find(|m| m.read_only && m.at.starts_with("/Volumes/") && real.starts_with(m.at))?;
    Some(PathBuf::from(volume.at))
}

/// Whether version `a` is newer than `b`: `0.10.0` is newer than `0.9.2`.
fn newer(a: &str, b: &str) -> bool {
    let parts = |v: &str| {
        v.trim()
            .split('.')
            .map(|n| n.parse::<u32>().unwrap_or(0))
            .collect::<Vec<_>>()
    };
    parts(a) > parts(b)
}

/// Install, if this was opened from its disk image. True if the application
/// is to stop here, because another copy of it is about to start.
#[cfg(target_os = "macos")]
pub fn from_disk_image() -> bool {
    use std::process::Command;
    let run = |program: &str, args: &[&std::ffi::OsStr]| {
        Command::new(program)
            .args(args)
            .current_dir("/")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    };
    let Some(bundle) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.ancestors().nth(3).map(Path::to_owned))
        .filter(|b| b.extension().is_some_and(|e| e == "app"))
    else {
        return false;
    };
    let Some(image) = run("/sbin/mount", &[]).and_then(|said| image_of(&bundle, &said)) else {
        return false;
    };

    let version = |app: &Path| {
        let plist = app.join("Contents/Info.plist");
        run(
            "/usr/bin/plutil",
            &[
                "-extract".as_ref(),
                "CFBundleShortVersionString".as_ref(),
                "raw".as_ref(),
                plist.as_os_str(),
            ],
        )
        .unwrap_or_default()
    };
    let shared = Path::new("/Applications").join(NAME);
    let own = std::env::var_os("HOME").map(|home| Path::new(&home).join("Applications"));
    let there = shared.exists();
    // Never over the top of one that is newer.
    let kept = there && newer(&version(&shared), &version(&bundle));
    let place = if kept {
        Some(shared)
    } else {
        // Replacing one that is open would pull it from under the drawing in it.
        if there && !closed() {
            return true;
        }
        let put = |place: PathBuf| copy(&bundle, &place).then_some(place);
        // Not everybody may write to the Applications everyone shares, and has
        // one of their own. Not if there is one there already: they would have two.
        put(shared).or_else(|| {
            let own = own.filter(|_| !there)?;
            std::fs::create_dir_all(&own).ok()?;
            put(own.join(NAME))
        })
    };
    let Some(place) = place else {
        if there {
            let _ = dialog("HexSketch could not be updated from here. Drag HexSketch onto Applications in the disk window, and choose Replace.", "OK").output();
            return true;
        }
        // It can still be used from where it is.
        return false;
    };
    // Starts it once this one has gone, so that there is only ever one, and puts the image away.
    Command::new("/bin/sh")
        .args([
            "-c",
            r#"while kill -0 "$1" 2>/dev/null; do sleep 0.1; done; /usr/bin/open "$2"; sleep 2; /usr/bin/hdiutil detach "$3" -quiet"#,
            "sh",
        ])
        .arg(std::process::id().to_string())
        .arg(&place)
        .arg(&image)
        .current_dir("/")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .is_ok()
}

/// Wait for the HexSketch that is open to be closed, saying so. False if
/// whoever is there would rather not.
#[cfg(target_os = "macos")]
fn closed() -> bool {
    let mine = std::process::id().to_string();
    let open = || {
        std::process::Command::new("/usr/bin/pgrep")
            .args(["-x", "hexsketch-desktop"])
            .output()
            .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).lines().any(|id| id.trim() != mine))
    };
    if !open() {
        return true;
    }
    let Ok(mut asking) = dialog(
        "HexSketch is open. Quit it, and the update goes ahead by itself.",
        "Cancel",
    )
    .spawn() else {
        return false;
    };
    loop {
        if !open() {
            let _ = asking.kill();
            let _ = asking.wait();
            return true;
        }
        if !matches!(asking.try_wait(), Ok(None)) {
            return false;
        }
        std::thread::sleep(std::time::Duration::from_millis(300));
    }
}

/// Copy the application to `place`, all of it or none: the one there before
/// stays until the new one is complete.
///
/// The copy leaves behind the mark a download carries. Whoever opened this
/// has been asked about it already, and would be asked again.
#[cfg(target_os = "macos")]
fn copy(bundle: &Path, place: &Path) -> bool {
    let beside = |what: &str| place.with_file_name(format!(".HexSketch-{what}-{}", std::process::id()));
    let (new, old) = (beside("new"), beside("old"));
    let good = std::process::Command::new("/usr/bin/ditto")
        .arg("--noqtn")
        .args([bundle, &new])
        .output()
        .is_ok_and(|o| o.status.success());
    let moved = good && (!place.exists() || std::fs::rename(place, &old).is_ok());
    let done = moved && std::fs::rename(&new, place).is_ok();
    if moved && !done {
        let _ = std::fs::rename(&old, place);
    }
    let _ = std::fs::remove_dir_all(&new);
    if done {
        let _ = std::fs::remove_dir_all(&old);
    }
    done
}

/// There is no window yet to say anything in.
#[cfg(target_os = "macos")]
fn dialog(what: &str, button: &str) -> std::process::Command {
    let mut ask = std::process::Command::new("/usr/bin/osascript");
    ask.args([
        "-e",
        &format!(r#"display dialog "{what}" with title "HexSketch" buttons {{"{button}"}} default button 1"#),
    ]);
    ask
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAID: &str = "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)
/dev/disk5s1 on /Volumes/Work Disk (apfs, local, nodev, nosuid, journaled, noowners)
/dev/disk4s1 on /Volumes/HexSketch 1 (hfs, local, nodev, nosuid, read-only, noowners, quarantine, mounted by marie)
/Volumes/HexSketch 1/HexSketch.app on /private/var/folders/ab/T/AppTranslocation/0A1B-2C (nullfs, local, nodev, nosuid, read-only, noowners, quarantine, nobrowse, mounted by marie)
/Users/marie/Downloads/Other.app on /private/var/folders/ab/T/AppTranslocation/FFFF (nullfs, local, read-only)
";

    #[test]
    fn it_knows_a_disk_image_from_a_disk() {
        let image = Some(PathBuf::from("/Volumes/HexSketch 1"));
        for (bundle, from) in [
            ("/Volumes/HexSketch 1/HexSketch.app", image.clone()),
            // As macOS shows a downloaded application to itself, by either name for the folder.
            (
                "/private/var/folders/ab/T/AppTranslocation/0A1B-2C/d/HexSketch.app",
                image.clone(),
            ),
            ("/var/folders/ab/T/AppTranslocation/0A1B-2C/d/HexSketch.app", image),
            // Somebody's own disk, their Downloads, and where it belongs. `/` is read-only too, and is not an image.
            ("/Volumes/Work Disk/HexSketch.app", None),
            ("/private/var/folders/ab/T/AppTranslocation/FFFF/d/Other.app", None),
            ("/Applications/HexSketch.app", None),
        ] {
            assert_eq!(image_of(Path::new(bundle), SAID), from, "{bundle}");
        }
        assert_eq!(
            image_of(Path::new("/Volumes/HexSketch 1/HexSketch.app"), "nonsense (\n on ("),
            None
        );
    }

    #[test]
    fn an_old_installer_does_not_undo_a_new_one() {
        assert!(newer("0.10.0\n", "0.9.2"));
        assert!(!newer("0.1.8", "0.1.8"));
        assert!(!newer("", "0.1.8"));
    }

    #[test]
    fn it_is_the_name_it_is_installed_under() {
        assert!(include_str!("../tauri.conf.json")
            .contains(&format!("\"productName\": \"{}\"", NAME.trim_end_matches(".app"))));
    }
}
