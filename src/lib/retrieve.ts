import { config } from "./config";
import { type DB, getPassages, revision } from "./db";
import { embed } from "./embed";
import { rerank, rerankerEnabled } from "./rerank";
import type { Hit, Passage } from "./types";

export type Mode = "bm25" | "vector" | "hybrid" | "hybrid+rerank";

/** Turn free text into a safe FTS5 query: every term quoted, OR-ed, ranked by BM25. */
export function ftsQuery(text: string): string {
  const terms = (text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((t) => t.length > 1);
  return [...new Set(terms)].map((t) => `"${t}"`).join(" OR ");
}

export function bm25Search(db: DB, query: string, k: number): number[] {
  const match = ftsQuery(query);
  if (!match) return [];
  const rows = db
    .prepare("SELECT rowid AS id FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts, 2.0, 1.0) LIMIT ?")
    .all(match, k) as { id: number }[];
  return rows.map((r) => r.id);
}

// Exact vector search over one contiguous matrix. At this scale (thousands of
// chunks) it costs milliseconds and, unlike an approximate index, has perfect recall.
type Matrix = { revision: string; ids: number[]; dim: number; data: Float32Array };
const cache = new WeakMap<DB, Matrix>();

function matrix(db: DB): Matrix {
  const rev = revision(db);
  const cached = cache.get(db);
  if (cached?.revision === rev) return cached;
  const rows = db.prepare("SELECT id, embedding FROM chunks ORDER BY id").all() as { id: number; embedding: Buffer }[];
  const dim = rows.length ? rows[0]!.embedding.byteLength / 4 : 0;
  const data = new Float32Array(rows.length * dim);
  // Copied through Uint8Array: SQLite buffers are not guaranteed to be 4-byte aligned.
  rows.forEach((r, i) => data.set(new Float32Array(new Uint8Array(r.embedding).buffer), i * dim));
  const built = { revision: rev, ids: rows.map((r) => r.id), dim, data };
  cache.set(db, built);
  return built;
}

export function vectorSearch(db: DB, query: Float32Array, k: number): number[] {
  const { ids, dim, data } = matrix(db);
  if (!ids.length) return [];
  if (query.length !== dim) throw new Error(`Query has ${query.length} dimensions, index has ${dim}`);
  const scored = ids.map((id, i) => {
    let dot = 0;
    for (let j = 0, at = i * dim; j < dim; j++, at++) dot += query[j]! * data[at]!;
    return { id, dot };
  });
  return scored
    .sort((a, b) => b.dot - a.dot)
    .slice(0, k)
    .map((s) => s.id);
}

/** Reciprocal rank fusion: merges rankings whose raw scores are not comparable. */
export function rrf(rankings: number[][], k = 60): { id: number; score: number }[] {
  const scores = new Map<number, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + i + 1)));
  }
  return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score || a.id - b.id);
}

export const passageText = (p: Pick<Passage, "docName" | "heading" | "text">) =>
  `${[p.docName, p.heading].filter(Boolean).join(" > ")}\n${p.text}`;

export interface RetrieveOptions {
  mode?: Mode;
  topK?: number;
  candidates?: number;
}

export interface RetrieveResult {
  hits: Hit[];
  /** True when hit scores are reranker probabilities, so a threshold is meaningful. */
  scored: boolean;
}

/**
 * Hybrid retrieval. All queries (the question plus the agent's rewrites) are fused
 * together; the first one is what the reranker judges passages against.
 */
export async function retrieve(db: DB, queries: string[], opts: RetrieveOptions = {}): Promise<RetrieveResult> {
  const mode = opts.mode ?? (rerankerEnabled() ? "hybrid+rerank" : "hybrid");
  const topK = opts.topK ?? config.retrieval.topK;
  const candidates = opts.candidates ?? config.retrieval.candidates;
  const pool = Math.max(30, candidates * 2);

  const lexical = mode === "vector" ? [] : queries.map((q) => bm25Search(db, q, pool));
  const dense = mode === "bm25" ? [] : (await embed(queries)).map((v) => vectorSearch(db, v, pool));
  const fused = rrf([...lexical, ...dense]).slice(0, mode === "hybrid+rerank" ? candidates : topK);
  const inLexical = new Set(lexical.flat());
  const inDense = new Set(dense.flat());

  const passages = getPassages(db, fused.map((f) => f.id));
  let hits: Hit[] = fused.flatMap(({ id, score }) => {
    const p = passages.get(id);
    const via = [...(inLexical.has(id) ? ["bm25"] : []), ...(inDense.has(id) ? ["vector"] : [])];
    return p ? [{ ...p, score, via }] : [];
  });

  if (mode === "hybrid+rerank" && hits.length) {
    const scores = await rerank(queries[0]!, hits.map(passageText));
    hits = hits.map((h, i) => ({ ...h, score: scores[i]! })).sort((a, b) => b.score - a.score);
  }
  return { hits: hits.slice(0, topK), scored: mode === "hybrid+rerank" };
}
