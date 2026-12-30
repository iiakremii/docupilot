import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { type AIMessage, type BaseMessage, isAIMessage } from "@langchain/core/messages";
import { ChatOllama } from "@langchain/ollama";
import { ChatOpenAI } from "@langchain/openai";
import type { z } from "zod";
import { config } from "./config";

export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

/** The three things the agent asks of a model. Narrow on purpose: tests provide fakes. */
export interface Llm {
  json<T>(schema: z.ZodType<T>, messages: BaseMessage[], signal?: AbortSignal): Promise<T>;
  stream(messages: BaseMessage[], signal?: AbortSignal): AsyncIterable<string>;
  callTools(messages: BaseMessage[], tools: ToolSpec[], signal?: AbortSignal): Promise<AIMessage>;
}

function chatModel(): BaseChatModel {
  const { provider, model, numCtx, baseUrl, apiKey } = config.llm;
  if (provider === "ollama")
    return new ChatOllama({ model, baseUrl: config.ollamaUrl, temperature: 0, numCtx, keepAlive: "10m" });
  if (provider === "openai") {
    if (!apiKey) throw new Error("LLM_PROVIDER=openai needs LLM_API_KEY in .env");
    return new ChatOpenAI({ model, apiKey, temperature: 0, maxRetries: 3, configuration: { baseURL: baseUrl } });
  }
  throw new Error(`Unknown LLM_PROVIDER "${provider}", expected "ollama" or "openai"`);
}

export function createLlm(model: BaseChatModel = chatModel()): Llm {
  return {
    async json<T>(schema: z.ZodType<T>, messages: BaseMessage[], signal?: AbortSignal): Promise<T> {
      const structured = model.withStructuredOutput(schema as z.ZodType<Record<string, unknown>>, {
        name: "result",
        method: "jsonSchema",
      });
      return schema.parse(await structured.invoke(messages, { signal }));
    },
    async *stream(messages, signal) {
      for await (const chunk of await model.stream(messages, { signal })) {
        if (chunk.text) yield chunk.text;
      }
    },
    async callTools(messages, tools, signal) {
      if (!model.bindTools) throw new Error("This model does not support tools");
      const reply = await model.bindTools(tools).invoke(messages, { signal });
      if (!isAIMessage(reply)) throw new Error("Unexpected reply from the model");
      return reply;
    },
  };
}
