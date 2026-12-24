/**
 * Which format a file on disk holds, by its name.
 *
 * This is what Save needs to know. Save writes over the file being edited, so
 * it has to write what that file claims to be: writing ChemDraw XML into
 * something called `.mol` leaves a file that neither HexSketch nor anything
 * else can read, because every reader -- this one included -- trusts the
 * extension before it looks inside.
 */

/** A format HexSketch can write a whole drawing back out as. */
export type Writable = 'cdxml' | 'mol';

/**
 * The format to save `path` as, or `null` when it is not one a drawing can be
 * written back into.
 *
 * `null` means Save has nowhere faithful to put the drawing and must ask,
 * which is what happens for a PNG: a structure can be read out of one, because
 * HexSketch puts the whole drawing in the file when it exports it, but a
 * picture is not the document, and silently turning a drawing into a picture
 * on ⌘S would lose everything the picture cannot carry.
 */
export function formatOf(path: string | null | undefined): Writable | null {
  if (!path) return null;
  const ext = path.split(/[\\/]/).pop()?.split('.').pop()?.toLowerCase();
  if (ext === undefined) return null;
  switch (ext) {
    case 'cdxml':
    case 'xml':
      return 'cdxml';
    case 'mol':
      return 'mol';
    // An SD file holds a list of structures and HexSketch shows the first of
    // them. Writing one drawing back would throw the rest away, so Save asks
    // where to put it rather than quietly shortening the file.
    case 'sdf':
      return null;
    default:
      return null;
  }
}

/**
 * What a molfile cannot carry out of this drawing, named as a person would
 * name it.
 *
 * A molfile is a structure and nothing more: no reaction arrows, no captions,
 * no drawn shapes. Saving one of those drawings as a molfile is not wrong --
 * sometimes the structure is all that is wanted -- but it must not happen
 * quietly, so Save asks first, and only when there is in fact something to
 * lose. A drawing that is only a structure saves straight to the molfile it
 * came from, with nothing to say about it.
 */
export function lostInMolfile(objects: readonly { kind: string }[]): string[] {
  const has = (kind: string) => objects.some((o) => o.kind === kind);
  const lost: string[] = [];
  if (has('arrow')) lost.push('arrows');
  if (has('text')) lost.push('captions');
  if (has('shape')) lost.push('shapes');
  return lost;
}

/** "arrows", "arrows and captions", "arrows, captions and shapes". */
export function listed(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
