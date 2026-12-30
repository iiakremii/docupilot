"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentEvent } from "@/lib/agent";
import type { Source } from "@/lib/citations";
import type { Thread } from "@/lib/threads";
import { Answer } from "./Answer";
import { Library } from "./Library";
import { Evidence } from "./Evidence";

export interface Message {
  role: "user" | "assistant";
  text: string;
  sources: Source[];
  steps?: { name: string; detail: string }[];
  grounded?: boolean;
  abstained?: boolean;
  error?: string;
  streaming?: boolean;
}

type StreamEvent =
  | AgentEvent
  | { type: "done"; text: string; sources: Source[]; grounded: boolean; abstained: boolean }
  | { type: "error"; error: string };

const EXAMPLES = [
  "How do I run code after the response has been sent?",
  "Comment protéger une page réservée aux utilisateurs connectés ?",
  "How many documents have turbopack in their name?",
];

function apply(m: Message, e: StreamEvent): Message {
  switch (e.type) {
    case "step":
      return { ...m, steps: [...(m.steps ?? []), { name: e.name, detail: e.detail }] };
    case "sources":
      return { ...m, sources: e.sources };
    case "token":
      return { ...m, text: m.text + e.text };
    case "reset":
      return { ...m, text: "" };
    case "done":
      return { ...m, text: e.text, sources: e.sources, grounded: e.grounded, abstained: e.abstained, streaming: false };
    case "error":
      return { ...m, error: e.error, streaming: false };
  }
}

export default function Home() {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadId, setThreadId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<{ message: number; n: number } | null>(null);
  const [panel, setPanel] = useState<"none" | "library" | "evidence">("none"); // small screens only
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const loadThreads = useCallback(async () => {
    const res = await fetch("/api/threads");
    if (res.ok) setThreads(await res.json());
  }, []);

  useEffect(() => {
    setThreadId(crypto.randomUUID());
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const newThread = useCallback(() => {
    abort.current?.abort();
    setThreadId(crypto.randomUUID());
    setMessages([]);
    setFocus(null);
    setPanel("none");
    box.current?.focus();
  }, []);

  async function openThread(id: string) {
    abort.current?.abort();
    const res = await fetch(`/api/threads/${id}`);
    if (!res.ok) return;
    setThreadId(id);
    setMessages(await res.json());
    setFocus(null);
    setPanel("none");
  }

  async function deleteThread(id: string) {
    if (id === threadId) newThread();
    await fetch(`/api/threads/${id}`, { method: "DELETE" });
    await loadThreads();
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy || !threadId) return;
    const controller = new AbortController();
    abort.current = controller;
    setInput("");
    setBusy(true);
    setFocus(null);
    setMessages((all) => [...all, { role: "user", text: message, sources: [] }, { role: "assistant", text: "", sources: [], streaming: true }]);
    const update = (fn: (m: Message) => Message) => {
      if (!controller.signal.aborted) setMessages((all) => all.map((m, i) => (i === all.length - 1 ? fn(m) : m)));
    };

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId, message }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? "The server did not answer");
      void loadThreads();
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const events = buffer.split("\n\n");
        buffer = events.pop()!;
        for (const e of events) update((m) => apply(m, JSON.parse(e.slice(6)) as StreamEvent));
      }
      update((m) => (m.streaming ? { ...m, streaming: false, error: "The connection was interrupted" } : m));
    } catch (e) {
      update((m) => ({ ...m, streaming: false, error: (e as Error).message }));
    } finally {
      if (abort.current === controller) setBusy(false);
    }
  }

  function stop() {
    abort.current?.abort();
    setBusy(false);
    setMessages((all) => all.map((m) => (m.streaming ? { ...m, streaming: false, error: "Stopped" } : m)));
  }

  // The panel follows the citation last clicked, else the latest answer.
  const shown = focus?.message ?? messages.findLastIndex((m) => m.role === "assistant");
  const sources = messages[shown]?.sources ?? [];

  return (
    <div className="app" data-panel={panel}>
      <Library
        threads={threads}
        activeThread={threadId}
        onNew={newThread}
        onOpen={openThread}
        onDeleteThread={deleteThread}
        onClose={() => setPanel("none")}
      />

      <main className="chat">
        <header className="bar">
          <button className="ghost" onClick={() => setPanel("library")}>Library</button>
          <span>DocuPilot</span>
          <button className="ghost" onClick={() => setPanel("evidence")}>Evidence</button>
        </header>

        <div className="log" aria-live="polite">
          {messages.length === 0 && (
            <section className="welcome">
              <h1>Ask your documents</h1>
              <p>Every answer cites the passages it came from. If the documents do not say, DocuPilot says so.</p>
              <ul>
                {EXAMPLES.map((e) => (
                  <li key={e}>
                    <button onClick={() => send(e)}>{e}</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {messages.map((m, i) =>
            m.role === "user" ? (
              <p key={i} className="question" dir="auto">{m.text}</p>
            ) : (
              <Answer
                key={i}
                message={m}
                focused={focus?.message === i ? focus.n : null}
                onCite={(n) => {
                  setFocus({ message: i, n });
                  setPanel("evidence");
                }}
              />
            ),
          )}
          <div ref={bottom} />
        </div>

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <textarea
            ref={box}
            value={input}
            rows={1}
            maxLength={2000}
            dir="auto"
            placeholder="Ask about your documents"
            aria-label="Your question"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(input);
              }
            }}
          />
          {busy ? (
            <button type="button" onClick={stop}>Stop</button>
          ) : (
            <button type="submit" disabled={!input.trim()}>Ask</button>
          )}
        </form>
      </main>

      <Evidence sources={sources} focused={focus?.n ?? null} onClose={() => setPanel("none")} />
    </div>
  );
}
