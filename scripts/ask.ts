import { randomUUID } from "node:crypto";
import { HumanMessage } from "@langchain/core/messages";
import type { AgentEvent } from "../src/lib/agent";
import { closeMcp } from "../src/lib/mcp";
import { runtime } from "../src/lib/runtime";

// Each argument is one turn of the same conversation.
const turns = process.argv.slice(2);
if (!turns.length) {
  console.error('Usage: npm run ask -- "first question" "follow-up"');
  process.exit(1);
}

const { agent } = runtime();
const configurable = { thread_id: randomUUID() };
for (const turn of turns) {
  console.log(`\n> ${turn}`);
  const started = Date.now();
  const stream = await agent.stream(
    { messages: [new HumanMessage(turn)] },
    { configurable, streamMode: "custom", durability: "exit", recursionLimit: 30 },
  );
  for await (const event of stream as AsyncIterable<AgentEvent>) {
    if (event.type === "step") console.log(`  [${event.name}] ${event.detail}`);
  }
  const { values } = await agent.getState({ configurable });
  const reply = values.messages.at(-1);
  console.log(reply.text);
  for (const s of reply.additional_kwargs.sources) console.log(`  [${s.n}] ${s.title} > ${s.heading} ${s.score?.toFixed(2) ?? ""}`);
  console.log(`  grounded=${reply.additional_kwargs.grounded} ${((Date.now() - started) / 1000).toFixed(1)} s`);
}
await closeMcp();
