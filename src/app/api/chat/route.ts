import { HumanMessage } from "@langchain/core/messages";
import type { AgentEvent } from "@/lib/agent";
import { getDb } from "@/lib/db";
import { explain, fail, sameOrigin } from "@/lib/http";
import { runtime } from "@/lib/runtime";
import { isThreadId, touchThread } from "@/lib/threads";

export const dynamic = "force-dynamic";

const MAX_MESSAGE = 2000;
const busy = new Set<string>();

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail(403, "Cross-site request refused");
  const body = (await req.json().catch(() => null)) as { threadId?: unknown; message?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const threadId = body?.threadId;
  if (!isThreadId(threadId)) return fail(400, "Invalid conversation id");
  if (!message || message.length > MAX_MESSAGE) return fail(400, `A message must have 1 to ${MAX_MESSAGE} characters`);
  if (busy.has(threadId)) return fail(409, "This conversation is still answering");
  busy.add(threadId);

  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) => {
        if (!abort.signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        const { agent } = runtime();
        const configurable = { thread_id: threadId };
        touchThread(getDb(), threadId, message);
        const events = await agent.stream(
          { messages: [new HumanMessage(message)] },
          { configurable, streamMode: "custom", durability: "exit", recursionLimit: 30, signal: abort.signal },
        );
        for await (const event of events as AsyncIterable<AgentEvent>) send(event);
        const reply = (await agent.getState({ configurable })).values.messages.at(-1);
        const { sources, grounded, abstained } = reply.additional_kwargs;
        send({ type: "done", text: reply.text, sources, grounded, abstained });
      } catch (e) {
        if (!abort.signal.aborted) {
          console.error("Chat failed:", e);
          send({ type: "error", error: explain(e) });
        }
      } finally {
        busy.delete(threadId);
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      }
    },
    cancel: () => abort.abort(),
  });

  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform" },
  });
}
