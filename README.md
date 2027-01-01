<div align="center">

# DocuPilot

**Ask your documents a question. Get an answer with its source, or an honest "not found".**

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Go](https://img.shields.io/badge/Go-MCP_server-00ADD8?logo=go&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-FTS5_and_vectors-003B57?logo=sqlite&logoColor=white)
![Ollama](https://img.shields.io/badge/Ollama-local_models-000000?logo=ollama&logoColor=white)

[Features](#features) · [Architecture](#architecture) · [Run it](#run-it) · [HTTP API](#http-api) · [Evaluation](#evaluation) · [Design decisions](#design-decisions)

</div>

---

<p align="center">
  <a href="docs/demo.gif"><img src="docs/demo.gif" alt="DocuPilot answers questions in English and French, shows the source of each answer, and refuses a question the documents do not cover" width="860"></a>
  <br>
  <b><a href="https://github.com/iiakremii/docupilot/raw/main/docs/demo.mp4">Download the full-quality video</a></b> (1 minute, no sound)
  <br>
  <sub>Recorded on a laptop with the local models. Waiting times are shortened. The travel policy is a fictional document.</sub>
</p>

An agentic assistant that answers questions about your documents, cites the passage behind every
answer, and says so when the documents do not contain the answer. It runs fully locally on a laptop
with a 4 GB GPU, or with any OpenAI-compatible model.

**Stack:** Next.js 16 and TypeScript, LangGraph, SQLite (FTS5 + vectors), bge-m3 embeddings,
bge-reranker-v2-m3 cross-encoder, MCP tool server in Go, qwen2.5:3b through Ollama.

## Features

- Reads **PDF, DOCX, Markdown and text** files, up to 20 MB each.
- Cites the passage behind each answer, with its document, section and page.
- **Abstains** when the documents do not contain the answer, instead of guessing.
- Finds answers across languages, for example a French question about an English text.
- Counts, searches exact text and calculates with real tools rather than with the language model.
- Keeps conversations, so you can ask follow-up questions.
- Runs fully on your own machine, or with any OpenAI-compatible provider.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React interface<br/>chat, evidence, library"]
  end
  subgraph App["Next.js server"]
    API["API routes"]
    AG["LangGraph agent"]
    RET["Hybrid retrieval"]
    ING["Ingestion<br/>parse, chunk, embed"]
  end
  subgraph Local["Local services"]
    MCP["Go tool server<br/>MCP, read-only"]
    OLL["Ollama<br/>qwen2.5:3b and bge-m3"]
    RR["Cross-encoder<br/>bge-reranker-v2-m3"]
  end
  DB[("docupilot.db")]
  TH[("threads.db")]
  UI <-->|"HTTP and event stream"| API
  API --> AG
  API --> ING
  AG --> RET
  AG --> MCP
  AG --> OLL
  AG <--> TH
  RET --> RR
  RET --> OLL
  RET --> DB
  ING --> OLL
  ING --> DB
  MCP --> DB
```

| Layer | Technology | Code |
|---|---|---|
| Interface | React 19, Next.js 16 | `src/app/` |
| Agent | LangGraph state graph | `src/lib/agent.ts` |
| Retrieval | SQLite FTS5, vectors, reranker | `src/lib/retrieve.ts`, `src/lib/rerank.ts` |
| Ingestion | unpdf, mammoth, custom chunker | `src/lib/ingest.ts`, `src/lib/parse.ts`, `src/lib/chunk.ts` |
| Tools | Go, Model Context Protocol | `mcp-server/` |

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

## How a document is stored

```mermaid
flowchart LR
  F(["PDF, DOCX, MD, TXT"]) --> P["Parse into blocks<br/>with page and heading"]
  P --> C["Chunk, up to 1100 characters<br/>150 of overlap"]
  C --> E["Embed with bge-m3"]
  E --> T["Save in one transaction"]
  T --> V[("text, vectors<br/>full-text index")]
```

A chunk never crosses a heading or a page, so each one has exactly one place to cite.

```mermaid
erDiagram
  DOCUMENTS ||--o{ CHUNKS : "is split into"
  CHUNKS ||--|| CHUNKS_FTS : "is indexed by"
  DOCUMENTS {
    int id PK
    string name UK
    string sha256
    int pages
    string created_at
  }
  CHUNKS {
    int id PK
    int doc_id FK
    int ord
    int page
    string heading
    string text
    blob embedding
  }
  CHUNKS_FTS {
    int rowid FK
    string heading
    string text
  }
  THREADS {
    string id PK
    string title
    string updated_at
  }
  META {
    string key PK
    string value
  }
```

`META` records the embedding model, because vectors from different models cannot be compared. Changing the model means deleting the `data` folder and ingesting again.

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

### Settings

| Variable | Default | Purpose |
|---|---|---|
| `LLM_PROVIDER` | `ollama` | `ollama`, or `openai` for any compatible provider |
| `LLM_MODEL` | `qwen2.5:3b` | Model that plans and writes answers |
| `LLM_NUM_CTX` | `8192` | Context size for Ollama |
| `LLM_BASE_URL`, `LLM_API_KEY` | empty | Only for a hosted provider |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama address |
| `EMBED_MODEL` | `bge-m3` | Embedding model |
| `EMBED_ON_GPU` | `0` | `1` puts embeddings on the GPU |
| `RERANK` | `1` | `0` turns the reranker off |
| `RERANK_CANDIDATES` | `12` | Passages rescored by the reranker |
| `TOP_K` | `5` | Passages given to the model |
| `MIN_SCORE` | `0.01` | Below this, the documents do not answer |
| `DATA_DIR`, `MODELS_DIR` | `data`, `models` | Where the databases and the reranker live |

## HTTP API

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/chat` | Ask a question. Body: `threadId`, `message`. Streams events |
| `GET` | `/api/documents` | List the documents |
| `POST` | `/api/documents` | Upload a file, in the form field `file` |
| `DELETE` | `/api/documents/{id}` | Remove a document and its chunks |
| `GET` | `/api/threads` | List the 50 latest conversations |
| `GET` | `/api/threads/{id}` | Read a conversation with its sources |
| `DELETE` | `/api/threads/{id}` | Delete a conversation |

```mermaid
sequenceDiagram
  actor U as User
  participant W as Interface
  participant A as /api/chat
  participant G as Agent
  U->>W: question
  W->>A: POST threadId, message
  A->>G: run the graph
  loop while answering
    G-->>A: progress and text
    A-->>W: event stream
  end
  G-->>A: sources, grounded, abstained
  A-->>W: done
  W-->>U: answer with citations
```

## Project structure

```text
src/app/        Interface and API routes
src/lib/        Agent, retrieval, ingestion, database, settings
mcp-server/     Go tool server and its tests
scripts/        Command line: ingest and ask
eval/           Labelled questions, evaluation scripts, saved results
tests/          Unit tests for the agent, retrieval and text handling
data/           Databases, created at run time, not in Git
models/         Reranker files, downloaded separately, not in Git
```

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
