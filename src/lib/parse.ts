import path from "node:path";
import type { Block } from "./types";

export const SUPPORTED = [".pdf", ".docx", ".md", ".mdx", ".txt"];

/** Markdown or plain text: paragraphs under a "Guide > Section" heading trail. Code fences stay whole. */
export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  const trail: string[] = [];
  let buffer: string[] = [];
  let fence: string | null = null;

  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) blocks.push({ text, page: null, heading: trail.filter(Boolean).join(" > ") });
    buffer = [];
  };

  let body = source.replace(/\r\n?/g, "\n").replace(/^﻿/, "");
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(body);
  if (front) {
    body = body.slice(front[0].length);
    const title = /^title:\s*(.+)$/m.exec(front[1]!)?.[1];
    const description = /^description:\s*(.+)$/m.exec(front[1]!)?.[1];
    if (title) trail[0] = title.trim().replace(/^["']|["']$/g, "");
    if (description) {
      buffer.push(description);
      flush();
    }
  }

  for (const line of body.split("\n")) {
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (line.trim().startsWith(fence)) fence = null;
      buffer.push(line);
      continue;
    }
    const heading = fence ? null : /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1]!.length - 1;
      trail.length = Math.min(trail.length, level);
      trail[level] = heading[2]!.replace(/[`*]/g, "");
    } else if (!fence && line.trim() === "") {
      flush();
    } else {
      buffer.push(line);
    }
  }
  flush();
  return blocks;
}

async function parsePdf(data: Uint8Array): Promise<Block[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const { text } = await extractText(await getDocumentProxy(data), { mergePages: false });
  return text.flatMap((page, i) =>
    page
      .split(/\n\s*\n/)
      .map((t) => ({ text: t.trim(), page: i + 1, heading: "" }))
      .filter((b) => b.text),
  );
}

async function parseDocx(data: Uint8Array): Promise<Block[]> {
  const mammoth = (await import("mammoth")).default;
  const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(data) });
  // mammoth emits semantic HTML; keep headings as markdown so the heading trail survives.
  const markdown = value
    .replace(/<h([1-6])[^>]*>(.*?)<\/h\1>/gs, (_, n, t) => `\n\n${"#".repeat(Number(n))} ${t}\n\n`)
    .replace(/<li[^>]*>/g, "\n- ")
    .replace(/<\/(p|ul|ol|tr|table)>/g, "\n\n")
    .replace(/<\/t[dh]>/g, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  return parseMarkdown(markdown);
}

export async function parseDocument(name: string, data: Uint8Array): Promise<Block[]> {
  switch (path.extname(name).toLowerCase()) {
    case ".pdf":
      return parsePdf(data);
    case ".docx":
      return parseDocx(data);
    case ".md":
    case ".mdx":
    case ".txt":
      return parseMarkdown(new TextDecoder().decode(data));
    default:
      throw new Error(`Unsupported file type: ${name}. Supported: ${SUPPORTED.join(", ")}`);
  }
}
