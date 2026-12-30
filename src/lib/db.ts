import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config";
import type { Chunk, DocumentInfo, Passage } from "./types";

export type DB = Database.Database;

export const dbPath = () => path.join(config.dataDir, "docupilot.db");

export function openDb(file = dbPath()): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS documents(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      sha256 TEXT NOT NULL,
      pages INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS chunks(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      ord INTEGER NOT NULL,
      page INTEGER,
      heading TEXT NOT NULL,
      text TEXT NOT NULL,
      embedding BLOB NOT NULL,
      UNIQUE(doc_id, ord)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
      heading, text, content='chunks', content_rowid='id', tokenize="unicode61 remove_diacritics 2"
    );
    CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
      INSERT INTO chunks_fts(rowid, heading, text) VALUES (new.id, new.heading, new.text);
    END;
    CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
      INSERT INTO chunks_fts(chunks_fts, rowid, heading, text) VALUES ('delete', old.id, old.heading, old.text);
    END;
  `);
  return db;
}

// Survives Next.js hot reloads, which re-evaluate this module.
const globals = globalThis as unknown as { __docupilotDb?: DB };
export const getDb = (): DB => (globals.__docupilotDb ??= openDb());

export function revision(db: DB): string {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'revision'").get() as { value: string } | undefined;
  return row?.value ?? "0";
}

const bumpRevision = (db: DB) =>
  db.prepare("INSERT INTO meta VALUES('revision', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1").run();

/** Vectors from different embedding models are not comparable, so an index is locked to one. */
export function checkEmbedModel(db: DB, model: string): void {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'embed_model'").get() as { value: string } | undefined;
  if (!row) db.prepare("INSERT INTO meta VALUES('embed_model', ?)").run(model);
  else if (row.value !== model)
    throw new Error(`Index was built with "${row.value}", not "${model}". Delete the data folder and re-ingest.`);
}

export const findBySha = (db: DB, name: string, sha: string) =>
  db.prepare("SELECT id FROM documents WHERE name = ? AND sha256 = ?").get(name, sha) as { id: number } | undefined;

export function saveDocument(
  db: DB,
  doc: { name: string; sha256: string; pages: number | null },
  chunks: Chunk[],
  vectors: Float32Array[],
): number {
  if (chunks.length !== vectors.length) throw new Error("One vector per chunk required");
  return db.transaction(() => {
    db.prepare("DELETE FROM documents WHERE name = ?").run(doc.name);
    const { lastInsertRowid } = db
      .prepare("INSERT INTO documents(name, sha256, pages) VALUES (?, ?, ?)")
      .run(doc.name, doc.sha256, doc.pages);
    const insert = db.prepare("INSERT INTO chunks(doc_id, ord, page, heading, text, embedding) VALUES (?, ?, ?, ?, ?, ?)");
    chunks.forEach((c, i) => {
      const v = vectors[i]!;
      insert.run(lastInsertRowid, i, c.page, c.heading, c.text, Buffer.from(v.buffer, v.byteOffset, v.byteLength));
    });
    bumpRevision(db);
    return Number(lastInsertRowid);
  })();
}

export function deleteDocument(db: DB, id: number): boolean {
  return db.transaction(() => {
    const changed = db.prepare("DELETE FROM documents WHERE id = ?").run(id).changes > 0;
    if (changed) bumpRevision(db);
    return changed;
  })();
}

export const listDocuments = (db: DB): DocumentInfo[] =>
  db
    .prepare(
      `SELECT d.id, d.name, d.pages, d.created_at AS createdAt, count(c.id) AS chunks
       FROM documents d LEFT JOIN chunks c ON c.doc_id = d.id GROUP BY d.id ORDER BY d.name`,
    )
    .all() as DocumentInfo[];

export function getPassages(db: DB, ids: number[]): Map<number, Passage> {
  if (!ids.length) return new Map();
  const rows = db
    .prepare(
      `SELECT c.id AS chunkId, c.doc_id AS docId, d.name AS docName, c.ord, c.page, c.heading, c.text
       FROM chunks c JOIN documents d ON d.id = c.doc_id WHERE c.id IN (${ids.map(() => "?").join(",")})`,
    )
    .all(...ids) as Passage[];
  return new Map(rows.map((r) => [r.chunkId, r]));
}
