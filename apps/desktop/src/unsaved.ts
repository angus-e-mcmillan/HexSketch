/**
 * Not losing a drawing.
 *
 * On the website, closing the tab with an unsaved structure loses it, and
 * there is not much to be done about that. An application can do better, and
 * must: a chemist who has spent twenty minutes on a mechanism and reaches for
 * ⌘W should not lose it to a reflex.
 *
 * So the window asks before it closes, and before anything else throws the
 * drawing away. The question has three answers, as it does in every editor --
 * save it, throw it away, or go back -- which is one more than a system
 * dialog offers, so it is asked here, in the window, where it can also look
 * like the rest of HexSketch.
 */

export type Answer = 'save' | 'discard' | 'cancel';

/**
 * Ask what to do with work that has not been saved. Going back is the answer
 * for anyone who presses Escape or clicks away, because that is the one that
 * cannot lose anything.
 */
export function askAboutUnsaved(name: string | null): Promise<Answer> {
  const what = name ? `“${name}”` : 'this drawing';
  const dialog = document.createElement('dialog');
  dialog.className = 'unsaved';
  dialog.innerHTML = `
    <form method="dialog">
      <p class="question"><strong>Save your changes to ${what}?</strong></p>
      <p class="note">If you don’t save, your changes will be lost.</p>
      <menu>
        <button value="discard" class="discard" type="submit">Don’t Save</button>
        <span class="spacer"></span>
        <button value="cancel" type="submit">Cancel</button>
        <button value="save" class="primary" type="submit" autofocus>Save</button>
      </menu>
    </form>`;
  document.body.append(dialog);
  return new Promise<Answer>((resolve) => {
    dialog.addEventListener('close', () => {
      // An empty value is Escape, or the window being dismissed some other
      // way: the answer that keeps the drawing.
      const answer = dialog.returnValue;
      dialog.remove();
      resolve(answer === 'save' || answer === 'discard' ? answer : 'cancel');
    }, { once: true });
    dialog.showModal();
  });
}

/**
 * Whether the drawing has changed since it was last opened or saved.
 *
 * Counted by the editor's undo steps, which only ever go up, so undoing back
 * to where the file was saved still counts as a change. That is the safe way
 * round: it asks once too often rather than once too seldom.
 */
export class Unsaved {
  #savedAt: number;
  readonly #depth: () => number;

  constructor(depth: () => number) {
    this.#depth = depth;
    this.#savedAt = depth();
  }

  get changed(): boolean {
    return this.#depth() !== this.#savedAt;
  }

  /** The drawing is now what is on disk: opened, saved, or started afresh. */
  saved(): void {
    this.#savedAt = this.#depth();
  }
}
