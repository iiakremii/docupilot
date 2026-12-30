import path from "node:path";
import { config } from "@/lib/config";
import { getDb, listDocuments } from "@/lib/db";
import { explain, fail, sameOrigin } from "@/lib/http";
import { ingest } from "@/lib/ingest";
import { SUPPORTED } from "@/lib/parse";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(listDocuments(getDb()));
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail(403, "Cross-site request refused");
  if (Number(req.headers.get("content-length") ?? 0) > config.maxUploadBytes + 10_000) return fail(413, "File is larger than 20 MB");
  let file: FormDataEntryValue | null;
  try {
    file = (await req.formData()).get("file");
  } catch {
    return fail(400, "Expected a file upload");
  }
  if (!(file instanceof File)) return fail(400, "No file received");
  if (file.size > config.maxUploadBytes) return fail(413, "File is larger than 20 MB");
  const name = path.basename(file.name.replaceAll("\\", "/")).replace(/\p{Cc}/gu, "").slice(0, 150);
  if (!SUPPORTED.includes(path.extname(name).toLowerCase())) return fail(415, `Supported files: ${SUPPORTED.join(", ")}`);
  try {
    return Response.json(await ingest(getDb(), name, new Uint8Array(await file.arrayBuffer())));
  } catch (e) {
    console.error("Ingestion failed:", e);
    return fail(422, explain(e));
  }
}
