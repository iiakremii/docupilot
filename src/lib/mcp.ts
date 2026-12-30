import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { dbPath, getDb } from "./db";
import type { ToolSpec } from "./llm";

export interface ToolResult {
  isError: boolean;
  text: string;
  data: Record<string, unknown> | null;
}

export interface Toolbox {
  list(): Promise<ToolSpec[]>;
  call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
}

const binary = () =>
  process.env.MCP_BIN || path.join(/* turbopackIgnore: true */ process.cwd(), "bin", process.platform === "win32" ? "docupilot-mcp.exe" : "docupilot-mcp");

const globals = globalThis as unknown as { __docupilotMcp?: Promise<Client> };

/** One Go process per app, started on first use and restarted if it dies. */
function client(): Promise<Client> {
  if (!globals.__docupilotMcp) {
    const reset = () => (globals.__docupilotMcp = undefined);
    globals.__docupilotMcp = (async () => {
      if (!fs.existsSync(/* turbopackIgnore: true */ binary())) throw new Error(`MCP server not found at ${binary()}. Run: npm run build:mcp`);
      getDb(); // the Go side opens the file read-only, so it must exist first
      const c = new Client({ name: "docupilot", version: "0.1.0" });
      c.onclose = reset;
      await c.connect(new StdioClientTransport({ command: binary(), args: ["-db", dbPath()], stderr: "inherit" }));
      return c;
    })();
    globals.__docupilotMcp.catch(reset);
  }
  return globals.__docupilotMcp;
}

export const mcpToolbox: Toolbox = {
  async list() {
    const { tools } = await (await client()).listTools();
    return tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description ?? "", parameters: t.inputSchema as Record<string, unknown> },
    }));
  },
  async call(name, args) {
    const res = await (await client()).callTool({ name, arguments: args }, undefined, { timeout: 15_000 });
    const content = (res.content ?? []) as { type: string; text?: string }[];
    return {
      isError: res.isError === true,
      text: content.map((c) => c.text ?? "").join("\n"),
      data: (res.structuredContent as Record<string, unknown> | undefined) ?? null,
    };
  },
};

export async function closeMcp(): Promise<void> {
  const c = await globals.__docupilotMcp?.catch(() => undefined);
  await c?.close();
}
