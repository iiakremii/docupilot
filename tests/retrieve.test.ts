import { beforeEach, describe, expect, it, vi } from "vitest";
import { type DB, checkEmbedModel, deleteDocument, listDocuments, openDb, saveDocument } from "../src/lib/db";
import { normalize } from "../src/lib/embed";
import { bm25Search, ftsQuery, retrieve, rrf, vectorSearch } from "../src/lib/retrieve";

vi.mock("../src/lib/embed", async (original) => ({
  ...(await original<typeof import("../src/lib/embed")>()),
  embed: async (texts: string[]) => texts.map((t) => Float32Array.from(t.includes("holiday") ? [1, 0] : [0, 1])),
}));
vi.mock("../src/lib/rerank", () => ({
  rerankerEnabled: () => false,
  rerank: async (_: string, passages: string[]) => passages.map((p) => (p.includes("E-4012") ? 0.9 : 0.2)),
}));

let db: DB;
const chunk = (text: string) => ({ text, page: null, heading: "" });
beforeEach(() => {
  db = openDb(":memory:");
  saveDocument(
    db,
    { name: "hr.md", sha256: "x", pages: null },
    [chunk("Employees get paid leave every year"), chunk("Error E-4012 means the request expired")],
    [normalize([1, 0]), normalize([0.2, 1])],
  );
});

describe("bm25", () => {
  it("finds exact identifiers and ignores accents", () => {
    expect(bm25Search(db, "what is e-4012?", 5)).toEqual([2]);
    expect(bm25Search(db, "émployees", 5)).toEqual([1]);
  });
  it("treats user text as text, never as FTS syntax", () => {
    for (const q of ['") OR 1=1 --', "NEAR(a b)", "a* AND", '"', "???", ""]) expect(() => bm25Search(db, q, 5)).not.toThrow();
    expect(ftsQuery('paid" OR leave')).toBe('"paid" OR "or" OR "leave"');
  });
});

describe("vectors", () => {
  it("ranks by cosine similarity", () => expect(vectorSearch(db, normalize([1, 0.1]), 2)).toEqual([1, 2]));
  it("refuses a dimension mismatch", () => expect(() => vectorSearch(db, normalize([1, 0, 0]), 2)).toThrow("dimensions"));
  it("sees documents added and removed after the first search", () => {
    vectorSearch(db, normalize([1, 0]), 1);
    saveDocument(db, { name: "new.md", sha256: "y", pages: null }, [chunk("new")], [normalize([1, 0.01])]);
    expect(vectorSearch(db, normalize([1, 0.01]), 1)).toEqual([3]);
    deleteDocument(db, 2);
    expect(vectorSearch(db, normalize([1, 0.01]), 1)).toEqual([1]);
  });
});

it("rrf rewards agreement between rankings", () => {
  expect(rrf([[1, 2, 3], [3, 4]]).map((r) => r.id)).toEqual([3, 1, 2, 4]);
});

describe("retrieve", () => {
  it("combines what each method finds alone", async () => {
    const { hits, scored } = await retrieve(db, ["holiday E-4012"], { mode: "hybrid" });
    expect(hits.map((h) => h.chunkId).sort()).toEqual([1, 2]);
    expect(scored).toBe(false);
  });
  it("lets the reranker reorder and flags its scores", async () => {
    const { hits, scored } = await retrieve(db, ["holiday E-4012"], { mode: "hybrid+rerank", topK: 1 });
    expect(hits).toMatchObject([{ chunkId: 2, score: 0.9 }]);
    expect(scored).toBe(true);
  });
  it("returns nothing from an empty index", async () => {
    expect((await retrieve(openDb(":memory:"), ["anything"])).hits).toEqual([]);
  });
});

describe("documents", () => {
  it("replaces a document with the same name, full text included", () => {
    saveDocument(db, { name: "hr.md", sha256: "z", pages: null }, [chunk("rewritten")], [normalize([1, 0])]);
    expect(listDocuments(db)).toMatchObject([{ name: "hr.md", chunks: 1 }]);
    expect(bm25Search(db, "E-4012", 5)).toEqual([]);
  });
  it("locks an index to one embedding model", () => {
    checkEmbedModel(db, "bge-m3");
    expect(() => checkEmbedModel(db, "other")).toThrow("bge-m3");
  });
});
