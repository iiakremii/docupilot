import fs from "node:fs";
import path from "node:path";
import { getDb, listDocuments } from "../src/lib/db";
import { ingest } from "../src/lib/ingest";
import { SUPPORTED } from "../src/lib/parse";

const target = process.argv[2];
if (!target) {
  console.error("Usage: npm run ingest -- <file or folder>");
  process.exit(1);
}

const isDir = fs.statSync(target).isDirectory();
const base = isDir ? target : path.dirname(target);
const files = isDir
  ? (fs.readdirSync(target, { recursive: true }) as string[]).filter((f) => SUPPORTED.includes(path.extname(f).toLowerCase()))
  : [path.basename(target)];

const started = Date.now();
let failed = 0;
for (const [i, file] of files.sort().entries()) {
  const name = file.replaceAll("\\", "/");
  try {
    const r = await ingest(getDb(), name, new Uint8Array(fs.readFileSync(path.join(base, file))), { gpu: true });
    console.log(`[${i + 1}/${files.length}] ${name}: ${r.skipped ? "unchanged" : `${r.chunks} chunks`}`);
  } catch (e) {
    failed++;
    console.error(`[${i + 1}/${files.length}] ${name}: FAILED ${(e as Error).message}`);
  }
}

const docs = listDocuments(getDb());
const total = docs.reduce((n, d) => n + d.chunks, 0);
console.log(`${docs.length} documents, ${total} chunks, ${((Date.now() - started) / 1000).toFixed(0)} s, ${failed} failed`);
process.exit(failed ? 1 : 0);
