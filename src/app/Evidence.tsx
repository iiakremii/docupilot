"use client";

import { useEffect, useRef } from "react";
import type { Source } from "@/lib/citations";

interface Props {
  sources: Source[];
  focused: number | null;
  onClose: () => void;
}

export function Evidence({ sources, focused, onClose }: Props) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused !== null) list.current?.querySelector(`[data-n="${focused}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focused, sources]);

  return (
    <aside className="evidence">
      <header>
        <h2>Evidence</h2>
        <button className="ghost close" onClick={onClose}>Close</button>
      </header>
      <div className="scroll" ref={list}>
        {sources.length === 0 && <p className="empty">The passages behind an answer appear here.</p>}
        {sources.map((s) => (
          <section key={s.n} className="source" data-n={s.n} data-focused={focused === s.n}>
            <h3>
              <span className="num">{s.n}</span>
              <span className="name">{s.title}</span>
            </h3>
            <p className="where">
              {[s.kind === "tool" ? "tool result" : s.heading, s.page && `page ${s.page}`, s.score !== null && `relevance ${s.score.toFixed(2)}`]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <pre dir="auto">{s.text}</pre>
          </section>
        ))}
      </div>
    </aside>
  );
}
