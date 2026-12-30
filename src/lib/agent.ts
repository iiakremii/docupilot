import { AIMessage, type BaseMessage, HumanMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import {
  Annotation,
  type BaseCheckpointSaver,
  END,
  type LangGraphRunnableConfig,
  MessagesAnnotation,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { z } from "zod";
import { ABSTAIN, checkCitations, detectLanguage, isAbstention, type Lang, renumber, type Source } from "./citations";
import type { Llm } from "./llm";
import type { Toolbox, ToolResult } from "./mcp";
import { AGENT, answerPrompt, CHAT, CITE_AGAIN, CITE_REMINDER, CONDENSE, formatSources, PLAN, REWRITE } from "./prompts";
import { isSmallTalk, keepsMeaning, refersBack } from "./question";
import type { RetrieveResult } from "./retrieve";
import type { Hit } from "./types";

export const MAX_SEARCHES = 2;
export const MAX_TOOL_ROUNDS = 3;
const RELATIVE_FLOOR = 0.1; // drop passages ten times less relevant than the best one
const HISTORY = 6;
const MAX_TOOL_CHARS = 2000;

export interface AgentDeps {
  llm: Llm;
  retrieve: (queries: string[]) => Promise<RetrieveResult>;
  tools: Toolbox;
  minScore: number;
  topK: number;
  checkpointer?: BaseCheckpointSaver;
}

/** Progress events streamed to the interface while the graph runs. */
export type AgentEvent =
  | { type: "step"; name: string; detail: string }
  | { type: "sources"; sources: Source[] }
  | { type: "token"; text: string }
  | { type: "reset" };

const last = <T>(initial: () => T) => Annotation<T>({ reducer: (_, next) => next, default: initial });

export const AgentState = Annotation.Root({
  ...MessagesAnnotation.spec, // the conversation, kept across turns
  // Everything below describes the current turn and is reset by `plan`.
  question: last<string>(() => ""),
  lang: last<Lang>(() => "en"),
  needsSearch: last<boolean>(() => true),
  needsTools: last<boolean>(() => false),
  queries: last<string[]>(() => []),
  tried: last<string[]>(() => []),
  searches: last<number>(() => 0),
  hits: last<Hit[]>(() => []),
  enough: last<boolean>(() => false),
  scratch: last<BaseMessage[]>(() => []),
  toolRounds: last<number>(() => 0),
  toolSources: last<Omit<Source, "n">[]>(() => []),
  sources: last<Source[]>(() => []),
  draft: last<string>(() => ""),
  answerTries: last<number>(() => 0),
});
export type State = typeof AgentState.State;

const condenseSchema = z.object({ question: z.string() });
const planSchema = z.object({ route: z.enum(["search", "tools", "both", "chat"]), queries: z.array(z.string()) });
const rewriteSchema = z.object({ queries: z.array(z.string()) });

const emit = (config: LangGraphRunnableConfig, event: AgentEvent) => config.writer?.(event);

const uniq = (values: string[]) => {
  const seen = new Set<string>();
  return values
    .map((v) => v.trim().slice(0, 300))
    .filter((v) => v && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()));
};

const transcript = (messages: BaseMessage[]) =>
  messages
    .slice(-HISTORY)
    .map((m) => `${m.getType() === "human" ? "User" : "Assistant"}: ${m.text.slice(0, 500)}`)
    .join("\n");

export const passageSource = (p: Omit<Hit, "score" | "via"> & { score?: number | null }): Omit<Source, "n"> => ({
  kind: "passage",
  title: p.docName,
  heading: p.heading,
  page: p.page,
  text: p.text,
  chunkId: p.chunkId,
  score: p.score ?? null,
});

/** A tool result as plain sentences, which small models read better than JSON. */
function describe(args: Record<string, unknown>, { text, data }: ToolResult): string {
  if (typeof data?.result === "string") return `${args.expression} = ${data.result}`;
  if (Array.isArray(data?.documents)) {
    const names = (data.documents as { name: string }[]).map((d) => d.name);
    const scope = args.filter ? `whose name contains "${args.filter}"` : "in the knowledge base";
    const shown = names.length < Number(data.total) ? `The first ${names.length} are` : "They are";
    return `There are ${data.total} documents ${scope}. ${shown}: ${names.join(", ")}`;
  }
  if (typeof data?.total === "number") return `"${args.pattern}" appears in ${data.total} passages.`;
  return text;
}

/** Passages found by a tool become citable sources; other results become one tool source. */
export function toolSources(name: string, args: Record<string, unknown>, result: ToolResult): Omit<Source, "n">[] {
  if (result.isError) return [];
  const passages = result.data?.passages;
  const found = (Array.isArray(passages) ? (passages as Record<string, unknown>[]) : []).map((p) =>
    passageSource({
      chunkId: Number(p.chunk_id),
      docId: 0,
      docName: String(p.document),
      ord: Number(p.position),
      page: p.page ? Number(p.page) : null,
      heading: String(p.heading ?? ""),
      text: String(p.text),
    }),
  );
  if (name === "read_passages") return found;
  const text = describe(args, result).slice(0, MAX_TOOL_CHARS);
  return [{ kind: "tool", title: name, heading: "", page: null, text, chunkId: null, score: null }, ...found];
}

/** Number the evidence, dropping duplicates of the same chunk. */
export function numberSources(items: Omit<Source, "n">[]): Source[] {
  const seen = new Set<string>();
  return items
    .filter((s) => {
      const key = s.chunkId !== null ? `chunk:${s.chunkId}` : `${s.title}:${s.text}`;
      return !seen.has(key) && seen.add(key);
    })
    .map((s, i) => ({ ...s, n: i + 1 }));
}

export function buildAgent(deps: AgentDeps) {
  const { llm, tools, minScore, topK } = deps;

  async function plan(state: State, config: LangGraphRunnableConfig) {
    const message = state.messages.at(-1)!.text;
    const ask = async <T>(schema: z.ZodType<T>, system: string, user: string, fallback: T): Promise<T> => {
      try {
        return await llm.json(schema, [new SystemMessage(system), new HumanMessage(user)], config.signal);
      } catch (e) {
        if (config.signal?.aborted) throw e;
        return fallback; // an unparsable reply must never lose the question
      }
    };

    // Two small tasks instead of one big one: far more reliable on a 3B model.
    const small = isSmallTalk(message);
    let question = message;
    if (state.messages.length > 1 && !small && refersBack(message)) {
      const prompt = `Conversation:\n${transcript(state.messages.slice(0, -1))}\n\nLast message: ${message}`;
      const rewritten = (await ask(condenseSchema, CONDENSE, prompt, { question: message })).question.trim();
      if (rewritten && keepsMeaning(message, rewritten)) question = rewritten;
    }
    const planned: z.infer<typeof planSchema> = small
      ? { route: "chat", queries: [] }
      : await ask(planSchema, PLAN, question, { route: "search", queries: [] });
    // Answering without evidence is only allowed for real small talk, whatever the model says.
    const route = planned.route === "chat" && !small ? "search" : planned.route;
    const needsSearch = route === "search" || route === "both";
    const needsTools = route === "tools" || route === "both";
    const labels = { chat: "Small talk", search: "Search the documents", tools: "Use tools", both: "Search, then use tools" };
    emit(config, { type: "step", name: "plan", detail: question === message ? labels[route] : `${labels[route]}: ${question}` });
    return {
      question,
      lang: detectLanguage(message),
      needsSearch,
      needsTools,
      queries: uniq([question, ...planned.queries.slice(0, 2)]),
      tried: [], searches: 0, hits: [], enough: false, scratch: [], toolRounds: 0,
      toolSources: [], sources: [], draft: "", answerTries: 0,
    };
  }

  async function search(state: State, config: LangGraphRunnableConfig) {
    emit(config, { type: "step", name: "search", detail: state.queries.join(" · ") });
    const { hits, scored } = await deps.retrieve(state.queries);
    const merged = new Map(state.hits.map((h) => [h.chunkId, h]));
    for (const h of hits) if (h.score > (merged.get(h.chunkId)?.score ?? -Infinity)) merged.set(h.chunkId, h);
    const ranked = [...merged.values()].sort((a, b) => b.score - a.score);
    // Enough evidence is an absolute test; what is worth showing depends on the best passage.
    const floor = scored ? Math.max(minScore, (ranked[0]?.score ?? 0) * RELATIVE_FLOOR) : -Infinity;
    const relevant = ranked.filter((h) => h.score >= floor).slice(0, topK);
    emit(config, { type: "step", name: "grade", detail: `${relevant.length} relevant of ${hits.length} passages` });
    return {
      hits: relevant,
      enough: relevant.length > 0,
      searches: state.searches + 1,
      answerTries: 0,
      tried: [...state.tried, ...state.queries],
    };
  }

  async function rewrite(state: State, config: LangGraphRunnableConfig) {
    let queries: string[] = [];
    try {
      const prompt = `Question: ${state.question}\nEarlier queries: ${state.tried.join(" | ")}`;
      ({ queries } = await llm.json(rewriteSchema, [new SystemMessage(REWRITE), new HumanMessage(prompt)], config.signal));
    } catch (e) {
      if (config.signal?.aborted) throw e;
    }
    emit(config, { type: "step", name: "rewrite", detail: "Nothing relevant, trying other words" });
    // The question stays first: the reranker must judge against what was really asked.
    return { queries: uniq([state.question, ...queries.slice(0, 2)]) };
  }

  async function agent(state: State, config: LangGraphRunnableConfig) {
    const found = formatSources(numberSources(state.hits.map(passageSource)));
    const prompt = found ? `Passages already found:\n${found}\n\nQuestion: ${state.question}` : `Question: ${state.question}`;
    const reply = await llm.callTools(
      [new SystemMessage(AGENT), new HumanMessage(prompt), ...state.scratch],
      await tools.list(),
      config.signal,
    );
    return { scratch: [...state.scratch, reply] };
  }

  async function runTools(state: State, config: LangGraphRunnableConfig) {
    const calls = (state.scratch.at(-1) as AIMessage).tool_calls ?? [];
    const replies: BaseMessage[] = [];
    const gathered: Omit<Source, "n">[] = [];
    for (const call of calls) {
      emit(config, { type: "step", name: "tool", detail: `${call.name} ${JSON.stringify(call.args)}` });
      let result: ToolResult;
      try {
        result = await tools.call(call.name, call.args);
      } catch (e) {
        result = { isError: true, text: (e as Error).message, data: null };
      }
      gathered.push(...toolSources(call.name, call.args, result));
      replies.push(
        new ToolMessage({
          tool_call_id: call.id ?? call.name,
          name: call.name,
          status: result.isError ? "error" : "success",
          content: `${result.isError ? "ERROR: " : ""}${result.text.slice(0, MAX_TOOL_CHARS)}`,
        }),
      );
    }
    return {
      scratch: [...state.scratch, ...replies],
      toolSources: [...state.toolSources, ...gathered],
      toolRounds: state.toolRounds + 1,
    };
  }

  async function answer(state: State, config: LangGraphRunnableConfig) {
    const small = !state.needsSearch && !state.needsTools;
    const sources = numberSources([...state.toolSources, ...state.hits.map(passageSource)]);
    const prompt: BaseMessage[] = small
      ? [new SystemMessage(CHAT), new HumanMessage(state.messages.at(-1)!.text)]
      : [
          new SystemMessage(answerPrompt(state.lang)),
          new HumanMessage(`Sources:\n\n${formatSources(sources)}\n\nQuestion: ${state.question}\n\n${CITE_REMINDER}`),
        ];
    if (state.answerTries > 0) prompt.push(new AIMessage(state.draft), new HumanMessage(CITE_AGAIN));

    if (state.draft) emit(config, { type: "reset" }); // an earlier draft was already streamed
    emit(config, { type: "sources", sources });
    emit(config, { type: "step", name: "answer", detail: small ? "Replying" : `Writing from ${sources.length} sources` });
    let draft = "";
    for await (const text of llm.stream(prompt, config.signal)) {
      draft += text;
      emit(config, { type: "token", text });
    }
    return { draft, sources, answerTries: state.answerTries + 1 };
  }

  function abstain(state: State, config: LangGraphRunnableConfig) {
    emit(config, { type: "step", name: "abstain", detail: "No evidence in the documents" });
    return { draft: ABSTAIN[state.lang], sources: [], hits: [] };
  }

  /** Last gate: citations must point at real evidence, and the turn is recorded. */
  function finish(state: State) {
    const checked = checkCitations(state.draft, state.sources.length);
    const abstained = isAbstention(checked.text);
    const { text, sources } = abstained
      ? { text: ABSTAIN[state.lang], sources: [] }
      : renumber(checked.text, checked.cited, state.sources);
    const small = !state.needsSearch && !state.needsTools;
    return {
      draft: text,
      messages: [
        new AIMessage({
          content: text,
          additional_kwargs: {
            sources,
            retrieved: state.sources.map((s) => s.title),
            grounded: small || abstained || sources.length > 0,
            abstained,
            invalidCitations: checked.invalid,
          },
        }),
      ],
      hits: [], scratch: [], toolSources: [], // not needed once answered: keeps checkpoints small
    };
  }

  const toolsNext = (s: State) => {
    const reply = s.scratch.at(-1);
    const calls = reply instanceof AIMessage ? (reply.tool_calls ?? []) : [];
    if (calls.length && s.toolRounds < MAX_TOOL_ROUNDS) return "run_tools";
    if (s.hits.length || s.toolSources.length) return "answer";
    return s.searches ? "abstain" : "search"; // a wrong "tools" route must not end in a false "not found"
  };

  const searchNext = (s: State) => {
    const agentRan = s.scratch.length > 0;
    if (s.needsTools && !agentRan && (s.enough || s.searches >= MAX_SEARCHES)) return "agent";
    if (s.enough) return "answer";
    return s.searches < MAX_SEARCHES ? "rewrite" : "abstain";
  };

  const answerNext = (s: State) => {
    if (!s.sources.length) return "finish";
    const { text, cited } = checkCitations(s.draft, s.sources.length);
    if (isAbstention(text) && !s.searches) return "search"; // tools did not help, the documents may
    if (s.answerTries >= 2) return "finish";
    const says = text.replace(/\[\d+\]/g, "").trim(); // a bare "[1]" is not an answer
    return (cited.length && says) || isAbstention(text) ? "finish" : "answer";
  };

  return new StateGraph(AgentState)
    .addNode("plan", plan)
    .addNode("search", search)
    .addNode("rewrite", rewrite)
    .addNode("agent", agent)
    .addNode("run_tools", runTools)
    .addNode("answer", answer)
    .addNode("abstain", abstain)
    .addNode("finish", finish)
    .addEdge(START, "plan")
    .addConditionalEdges("plan", (s) => (s.needsSearch ? "search" : s.needsTools ? "agent" : "answer"), ["search", "agent", "answer"])
    .addConditionalEdges("search", searchNext, ["agent", "answer", "rewrite", "abstain"])
    .addEdge("rewrite", "search")
    .addConditionalEdges("agent", toolsNext, ["run_tools", "answer", "abstain", "search"])
    .addEdge("run_tools", "agent")
    .addConditionalEdges("answer", answerNext, ["answer", "search", "finish"])
    .addEdge("abstain", "finish")
    .addEdge("finish", END)
    .compile({ checkpointer: deps.checkpointer });
}

export type Agent = ReturnType<typeof buildAgent>;
