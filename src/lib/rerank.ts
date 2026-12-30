import fs from "node:fs";
import path from "node:path";
import type { PreTrainedModel, PreTrainedTokenizer } from "@huggingface/transformers";
import { config } from "./config";

const NAME = "bge-reranker-v2-m3";

type Loaded = { tokenizer: PreTrainedTokenizer; model: PreTrainedModel };
const globals = globalThis as unknown as { __docupilotReranker?: Promise<Loaded> };

async function load(): Promise<Loaded> {
  const { AutoTokenizer, AutoModelForSequenceClassification, env } = await import("@huggingface/transformers");
  env.localModelPath = config.modelsDir;
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  return {
    tokenizer: await AutoTokenizer.from_pretrained(NAME),
    model: await AutoModelForSequenceClassification.from_pretrained(NAME, { dtype: "int8", device: "cpu" }),
  };
}

export const rerankerEnabled = () =>
  config.retrieval.rerank && fs.existsSync(path.join(config.modelsDir, NAME, "onnx", "model_int8.onnx"));

/**
 * Cross-encoder relevance in [0, 1] for each passage. Unlike the embedding model it
 * reads the query and the passage together: slower, but far more precise.
 */
export async function rerank(query: string, passages: string[], batch = 4): Promise<number[]> {
  globals.__docupilotReranker ??= load().catch((e) => {
    globals.__docupilotReranker = undefined; // a failed load must not be cached
    throw e;
  });
  const { tokenizer, model } = await globals.__docupilotReranker;

  // Batch similar lengths together: padding is wasted compute.
  const order = passages.map((_, i) => i).sort((a, b) => passages[a]!.length - passages[b]!.length);
  const scores = new Array<number>(passages.length).fill(0);
  for (let i = 0; i < order.length; i += batch) {
    const idx = order.slice(i, i + batch);
    const inputs = tokenizer(
      idx.map(() => query),
      { text_pair: idx.map((j) => passages[j]!), padding: true, truncation: true, max_length: 512 },
    );
    const { logits } = await model(inputs);
    idx.forEach((j, k) => {
      scores[j] = 1 / (1 + Math.exp(-Number(logits.data[k])));
    });
  }
  return scores;
}
