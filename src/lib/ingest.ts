import { createHash } from "node:crypto";
import { chunkBlocks } from "./chunk";
import { config } from "./config";
import { checkEmbedModel, type DB, findBySha, saveDocument } from "./db";
import { embed } from "./embed";
import { parseDocument } from "./parse";
import { passageText } from "./retrieve";

export interface IngestResult {
  id: number;
  chunks: number;
  skipped: boolean;
}

/** Parse, chunk, embed and index one file. Re-ingesting identical content is a no-op. */
export async function ingest(db: DB, name: string, data: Uint8Array, opts: { gpu?: boolean } = {}): Promise<IngestResult> {
  checkEmbedModel(db, config.embed.model);
  const sha256 = createHash("sha256").update(data).digest("hex"); // before parsing, which may detach the buffer
  const existing = findBySha(db, name, sha256);
  if (existing) return { id: existing.id, chunks: 0, skipped: true };

  const blocks = await parseDocument(name, data);
  const chunks = chunkBlocks(blocks);
  if (!chunks.length) throw new Error(`No text found in ${name}. Scanned PDFs need OCR first.`);

  // The document name and heading go into the vector: a chunk saying "the limit is
  // 30 days" is only findable if it also says which policy it belongs to.
  const vectors = await embed(
    chunks.map((c) => passageText({ docName: name, ...c })),
    { gpu: opts.gpu },
  );
  const pages = blocks.reduce<number | null>((max, b) => (b.page === null ? max : Math.max(max ?? 0, b.page)), null);
  return { id: saveDocument(db, { name, sha256, pages }, chunks, vectors), chunks: chunks.length, skipped: false };
}
