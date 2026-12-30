import type { NextConfig } from "next";

// Native modules must stay outside the bundle and be required at runtime.
const config: NextConfig = {
  serverExternalPackages: [
    "better-sqlite3",
    "@huggingface/transformers",
    "onnxruntime-node",
    "@langchain/langgraph-checkpoint-sqlite",
    "unpdf",
    "mammoth",
  ],
  turbopack: { root: process.cwd() },
};
export default config;
