import { system } from './system.ts';

/** Put the reader's own system first and the other out of the way. The page is whole without this. */
const main = document.querySelector('main')!, yours = document.querySelector<HTMLElement>(`[data-for="${system}"]`);
if (yours) { main.classList.add('known'); yours.classList.add('yours'); }
for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>('a.button[href*="/releases/"]')))
  a.addEventListener('click', () => { a.closest('section')!.classList.add('started'); });
