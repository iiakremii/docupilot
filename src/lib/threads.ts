import type { DB } from "./db";

export interface Thread {
  id: string;
  title: string;
  updatedAt: string;
}

const ready = new WeakSet<DB>();
function table(db: DB): DB {
  if (!ready.has(db)) {
    db.exec("CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at TEXT NOT NULL)");
    ready.add(db);
  }
  return db;
}

export const isThreadId = (id: unknown): id is string =>
  typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

export const listThreads = (db: DB): Thread[] =>
  table(db).prepare("SELECT id, title, updated_at AS updatedAt FROM threads ORDER BY updated_at DESC LIMIT 50").all() as Thread[];

/** The first message names the conversation; later ones only move it to the top. */
export const touchThread = (db: DB, id: string, message: string): void => {
  table(db)
    .prepare("INSERT INTO threads VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at")
    .run(id, message.replace(/\s+/g, " ").slice(0, 80), new Date().toISOString());
};

export const removeThread = (db: DB, id: string): void => {
  table(db).prepare("DELETE FROM threads WHERE id = ?").run(id);
};
