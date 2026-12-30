import path from "node:path";

try {
  process.loadEnvFile?.(path.join(process.cwd(), ".env"));
} catch {
  // No .env file: the defaults below apply.
}

const str = (key: string, fallback: string) => process.env[key] || fallback;
const num = (key: string, fallback: number) => {
  const value = Number(str(key, String(fallback)));
  if (!Number.isFinite(value)) throw new Error(`${key} must be a number, got "${process.env[key]}"`);
  return value;
};

export const config = {
  dataDir: path.resolve(str("DATA_DIR", "data")),
  modelsDir: path.resolve(str("MODELS_DIR", "models")),
  llm: {
    provider: str("LLM_PROVIDER", "ollama"),
    model: str("LLM_MODEL", "qwen2.5:3b"),
    numCtx: num("LLM_NUM_CTX", 8192),
    baseUrl: process.env.LLM_BASE_URL || undefined,
    apiKey: process.env.LLM_API_KEY || undefined,
  },
  ollamaUrl: str("OLLAMA_URL", "http://localhost:11434"),
  embed: { model: str("EMBED_MODEL", "bge-m3"), onGpu: str("EMBED_ON_GPU", "0") === "1" },
  retrieval: {
    rerank: str("RERANK", "1") === "1",
    candidates: num("RERANK_CANDIDATES", 12),
    topK: num("TOP_K", 5),
    /** Best reranker score under which the documents do not answer. Chosen on eval/retrieval.ts. */
    minScore: num("MIN_SCORE", 0.01),
  },
  maxUploadBytes: 20 * 1024 * 1024,
};
