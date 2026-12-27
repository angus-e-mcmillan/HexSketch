/** Where people read their mail, for the addresses that say. */
const MAIL: [RegExp, string, string][] = [
  // Gmail can be asked for the very email, wherever it has filed it.
  [/^(gmail|googlemail)\.com$/, 'Gmail', 'https://mail.google.com/mail/#search/in%3Aanywhere+from%3Aaccounts%40hexsketch.com'],
  [/^(outlook|hotmail|live|msn)\./, 'Outlook', 'https://outlook.live.com/mail/'],
  [/^(yahoo|ymail)\./, 'Yahoo Mail', 'https://mail.yahoo.com/'],
  [/^(icloud|me|mac)\.com$/, 'iCloud Mail', 'https://www.icloud.com/mail'],
  [/^(proton\.me|protonmail\.com|pm\.me)$/, 'Proton Mail', 'https://mail.proton.me/'],
];
export const mailOf = (email: string) => { const at = email.toLowerCase().split('@')[1] ?? ''; return MAIL.find(([is]) => is.test(at)); };

/** A name to start from: the computer's, if it is a person's and not "admin", or the one in marie.curie@. Empty if neither says. */
export function guessName(email: string, here: string | null = null): string {
  const people = (parts: string[]) => parts.length > 1 && parts.length < 5 && parts.every((p) => /^\p{L}[\p{L}'’.-]*$/u.test(p)) && !parts.some((p) => /^(admin(istrator)?|user|owner|lab|office|info|account|test|the|pc|mail)$/i.test(p));
  const own = (here ?? '').trim().split(/\s+/);
  if (people(own)) return own.join(' ');
  const parts = (email.split('@')[0] ?? '').replace(/\+.*/, '').split(/[._]/);
  return people(parts) && parts.every((p) => p.length > 1) ? parts.map((p) => p.replace(/(^|-)\p{L}/gu, (c) => c.toUpperCase())).join(' ') : '';
}
