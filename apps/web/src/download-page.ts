/** Put the reader's own system first. The page is whole without this. */
const system = /Windows/.test(navigator.userAgent) ? 'windows' : /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2 ? 'mac' : '';
document.querySelector(`[data-for="${system}"]`)?.classList.add('yours');
