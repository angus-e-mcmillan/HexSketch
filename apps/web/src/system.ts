/** The computer this page is open on, as far as there is a HexSketch for it. */
export const system: 'mac' | 'windows' | '' = /Windows/.test(navigator.userAgent) ? 'windows' : /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2 ? 'mac' : '';
/** Always the newest installers: .github/workflows/desktop.yml puts them there under these names. */
const at = 'https://github.com/angus-e-mcmillan/HexSketch/releases/download/desktop/';
export const INSTALLER = { mac: `${at}HexSketch-Mac.dmg`, windows: `${at}HexSketch-Windows.exe` };
