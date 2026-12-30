import { config } from "./config";

export function normalize(values: ArrayLike<number>): Float32Array {
  const v = Float32Array.from(values);
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return v.map((x) => x / norm);
}

/** Unit-length embeddings from Ollama, so a dot product is a cosine similarity. */
export async function embed(texts: string[], { gpu = config.embed.onGpu, batch = 16 } = {}): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += batch) {
    const input = texts.slice(i, i + batch);
    let res: Response;
    try {
      res = await fetch(`${config.ollamaUrl}/api/embed`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: config.embed.model,
          input,
          truncate: true,
          keep_alive: "10m",
          options: gpu ? {} : { num_gpu: 0 },
        }),
      });
    } catch (e) {
      throw new Error(`Cannot reach Ollama at ${config.ollamaUrl}. Is it running?`, { cause: e });
    }
    if (!res.ok) throw new Error(`Embedding failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const { embeddings } = (await res.json()) as { embeddings?: number[][] };
    if (embeddings?.length !== input.length) throw new Error("Embedding service returned the wrong number of vectors");
    out.push(...embeddings.map(normalize));
  }
  return out;
}
