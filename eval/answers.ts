import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { HumanMessage } from "@langchain/core/messages";
import type { Source } from "../src/lib/citations";
import { config } from "../src/lib/config";
import { closeMcp } from "../src/lib/mcp";
import { runtime } from "../src/lib/runtime";
import { golden, matches } from "./golden";

// End to end, through the real agent. Checks are mechanical on purpose: no LLM
// judge, because a 3B model is not a credible judge of its own answers.
const { agent, checkpointer } = runtime();
const only = process.argv[2];
interface Row { kind: string; q: string; ok: boolean; abstained: boolean; grounded: boolean; cited: number; right: number; seconds: number; answer: string }
const rows: Row[] = [];

for (const g of golden.filter((x) => !only || x.kind === only)) {
  const thread_id = randomUUID();
  const started = Date.now();
  const { messages } = await agent.invoke(
    { messages: [new HumanMessage(g.q)] },
    { configurable: { thread_id }, durability: "exit", recursionLimit: 30 },
  );
  const reply = messages.at(-1)!;
  await checkpointer.deleteThread(thread_id);
  const meta = reply.additional_kwargs as { sources: Source[]; grounded: boolean; abstained: boolean };
  const cited = meta.sources.filter((s) => s.kind === "passage");
  const right = g.docs ? cited.filter((s) => matches(s.title, g.docs!)).length : 0;
  const expected = g.expect?.();
  const value = reply.text.replaceAll(/\[\d+\]/g, "").match(/\d+(?:[.,]\d+)?/g)?.map((n) => Number(n.replace(",", "."))) ?? [];
  const ok =
    g.kind === "unanswerable" ? meta.abstained : expected !== undefined ? value.includes(expected) : right > 0;
  rows.push({ kind: g.kind, q: g.q, ok, abstained: meta.abstained, grounded: meta.grounded, cited: cited.length, right, seconds: (Date.now() - started) / 1000, answer: reply.text });
  console.log(`${ok ? "ok  " : "FAIL"} ${g.kind.padEnd(12)} ${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s  ${g.q}${ok ? "" : `\n       -> ${reply.text.replace(/\s+/g, " ").slice(0, 160)}`}`);
}
await closeMcp();

const of = (...kinds: string[]) => rows.filter((r) => kinds.includes(r.kind));
const rate = (xs: Row[], f: (r: Row) => boolean) => (xs.length ? `${xs.filter(f).length}/${xs.length}` : "-");
const answerable = of("paraphrase", "identifier", "french");
const sum = (xs: Row[], k: "cited" | "right") => xs.reduce((n, r) => n + r[k], 0);
const sorted = rows.map((r) => r.seconds).sort((a, b) => a - b);
const summary = {
  model: config.llm.model,
  "answerable: cites a correct document": rate(answerable, (r) => r.ok),
  "answerable: wrongly abstained": rate(answerable, (r) => r.abstained),
  "answers with at least one citation": rate(answerable.filter((r) => !r.abstained), (r) => r.grounded),
  "citations pointing at a labelled document": `${sum(answerable, "right")}/${sum(answerable, "cited")}`,
  "unanswerable: abstained": rate(of("unanswerable"), (r) => r.ok),
  "tool questions: exact value": rate(of("tool"), (r) => r.ok),
  "median seconds": sorted[Math.floor(sorted.length / 2)]?.toFixed(1),
  "p95 seconds": sorted[Math.floor(sorted.length * 0.95)]?.toFixed(1),
};
console.log(summary);
if (!only) fs.writeFileSync("eval/answers-results.json", `${JSON.stringify({ summary, rows }, null, 2)}\n`);
