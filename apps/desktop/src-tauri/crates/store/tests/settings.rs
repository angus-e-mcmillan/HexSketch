//! Settings, recent files and the window's place, kept between runs.

use hexsketch_store::{KeyStore, Memory, Settings, SettingsFile};

fn temp() -> tempfile::TempDir {
    tempfile::tempdir().expect("a temporary folder")
}

#[test]
fn a_first_run_has_no_file_and_gets_the_defaults() {
    let dir = temp();
    let file = SettingsFile::at(dir.path().join("settings.json"));
    let settings = file.load().expect("no file is not an error");
    assert_eq!(settings, Settings::default());
    // Wide enough for the palette, a sheet and the chat beside it.
    assert_eq!(settings.window.width, 1280.0);
    assert!(settings.recent.is_empty());
}

#[test]
fn what_is_saved_is_what_comes_back() {
    let dir = temp();
    let file = SettingsFile::at(dir.path().join("hexsketch").join("settings.json"));
    let mut settings = Settings::default();
    settings.window.width = 1000.0;
    settings.window.x = Some(40.0);
    settings.window.maximised = true;
    settings.model = Some("anthropic/claude-sonnet-5-5".into());
    settings.guide_seen = true;
    // The folder does not exist yet: saving makes it.
    file.save(&settings).expect("saves");
    assert_eq!(file.load().unwrap(), settings);
}

#[test]
fn a_settings_file_that_cannot_be_read_does_not_stop_the_application_opening() {
    let dir = temp();
    let path = dir.path().join("settings.json");
    std::fs::write(&path, "{ this is not json").unwrap();
    let file = SettingsFile::at(&path);
    // It is reported, so the application may say so...
    assert!(file.load().is_err());
    // ...but there is always something to open with.
    assert_eq!(file.load_or_default(), Settings::default());
}

#[test]
fn saving_leaves_no_half_written_file_behind() {
    let dir = temp();
    let file = SettingsFile::at(dir.path().join("settings.json"));
    file.save(&Settings::default()).unwrap();
    file.save(&Settings::default()).unwrap();
    // Written to one side and renamed over, so the temporary file is not left about.
    let left: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left, ["settings.json"]);
}

#[test]
fn the_recent_list_puts_the_latest_first_and_does_not_repeat_itself() {
    let mut settings = Settings::default();
    settings.remember("/a/first.mol");
    settings.remember("/a/second.cdxml");
    settings.remember("/a/first.mol");
    assert_eq!(
        settings.recent.len(),
        2,
        "opening a file again moves it, it does not add it twice"
    );
    assert_eq!(settings.recent[0].name, "first.mol");
    assert_eq!(settings.recent[1].name, "second.cdxml");
}

#[test]
fn the_recent_list_is_kept_to_ten() {
    let mut settings = Settings::default();
    for i in 0..15 {
        settings.remember(format!("/a/{i}.mol"));
    }
    assert_eq!(settings.recent.len(), 10);
    assert_eq!(settings.recent[0].name, "14.mol");
    assert_eq!(settings.recent[9].name, "5.mol");
}

#[test]
fn a_file_that_has_been_moved_or_deleted_leaves_the_menu() {
    let dir = temp();
    let there = dir.path().join("there.mol");
    std::fs::write(&there, "").unwrap();
    let mut settings = Settings::default();
    settings.remember(dir.path().join("gone.mol"));
    settings.remember(&there);
    settings.forget_missing();
    assert_eq!(settings.recent.len(), 1);
    assert_eq!(settings.recent[0].name, "there.mol");
}

#[test]
fn the_key_is_kept_and_forgotten_on_demand() {
    let store = Memory::default();
    assert_eq!(store.get().unwrap(), None, "nothing until the user signs in");
    store.set(Some("sk-or-v1-abc")).unwrap();
    assert_eq!(store.get().unwrap().as_deref(), Some("sk-or-v1-abc"));
    // Signing out forgets it.
    store.set(None).unwrap();
    assert_eq!(store.get().unwrap(), None);
}

#[test]
fn a_pasted_key_is_trimmed_and_an_empty_one_is_no_key_at_all() {
    let store = Memory::default();
    // Copied from a web page, a key often brings whitespace with it.
    store.set(Some("  sk-or-v1-abc\n")).unwrap();
    assert_eq!(store.get().unwrap().as_deref(), Some("sk-or-v1-abc"));
    store.set(Some("   ")).unwrap();
    assert_eq!(store.get().unwrap(), None, "whitespace is not a key");
}
