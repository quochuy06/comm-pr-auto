"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { searchKey } from "@/lib/presentation";
import styles from "./review.module.css";

interface QueueItem {
  id: string;
  title: string;
  subtitle: string;
  icon: ReactNode;
  detail: ReactNode;
}

export function ReviewQueue({
  title,
  items,
  summary,
}: {
  title: string;
  items: QueueItem[];
  summary?: (select: (id: string) => void) => ReactNode;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const search = searchKey(query);
  const matches = search
    ? items.filter((item) =>
        searchKey(item.title + " " + item.subtitle).includes(search),
      )
    : items;
  // Preserve a draft across polling or searches. Avoid mounting every form on first load.
  const [selected, setSelected] = useState(items[0]?.id);
  const [visited, setVisited] = useState(() => new Set([selected]));
  const current = matches.find((item) => item.id === selected) ?? matches[0];
  if (current && !visited.has(current.id)) {
    setVisited(
      new Set(
        items
          .filter((item) => item.id === current.id || visited.has(item.id))
          .map((item) => item.id),
      ),
    );
  }
  if (current && current.id !== selected) setSelected(current.id);

  function choose(key: string, fromSummary = false) {
    if (fromSummary) setQuery("");
    setSelected(key);
    requestAnimationFrame(() => {
      const panel = document.getElementById(`${id}-${key}`);
      if (!panel || panel.hidden) return;
      const top = panel.getBoundingClientRect().top;
      if (fromSummary || top < 68 || top > window.innerHeight / 2) {
        panel.scrollIntoView({ block: "start" });
        panel.focus({ preventScroll: true });
      }
    });
  }

  return (
    <>
      {summary?.((key) => choose(key, true))}
      <div className={styles.queue}>
        <section className={`card ${styles.selector}`}>
          <h2>
            {title} · {items.length}
          </h2>
          {(items.length > 5 || query) && (
            <input
              type="search"
              aria-label={`Tìm trong ${title.toLowerCase()}`}
              placeholder="Tìm theo nội dung…"
              className={styles.search}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          )}
          <div className={styles.list}>
            {matches.map((item) => (
              <button
                className={styles.option}
                type="button"
                key={item.id}
                aria-controls={`${id}-${item.id}`}
                aria-pressed={item.id === current?.id}
                onClick={() => choose(item.id)}
              >
                <span className={styles.thumbnail} aria-hidden="true">
                  {item.icon}
                </span>
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.subtitle}</small>
                </span>
                <ChevronRight size={17} aria-hidden="true" />
              </button>
            ))}
            {!matches.length && (
              <p role="status" className="hint">
                Không có kết quả phù hợp.
              </p>
            )}
          </div>
        </section>
        {items.map((item) => (
          <div
            key={item.id}
            id={`${id}-${item.id}`}
            tabIndex={-1}
            hidden={item.id !== current?.id}
            className={styles.detail}
          >
            {visited.has(item.id) && item.detail}
          </div>
        ))}
      </div>
    </>
  );
}
