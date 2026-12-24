/**
 * How much of the conversation goes back to the model with each message,
 * counted in characters -- roughly a quarter of that in tokens, so well
 * inside the window of every model here.
 *
 * The whole conversation is sent every time, so without a limit it only ever
 * grows: a long session costs more with each message, and in the end goes
 * past what the model can take, after which nothing sent works at all. The
 * limit is deliberately generous -- an ordinary conversation never reaches
 * it, and forgetting what was said is worse than paying for it.
 */
export const HISTORY_CHARS = 200_000;
/**
 * Drop the oldest exchanges from a conversation until it fits, in place.
 * Returns whether any went.
 *
 * Exchanges go whole. A tool result whose request is no longer there is
 * refused outright by the model's API, so cutting a message at a time would
 * break the conversation rather than shorten it. The instructions at the
 * front stay, and so does the newest exchange however large it is -- there is
 * nothing useful to send without it.
 */
export function fitHistory(messages: { role: string; content?: unknown }[], limit = HISTORY_CHARS): boolean {
  const size = () => messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0) + 200, 0);
  let dropped = false;
  while (size() > limit) {
    // Where the exchange after the oldest one begins; everything before it is
    // that oldest exchange, request and results together.
    const next = messages.findIndex((m, i) => i > 1 && m.role === 'user');
    if (next < 0) break;
    messages.splice(1, next - 1);
    dropped = true;
  }
  return dropped;
}
