/** Other websites must not be able to drive this unauthenticated local app from the user's browser. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site"; // curl and scripts send neither
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

export const fail = (status: number, error: string) => Response.json({ error }, { status });

/** A message fit for the user: what failed, without stack or internals. */
export function explain(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  if (/fetch failed|ECONNREFUSED|Cannot reach Ollama/i.test(message)) return "Cannot reach the model server. Check that Ollama is running.";
  if (/model .*not found/i.test(message)) return `${message}. Pull it with: ollama pull <model>`;
  return message.slice(0, 300);
}
