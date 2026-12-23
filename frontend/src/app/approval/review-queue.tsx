"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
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
}: {
  title: string;
  items: QueueItem[];
}) {
  const id = useId();
  // Polling can prepend new items while a reviewer is editing a draft.
  const [selected, setSelected] = useState(items[0]?.id);
  if (items.length && !items.some((item) => item.id === selected)) {
    setSelected(items[0].id);
  }
  return (
    <div className={styles.queue}>
      <section className={`card ${styles.selector}`}>
        <h2>
          {title} · {items.length}
        </h2>
        <div className={styles.list}>
          {items.map((item) => (
            <button
              className={styles.option}
              type="button"
              key={item.id}
              aria-controls={`${id}-${item.id}`}
              aria-pressed={item.id === selected}
              onClick={() => setSelected(item.id)}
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
        </div>
      </section>
      {/* Keep each draft mounted when switching conversations or articles. */}
      {items.map((item) => (
        <div
          key={item.id}
          id={`${id}-${item.id}`}
          hidden={item.id !== selected}
          className={styles.detail}
        >
          {item.detail}
        </div>
      ))}
    </div>
  );
}
