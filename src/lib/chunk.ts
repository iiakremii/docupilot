import type { Block, Chunk } from "./types";

export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
}

/** Cut text longer than `max` at sentence boundaries, or hard-cut when one sentence is too long. */
export function splitLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let current = "";
  for (const sentence of text.match(/[^.!?\n]+[.!?]*\s*|[.!?\n]+\s*/g) ?? [text]) {
    if (current && current.length + sentence.length > max) {
      out.push(current.trim());
      current = "";
    }
    if (sentence.length > max) {
      for (let i = 0; i < sentence.length; i += max) out.push(sentence.slice(i, i + max).trim());
    } else {
      current += sentence;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out.filter(Boolean);
}

/**
 * Pack paragraphs into chunks without ever crossing a heading or a page, so each
 * chunk has exactly one location to cite. Consecutive chunks of a section share a
 * short overlap, so a fact split between two paragraphs stays retrievable.
 */
export function chunkBlocks(blocks: Block[], { maxChars = 1100, overlapChars = 150 }: ChunkOptions = {}): Chunk[] {
  const chunks: Chunk[] = [];
  let parts: string[] = [];
  let at: Block | null = null;

  const size = () => parts.reduce((n, p) => n + p.length + 2, 0);
  const flush = () => {
    if (at && parts.length) chunks.push({ text: parts.join("\n\n"), page: at.page, heading: at.heading });
  };

  for (const block of blocks) {
    if (!at || at.heading !== block.heading || at.page !== block.page) {
      flush();
      parts = [];
      at = block;
    }
    for (const piece of splitLong(block.text.trim(), maxChars - overlapChars)) {
      if (parts.length && size() + piece.length > maxChars) {
        flush();
        const last = parts[parts.length - 1]!;
        const tail = last.length <= overlapChars ? last : last.slice(-overlapChars).replace(/^\S*\s/, "");
        parts = tail ? [tail] : [];
      }
      parts.push(piece);
    }
  }
  flush();
  return chunks;
}
