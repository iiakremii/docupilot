import { deleteDocument, getDb } from "@/lib/db";
import { fail, sameOrigin } from "@/lib/http";

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return fail(403, "Cross-site request refused");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return fail(400, "Invalid document id");
  return deleteDocument(getDb(), id) ? Response.json({ ok: true }) : fail(404, "Document not found");
}
