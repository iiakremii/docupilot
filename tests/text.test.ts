import { describe, expect, it } from "vitest";
import { chunkBlocks, splitLong } from "../src/lib/chunk";
import { checkCitations, detectLanguage, isAbstention, renumber, type Source } from "../src/lib/citations";
import { sameOrigin } from "../src/lib/http";
import { parseDocument, parseMarkdown } from "../src/lib/parse";
import { isSmallTalk, keepsMeaning, refersBack } from "../src/lib/question";
import { isThreadId } from "../src/lib/threads";

describe("parseMarkdown", () => {
  it("tracks the heading trail and reads front matter", () => {
    const blocks = parseMarkdown("---\ntitle: Guide\ndescription: About leave.\n---\nIntro\n\n## Days\n\nText\n\n### Half\n\nMore\n\n## Other\n\nEnd");
    expect(blocks.map((b) => [b.heading, b.text])).toEqual([
      ["Guide", "About leave."],
      ["Guide", "Intro"],
      ["Guide > Days", "Text"],
      ["Guide > Days > Half", "More"],
      ["Guide > Other", "End"],
    ]);
  });

  it("does not split or read headings inside code fences", () => {
    const blocks = parseMarkdown("# A\n\n```sh\n# not a heading\n\nnpm i\n```\n");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.heading).toBe("A");
    expect(blocks[0]!.text).toContain("# not a heading\n\nnpm i");
  });

  it("handles Windows line endings and a byte order mark", () => {
    expect(parseMarkdown("﻿# T\r\n\r\nBody\r\n")).toEqual([{ text: "Body", page: null, heading: "T" }]);
  });

  it("refuses unknown file types", async () => {
    await expect(parseDocument("a.exe", new Uint8Array())).rejects.toThrow("Unsupported");
  });
});

describe("chunkBlocks", () => {
  const block = (text: string, heading = "H", page: number | null = null) => ({ text, heading, page });

  it("never mixes headings or pages", () => {
    const chunks = chunkBlocks([block("a", "H1"), block("b", "H2"), block("c", "H2", 2)]);
    expect(chunks.map((c) => c.text)).toEqual(["a", "b", "c"]);
  });

  it("respects the limit, overlaps, and loses no text", () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => block(`Paragraph ${i} ${"word ".repeat(30)}end${i}.`));
    const chunks = chunkBlocks(paragraphs, { maxChars: 500, overlapChars: 60 });
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(500);
    for (let i = 0; i < 12; i++) expect(chunks.some((c) => c.text.includes(`end${i}.`))).toBe(true);
    const tail = chunks[0]!.text.slice(-30);
    expect(chunks[1]!.text).toContain(tail);
  });

  it("splits oversized text, even without punctuation", () => {
    expect(splitLong("x".repeat(250), 100).map((s) => s.length)).toEqual([100, 100, 50]);
    expect(splitLong("One. Two. Three.", 10).join(" ")).toBe("One. Two. Three.");
  });

  it("returns nothing for nothing", () => expect(chunkBlocks([])).toEqual([]));
});

describe("checkCitations", () => {
  it("removes citations to evidence that does not exist", () => {
    expect(checkCitations("True [1]. Invented [7].", 2)).toEqual({ text: "True [1]. Invented.", cited: [1], invalid: [7] });
  });
  it("normalises lists and repeats", () => {
    expect(checkCitations("A [1, 2]. B [2][2].", 3).text).toBe("A [1][2]. B [2].");
  });
  it("leaves code alone", () => {
    const r = checkCitations("Use `items[9]` [1].\n```js\na[5] ;\n```", 1);
    expect(r.text).toContain("`items[9]`");
    expect(r.text).toContain("a[5] ;");
    expect(r).toMatchObject({ cited: [1], invalid: [] });
  });
  it("drops a leading citation when the line is cited anyway", () => {
    expect(checkCitations("[1] A fact. [1]", 1).text).toBe("A fact. [1]");
  });
});

it("renumbers cited sources in order of appearance, outside code", () => {
  const source = (n: number) => ({ n, title: `doc${n}` }) as Source;
  const r = renumber("B [3]. A [1]. `x[3]`", [3, 1], [source(1), source(2), source(3)]);
  expect(r.text).toBe("B [1]. A [2]. `x[3]`");
  expect(r.sources).toMatchObject([{ n: 1, title: "doc3" }, { n: 2, title: "doc1" }]);
});

it("recognises abstentions but not answers that quote one", () => {
  expect(isAbstention("I could not find this in the documents. [1]")).toBe(true);
  expect(isAbstention(`I could not find this in the documents. ${"However, here is a long answer. ".repeat(5)}`)).toBe(false);
});

it("detects the language of a question", () => {
  expect(detectLanguage("How do I cache a page?")).toBe("en");
  expect(detectLanguage("Comment protéger une page ?")).toBe("fr");
  expect(detectLanguage("Comment limiter la taille des fichiers ?")).toBe("fr");
  expect(detectLanguage("كيف أحمي الصفحة؟")).toBe("ar");
});

describe("questions", () => {
  it("only lets real small talk skip the evidence", () => {
    for (const m of ["hello", "Thanks a lot!", "merci beaucoup", "ok great"]) expect(isSmallTalk(m)).toBe(true);
    for (const m of ["hello, how do I cache a page?", "How many documents do you have?", ""]) expect(isSmallTalk(m)).toBe(false);
  });
  it("spots follow-ups", () => {
    expect(refersBack("And how is that different from updateTag?")).toBe(true);
    expect(refersBack("What does the revalidateTag function do exactly?")).toBe(false);
  });
  it("rejects a rewrite that forgot the question", () => {
    const fr = "Comment protéger une Server Action contre les utilisateurs non autorisés ?";
    expect(keepsMeaning(fr, "How is that different from updateTag?")).toBe(false);
    expect(keepsMeaning("And how is that different from updateTag?", "How is revalidateTag different from updateTag?")).toBe(true);
  });
});

it("accepts only same-origin browser requests", () => {
  const req = (headers: Record<string, string>) => new Request("http://localhost:3000/api", { headers });
  expect(sameOrigin(req({ origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(true);
  expect(sameOrigin(req({ origin: "https://evil.example", host: "localhost:3000" }))).toBe(false);
  expect(sameOrigin(req({ origin: "null", host: "localhost:3000" }))).toBe(false);
  expect(sameOrigin(req({ "sec-fetch-site": "cross-site" }))).toBe(false);
  expect(sameOrigin(req({}))).toBe(true);
});

it("validates conversation ids", () => {
  expect(isThreadId("3f2504e0-4f89-41d3-9a0c-0305e82c3301")).toBe(true);
  expect(isThreadId("../../etc")).toBe(false);
});
