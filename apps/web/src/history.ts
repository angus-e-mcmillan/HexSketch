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
export function fitHistory(messages: { role: string; content?: unknown; tool_calls?: { function?: { arguments: string } }[] }[], limit = HISTORY_CHARS): boolean {
  const size = () => messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0) + (m.tool_calls ?? []).reduce((k, c) => k + (c.function?.arguments.length ?? 0), 0) + 200, 0);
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

/**
 * A reply made fit to send back, in place. The whole conversation goes with
 * every message, so one tool call the API will not take back -- arguments cut
 * off before their JSON ended, or no id to answer to -- would have every later
 * message refused.
 */
export function fitToSend<T extends { tool_calls?: { id: string; function: { arguments: string } }[] }>(reply: T): T {
  const ids = new Set<string>();
  for (const [i, call] of (reply.tool_calls ?? []).entries()) {
    if (!call.id || ids.has(call.id)) call.id = `call_${Date.now().toString(36)}_${i}`;
    ids.add(call.id);
    let args: unknown;
    try { args = JSON.parse(call.function.arguments); } catch { /* cut off */ }
    if (!args || typeof args !== 'object' || Array.isArray(args)) call.function.arguments = '{}';
  }
  return reply;
}
