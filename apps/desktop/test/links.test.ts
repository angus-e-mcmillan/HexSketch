//! Every address the window can hand to the operating system must be one the
//! capability allows.
//!
//! The opener permission grants the command with no scope of its own, so
//! without an `allow` list every link is refused -- which is how Help ▸ Star
//! on GitHub came to say "Not allowed to open url" rather than opening it.
//! Nothing in the build catches that: the capability is valid either way, and
//! the failure only shows when somebody clicks.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (...parts: string[]) => readFileSync(join(here, '..', ...parts), 'utf8');

/** The globs the capability allows the window to open. */
function allowed(): string[] {
  const capability = JSON.parse(read('src-tauri', 'capabilities', 'default.json'));
  const opener = capability.permissions.find(
    (p: unknown) => typeof p === 'object' && p !== null && (p as { identifier?: string }).identifier === 'opener:allow-open-url',
  );
  assert.ok(opener, 'the capability must grant opener:allow-open-url');
  return (opener.allow ?? []).map((a: { url: string }) => a.url);
}

/** A glob as the opener reads it, where `*` stands for anything at all. */
const matches = (glob: string, url: string) =>
  new RegExp(`^${glob.split('*').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(url);

/** Every address the editor asks its host to open. */
function linked(): string[] {
  const app = read('..', 'web', 'src', 'app.ts');
  return [...app.matchAll(/openLink\(\s*'([^']+)'/g)].map((m) => m[1]!);
}

test('the opener is held to a list rather than left open', () => {
  const globs = allowed();
  assert.ok(globs.length > 0, 'an empty allow list refuses every link');
  // A window that may open any address at all is a way out of it: a file://
  // or a custom scheme reaches the rest of the machine.
  assert.ok(!globs.includes('*'), 'anything at all is too much');
  for (const glob of globs) {
    assert.ok(glob.startsWith('https://'), `${glob} is not https`);
  }
});

test('every link the editor offers is one the window may open', () => {
  const globs = allowed();
  const urls = linked();
  assert.ok(urls.length > 0, 'the links were not found: has openLink been renamed?');
  for (const url of urls) {
    assert.ok(
      globs.some((g) => matches(g, url)),
      `${url} would be refused: the capability allows only ${globs.join(', ')}`,
    );
  }
});

test('the scope keeps out what is not an https address', () => {
  const globs = allowed();
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'http://plain.example.com', 'mailto:a@b.c']) {
    assert.ok(!globs.some((g) => matches(g, url)), `${url} must not be openable`);
  }
});
