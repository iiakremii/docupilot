import fs from "node:fs";
import { getDb, listDocuments } from "../src/lib/db";
import { type Mode, retrieve } from "../src/lib/retrieve";
import { golden, matches } from "./golden";

// Ablation: what does each retrieval stage contribute, on which kind of question?
const K = 5;
const answerable = golden.filter((g) => g.docs);
const names = listDocuments(getDb()).map((d) => d.name);
for (const g of answerable)
  for (const d of g.docs!) if (!names.some((n) => matches(n, [d]))) throw new Error(`Label "${d}" matches no document: ${g.q}`);

const variants: { label: string; mode: Mode; candidates?: number }[] = [
  { label: "bm25", mode: "bm25" },
  { label: "vector", mode: "vector" },
  { label: "hybrid", mode: "hybrid" },
  { label: "hybrid+rerank(8)", mode: "hybrid+rerank", candidates: 8 },
  { label: "hybrid+rerank(12)", mode: "hybrid+rerank", candidates: 12 },
  { label: "hybrid+rerank(16)", mode: "hybrid+rerank", candidates: 16 },
  { label: "hybrid+rerank(24)", mode: "hybrid+rerank", candidates: 24 },
];

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
await retrieve(getDb(), ["warm up"]); // model loading is not part of the timings

const report: Record<string, unknown>[] = [];
for (const v of variants) {
  const rows: { kind: string; rank: number; ms: number; q: string }[] = [];
  for (const g of answerable) {
    const t = performance.now();
    const { hits } = await retrieve(getDb(), [g.q], { mode: v.mode, topK: K, candidates: v.candidates });
    rows.push({ kind: g.kind, q: g.q, ms: performance.now() - t, rank: hits.findIndex((h) => matches(h.docName, g.docs!)) + 1 });
  }
  const recall = (kind?: string) => mean(rows.filter((r) => !kind || r.kind === kind).map((r) => (r.rank ? 1 : 0)));
  const line = {
    variant: v.label,
    "recall@1": mean(rows.map((r) => (r.rank === 1 ? 1 : 0))).toFixed(2),
    [`recall@${K}`]: recall().toFixed(2),
    mrr: mean(rows.map((r) => (r.rank ? 1 / r.rank : 0))).toFixed(2),
    paraphrase: recall("paraphrase").toFixed(2),
    identifier: recall("identifier").toFixed(2),
    french: recall("french").toFixed(2),
    "ms/query": Math.round(mean(rows.map((r) => r.ms))),
  };
  report.push({ ...line, misses: rows.filter((r) => !r.rank).map((r) => r.q) });
  console.log(line);
}
fs.writeFileSync("eval/retrieval-results.json", `${JSON.stringify({ questions: answerable.length, documents: names.length, report }, null, 2)}\n`);
console.table(report.map(({ misses: _, ...r }) => r));

// Where should the evidence threshold sit? Best reranker score, answerable vs not.
const best = async (q: string) => (await retrieve(getDb(), [q], { mode: "hybrid+rerank", topK: 1 })).hits[0]?.score ?? 0;
const yes: number[] = [];
const no: { q: string; s: number }[] = [];
for (const g of answerable) yes.push(await best(g.q));
for (const g of golden.filter((x) => x.kind === "unanswerable")) no.push({ q: g.q, s: await best(g.q) });
console.log("threshold sweep (answerable kept / unanswerable rejected):");
for (const t of [0.01, 0.03, 0.05, 0.1, 0.2, 0.3, 0.5])
  console.log(`  ${t}: ${yes.filter((s) => s >= t).length}/${yes.length}  ${no.filter((x) => x.s < t).length}/${no.length}`);
for (const x of no) console.log(`  ${x.s.toFixed(3)} ${x.q}`);
console.log("  lowest answerable:", yes.sort((a, b) => a - b).slice(0, 8).map((s) => s.toFixed(3)).join(" "));
