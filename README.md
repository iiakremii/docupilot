# DocuPilot

An agentic assistant that answers questions about your documents, cites the passage behind every
answer, and says so when the documents do not contain the answer. It runs fully locally on a laptop
with a 4 GB GPU, or with any OpenAI-compatible model.

**Stack:** Next.js 16 and TypeScript, LangGraph, SQLite (FTS5 + vectors), bge-m3 embeddings,
bge-reranker-v2-m3 cross-encoder, MCP tool server in Go, qwen2.5:3b through Ollama.

## How a question is answered

```mermaid
flowchart LR
  Q([question]) --> plan
  plan -->|content| search
  plan -->|count, exact text, arithmetic| agent
  plan -->|small talk| answer
  search -->|relevant| answer
  search -->|relevant, needs tools| agent
  search -->|nothing relevant| rewrite --> search
  search -->|still nothing| abstain
  agent -->|tool call| run_tools["run_tools (Go, MCP)"] --> agent
  agent -->|done| answer
  agent -->|nothing found| search
  answer -->|no citation: once more| answer
  answer --> finish
  abstain --> finish
  finish --> A([cited answer])
```

1. **plan** turns a follow-up into a self-contained question and picks a route.
2. **search** runs BM25 and vector search for the question and its rewrites, merges them with
   reciprocal rank fusion, then rescores the best 12 passages with a cross-encoder.
3. The reranker score decides whether there is evidence at all. If not, the query is rewritten once;
   if that fails too, the agent **abstains without asking the model**.
4. **agent** may call the Go tools: `list_documents`, `find_text`, `read_passages`, `calculate`.
5. **answer** is streamed, and **finish** removes any citation to a source that was not given.

## Run it

Needs Node 20.9+, Go 1.27+ and [Ollama](https://ollama.com).

```sh
ollama pull qwen2.5:3b
ollama pull bge-m3
npm install
npm run build:mcp
npm run ingest -- node_modules/next/dist/docs/01-app   # or any folder of PDF, DOCX, MD, TXT
npm run dev                                            # http://localhost:3000
```

The reranker goes in `models/bge-reranker-v2-m3/`: download `config.json`, `tokenizer.json`,
`tokenizer_config.json`, `special_tokens_map.json` and `onnx/model_int8.onnx` from
`onnx-community/bge-reranker-v2-m3-ONNX` on Hugging Face. Without it the app still works, but it
cannot tell relevant from irrelevant passages, so it relies on the model to abstain.

Settings are in `.env.example`; copy it to `.env`. For a hosted model set `LLM_PROVIDER=openai`,
`LLM_MODEL`, `LLM_BASE_URL` and `LLM_API_KEY`. `npm run ask -- "question"` asks from the terminal.

## Evaluation

56 hand-labelled questions over the 299 pages (4,449 chunks) of the Next.js App Router docs:
22 paraphrases, 10 identifiers, 8 French questions on the English text, 10 unanswerable, 6 tool questions.

**Retrieval ablation** (40 answerable questions, document-level labels):

| variant | recall@1 | recall@5 | MRR | French recall@5 |
|---|---|---|---|---|
| BM25 | 0.45 | 0.75 | 0.56 | 0.38 |
| vector | 0.68 | 0.90 | 0.78 | 1.00 |
| hybrid (RRF) | 0.63 | 0.90 | 0.73 | 0.75 |
| hybrid + rerank 8 | 0.78 | 0.93 | 0.84 | 0.88 |
| **hybrid + rerank 12** (default) | **0.82** | **0.97** | **0.89** | **1.00** |
| hybrid + rerank 16 | 0.78 | 1.00 | 0.88 | 1.00 |
| hybrid + rerank 24 | 0.80 | 1.00 | 0.89 | 1.00 |

Fusion alone does not beat vector search: on French questions the BM25 half is mostly noise. Its value
is the candidate pool it gives the reranker, which accounts for the gain.

**End to end with qwen2.5:3b** (`npm run eval:answers`, mechanical checks, no LLM judge):

| check | result |
|---|---|
| answerable: cites a correct document | 33/40 |
| answerable: wrongly abstained | 3/40 |
| answers with at least one citation | 37/37 |
| unanswerable: abstained | 10/10 |
| tool questions: exact value | 6/6 |
| median / p95 time | 10.6 s / 18.1 s |

What these numbers do not say:

- One person wrote the questions and labels, and the set is small: one question is 2.5 points.
- The relevance threshold, the prompts and two bug fixes were chosen while looking at this set, so the
  results are optimistic. A held-out set is the next step.
- "Cites a correct document" is not "is correct". The 3B model can still misread a right passage: asked
  for the size of a data set, it once returned the number of calls from the same sentence.

## Design decisions

- **SQLite instead of a vector database.** Exact search over a few thousand vectors takes milliseconds,
  has perfect recall, and keeps text, vectors and full-text index in one transaction. Past roughly
  100,000 chunks, pgvector or Qdrant would be the change to make.
- **Embedding and reranking on the CPU.** The LLM fills the 4 GB GPU; sharing it would make Ollama swap
  models on every question. Most of the latency is the cross-encoder, the price of reliable abstention.
- **Two small prompts instead of one.** Rewriting and routing in one call failed on a 3B model. Split,
  with deterministic guards (a rewrite must keep the user's words; only real small talk may skip the
  evidence), they are reliable.
- **Go for the tools.** A single static binary, opened read-only, with a regular-expression engine that
  runs in linear time, so a hostile pattern cannot hang it. Any other MCP client can use it as well.
- **Documents are untrusted.** Sources are fenced as data, tools cannot write, answers never load
  images, and other websites cannot call the API. There is no login: run it on your own machine only.

## Checks

```sh
npm run typecheck && npm test && npm run build
cd mcp-server && go vet ./... && go test ./...
npm run eval:retrieval && npm run eval:answers
```
