import type { BaseMessage } from "@langchain/core/messages";
import { getDb } from "@/lib/db";
import { fail, sameOrigin } from "@/lib/http";
import { runtime } from "@/lib/runtime";
import { isThreadId, removeThread } from "@/lib/threads";

type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  if (!isThreadId(id)) return fail(400, "Invalid conversation id");
  const { values } = await runtime().agent.getState({ configurable: { thread_id: id } });
  const messages = ((values.messages ?? []) as BaseMessage[]).map((m) => ({
    role: m.getType() === "human" ? "user" : "assistant",
    text: m.text,
    sources: m.additional_kwargs.sources ?? [],
    grounded: m.additional_kwargs.grounded ?? true,
    abstained: m.additional_kwargs.abstained ?? false,
  }));
  return Response.json(messages);
}

export async function DELETE(req: Request, { params }: Context) {
  if (!sameOrigin(req)) return fail(403, "Cross-site request refused");
  const { id } = await params;
  if (!isThreadId(id)) return fail(400, "Invalid conversation id");
  await runtime().checkpointer.deleteThread(id);
  removeThread(getDb(), id);
  return Response.json({ ok: true });
}
