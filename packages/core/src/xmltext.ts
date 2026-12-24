/**
 * Text, made fit for an XML file.
 *
 * XML 1.0 cannot carry most control characters: of everything below a space
 * it allows only tab, newline and carriage return. A caption or a label with
 * one of the other twenty-eight in it produced a file that no XML parser
 * would read -- which for an exported SVG means a picture that will not open,
 * and for a saved CDXML something worse, because HexSketch's own reader is
 * lenient enough to take it back. The drawing opened here and nowhere else,
 * and the chemist found out when a colleague could not read it.
 *
 * A lone half of a surrogate pair is the same kind of trouble: no character,
 * no valid UTF-8, no XML.
 *
 * None of these can be seen on screen, so taking them out loses nothing the
 * person put there. They arrive by being pasted, or read out of a file that
 * was damaged.
 */
export function xmlText(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    // A high surrogate with no low one after it, and a low with no high before.
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, '')
    .replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
}
