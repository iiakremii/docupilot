"use client";

import Markdown from "react-markdown";
import type { Message } from "./page";

/** [2] becomes a link the renderer turns into a citation button. Code is left alone. */
const linkCitations = (text: string) =>
  text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : part.replace(/\[(\d+)\](?!\()/g, "[$1](#cite-$1)")))
    .join("");

interface Props {
  message: Message;
  focused: number | null;
  onCite: (n: number) => void;
}

export function Answer({ message: m, focused, onCite }: Props) {
  const steps = m.steps ?? [];
  const current = steps.at(-1);
  return (
    <article className="answer">
      {steps.length > 0 && (
        <details className="trace">
          <summary>{m.streaming && current ? current.detail : `${steps.length} steps`}</summary>
          <ol>
            {steps.map((s, i) => (
              <li key={i}>
                <b>{s.name}</b> {s.detail}
              </li>
            ))}
          </ol>
        </details>
      )}
      {m.streaming && !m.text && <p className="thinking">{current ? "Working" : "Starting"}</p>}
      <div className="prose" dir="auto">
        <Markdown
          // No images: a document could otherwise make the answer load a tracking URL.
          disallowedElements={["img"]}
          components={{
            a: ({ href, children }) => {
              const n = /^#cite-(\d+)$/.exec(href ?? "")?.[1];
              if (!n) return <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>;
              return (
                <button className="cite" aria-pressed={focused === Number(n)} aria-label={`Show source ${n}`} onClick={() => onCite(Number(n))}>
                  {n}
                </button>
              );
            },
          }}
        >
          {linkCitations(m.text)}
        </Markdown>
      </div>
      {m.error && <p className="notice bad" role="alert">{m.error}</p>}
      {!m.streaming && !m.error && m.abstained && <p className="notice">No passage was relevant enough to answer from.</p>}
      {!m.streaming && !m.error && m.grounded === false && (
        <p className="notice bad">This answer cites no source. Check it before relying on it.</p>
      )}
    </article>
  );
}
