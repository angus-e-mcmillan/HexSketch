/**
 * A thrown thing, said in a way a person can read.
 *
 * Not everything thrown is an Error. A rejected Tauri command carries
 * whatever the Rust side sent, an API that fails carries its own body, and
 * code anywhere can throw a string. So `err.message` is sometimes missing and
 * sometimes an object in its own right -- and an object put into the page
 * reads "[object Object]", which tells nobody anything and was exactly what
 * the chat showed when a request to OpenRouter failed.
 *
 * Whatever arrives, something readable comes out: the message where there is
 * one, the message an API wrapped inside `error`, and failing both, the thing
 * itself as JSON rather than as the word "object".
 */
export function reasonOf(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error && typeof err.message === 'string' && err.message) return err.message;
  if (err && typeof err === 'object') {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
    // { error: "..." } and { error: { message: "..." } }, as OpenRouter and
    // most JSON APIs report a failure.
    const inner = (err as { error?: unknown }).error;
    if (typeof inner === 'string' && inner) return inner;
    if (inner && typeof inner === 'object') {
      const wrapped = (inner as { message?: unknown }).message;
      if (typeof wrapped === 'string' && wrapped) return wrapped;
    }
    // Nothing named itself, so show the whole of it rather than its type.
    try {
      const json = JSON.stringify(err);
      if (json && json !== '{}') return json;
    } catch { /* circular, or something that will not serialise */ }
  }
  // Even String() can throw: an object made with no prototype has no toString
  // to call. Reporting a failure must not itself become one.
  try {
    const said = String(err);
    if (said && said !== '[object Object]') return said;
  } catch { /* nothing to say */ }
  return 'something went wrong, and said nothing about what';
}
