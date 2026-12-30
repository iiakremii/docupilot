import path from "node:path";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { type Agent, buildAgent } from "./agent";
import { config } from "./config";
import { getDb } from "./db";
import { createLlm } from "./llm";
import { mcpToolbox } from "./mcp";
import { retrieve } from "./retrieve";

type Runtime = { agent: Agent; checkpointer: SqliteSaver };
const globals = globalThis as unknown as { __docupilotRuntime?: Runtime };

/** The agent wired to the real model, index, MCP server and conversation store. */
export function runtime(): Runtime {
  if (!globals.__docupilotRuntime) {
    const db = getDb();
    const checkpointer = SqliteSaver.fromConnString(path.join(config.dataDir, "threads.db"));
    const agent = buildAgent({
      llm: createLlm(),
      retrieve: (queries) => retrieve(db, queries),
      tools: mcpToolbox,
      minScore: config.retrieval.minScore,
      topK: config.retrieval.topK,
      checkpointer,
    });
    globals.__docupilotRuntime = { agent, checkpointer };
  }
  return globals.__docupilotRuntime;
}
