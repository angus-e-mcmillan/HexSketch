import { el } from './account-form.ts';
import { INSTALLER } from './system.ts';

/** Start the download, staying on the page that says what to do with it. */
export function download(system: 'mac' | 'windows'): void {
  const a = el('a', { href: INSTALLER[system] });
  document.body.append(a); a.click(); a.remove();
}

/** What to do with it. The words are on /download, in the page itself; here they are for /signup. */
export function steps(system: 'mac' | 'windows'): HTMLElement {
  const list = el('ol', { class: 'steps' }), step = (title: string, ...says: (Node | string)[]) => list.append(el('li', {}, el('strong', {}, title), el('span', {}, ...says)));
  if (system === 'mac') {
    step('Open the download', 'Double-click HexSketch in the window. It puts itself in Applications.');
    step('Allow it, once', 'If your Mac could not check it, click Done, then ', el('a', { href: PRIVACY }, 'open Privacy & Security'), ', scroll down and click Open Anyway.');
  } else {
    step('Open the download', 'It installs and opens by itself.');
    step('Allow it, once', 'If Windows protected your PC, click More info, then Run anyway.');
  }
  step('Sign in', 'Click “Sign in with your browser”. You are signed in here already, so there is no second code.');
  return list;
}
/** The very page of System Settings the button is on. */
const PRIVACY = 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security';
