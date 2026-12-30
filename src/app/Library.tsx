"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Thread } from "@/lib/threads";
import type { DocumentInfo } from "@/lib/types";

interface Props {
  threads: Thread[];
  activeThread: string;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDeleteThread: (id: string) => void;
  onClose: () => void;
}

export function Library({ threads, activeThread, onNew, onOpen, onDeleteThread, onClose }: Props) {
  const [docs, setDocs] = useState<DocumentInfo[] | null>(null);
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<{ text: string; bad?: boolean } | null>(null);
  const [uploading, setUploading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/documents").catch(() => null);
    if (res?.ok) setDocs(await res.json());
    else setStatus({ text: "Could not load the documents", bad: true });
  }, []);
  useEffect(() => void load(), [load]);

  async function upload(files: File[]) {
    setUploading(true);
    const failed: string[] = [];
    for (const file of files) {
      setStatus({ text: `Indexing ${file.name}` });
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/documents", { method: "POST", body }).catch(() => null);
      if (!res?.ok) failed.push(`${file.name}: ${(await res?.json().catch(() => null))?.error ?? "upload failed"}`);
      await load();
    }
    setUploading(false);
    setStatus(failed.length ? { text: failed.join("\n"), bad: true } : { text: "Indexed" });
  }

  async function remove(doc: DocumentInfo) {
    if (!window.confirm(`Remove "${doc.name}" from the library?`)) return;
    const res = await fetch(`/api/documents/${doc.id}`, { method: "DELETE" }).catch(() => null);
    setStatus(res?.ok ? null : { text: `Could not remove ${doc.name}`, bad: true });
    await load();
  }

  const shown = (docs ?? []).filter((d) => d.name.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <nav className="library">
      <header>
        <strong className="brand">DocuPilot</strong>
        <button className="ghost close" onClick={onClose}>Close</button>
      </header>

      <section className="threads">
        <div className="row">
          <h2>Conversations</h2>
          <button className="ghost" onClick={onNew}>New</button>
        </div>
        <ul>
          {threads.map((t) => (
            <li key={t.id} data-active={t.id === activeThread}>
              <button className="item" onClick={() => onOpen(t.id)} title={t.title}>{t.title}</button>
              <button className="x" aria-label={`Delete conversation ${t.title}`} onClick={() => onDeleteThread(t.id)}>×</button>
            </li>
          ))}
          {threads.length === 0 && <li className="empty">None yet</li>}
        </ul>
      </section>

      <section
        className="docs"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!uploading) void upload([...e.dataTransfer.files]);
        }}
      >
        <div className="row">
          <h2>Documents {docs && <span className="count">{docs.length}</span>}</h2>
          <button className="ghost" disabled={uploading} onClick={() => picker.current?.click()}>Add</button>
        </div>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept=".pdf,.docx,.md,.mdx,.txt"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            if (files.length) void upload(files);
          }}
        />
        {docs && docs.length > 8 && (
          <input className="filter" value={filter} placeholder="Filter by name" aria-label="Filter documents" onChange={(e) => setFilter(e.target.value)} />
        )}
        {status && <p className={status.bad ? "status bad" : "status"} role="status">{status.text}</p>}
        <ul>
          {shown.map((d) => (
            <li key={d.id}>
              <span className="item" title={d.name}>
                {d.name.split("/").at(-1)} <small>{d.name.split("/").slice(0, -1).join("/")}</small>
              </span>
              <button className="x" aria-label={`Remove ${d.name}`} onClick={() => remove(d)}>×</button>
            </li>
          ))}
          {docs?.length === 0 && <li className="empty">Add PDF, Word, Markdown or text files</li>}
        </ul>
      </section>
    </nav>
  );
}
