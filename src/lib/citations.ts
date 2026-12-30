/** One numbered piece of evidence the answer may cite as [n]. */
export interface Source {
  n: number;
  kind: "passage" | "tool";
  title: string;
  heading: string;
  page: number | null;
  text: string;
  chunkId: number | null;
  score: number | null;
}

const CITATION = /\[(\d+(?:\s*[,;]\s*\d+)*)\]/g;

/**
 * Keep only citations that point at evidence the model was really given.
 * Returns the cleaned text and the cited numbers in order of appearance.
 * Code is left alone: `items[0]` is an index, not a citation.
 */
export function checkCitations(answer: string, available: number): { text: string; cited: number[]; invalid: number[] } {
  const cited = new Set<number>();
  const invalid = new Set<number>();
  const clean = (prose: string) =>
    prose.replace(CITATION, (_, list: string) => {
      const numbers = [...new Set(list.split(/[,;]/).map((s) => Number(s.trim())))];
      const valid = numbers.filter((n) => n >= 1 && n <= available);
      valid.forEach((n) => cited.add(n));
      numbers.filter((n) => !valid.includes(n)).forEach((n) => invalid.add(n));
      return valid.map((n) => `[${n}]`).join("");
    })
      .replace(/(\[\d+\])(?:\s*\1)+/g, "$1")
      .replace(/[ \t]+([.,;:!?])(?=\s|$)/g, "$1");
  const text = answer
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : clean(part)))
    .join("")
    .replace(/^(\s*(?:[-*]\s+)?)(?:\[\d+\]\s*)+(?=.*\[\d+\])/gm, "$1") // "[1] Fact. [1]" -> "Fact. [1]"
    .trim();
  return { text, cited: [...cited], invalid: [...invalid] };
}

/** Number the cited sources 1, 2, 3 in order of appearance, in the text and in the list. */
export function renumber(text: string, cited: number[], sources: Source[]): { text: string; sources: Source[] } {
  const next = new Map(cited.map((n, i) => [n, i + 1]));
  const prose = (part: string) => part.replace(/\[(\d+)\]/g, (whole, n) => (next.has(Number(n)) ? `[${next.get(Number(n))}]` : whole));
  return {
    text: text
      .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
      .map((part, i) => (i % 2 ? part : prose(part)))
      .join(""),
    sources: cited.map((n, i) => ({ ...sources.find((s) => s.n === n)!, n: i + 1 })),
  };
}

export type Lang = "en" | "fr" | "ar";

export function detectLanguage(text: string): Lang {
  if (/\p{Script=Arabic}/u.test(text)) return "ar";
  const words = text.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  const french = new Set(["le", "la", "les", "des", "du", "une", "un", "est", "que", "qui", "quel", "quelle", "quels", "quelles", "comment", "combien", "pourquoi", "dans", "pour", "avec", "sont", "puis", "peut", "je", "quoi", "où", "et", "au", "aux"]);
  const hits = words.filter((w) => french.has(w)).length;
  return hits >= 2 && hits / words.length >= 0.15 ? "fr" : "en";
}

export const ABSTAIN: Record<Lang, string> = {
  en: "I could not find this in the documents.",
  fr: "Je n'ai pas trouvé cette information dans les documents.",
  ar: "لم أجد هذه المعلومة في المستندات.",
};

/** An abstention phrase with nothing substantial around it. */
export const isAbstention = (answer: string) =>
  Object.values(ABSTAIN).some((a) => answer.includes(a.slice(0, -1)) && answer.length < a.length + 80);
