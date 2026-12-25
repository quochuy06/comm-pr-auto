"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { searchKey } from "@/lib/presentation";
import type { Post } from "@/lib/types";
import { label as statusLabel } from "./ui";
import styles from "./post-picker.module.css";

type Article = Pick<Post, "id" | "topic"> &
  Partial<
    Pick<Post, "headline" | "content" | "createdAt" | "status" | "campaign">
  > & {
    publishedAt?: string | null;
  };

type Props = {
  posts: Article[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
};

const dateFormat = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function describe(post: Article) {
  const text = post.content?.trim();
  const headline = post.headline?.trim();
  const title = headline || text || post.topic || "Bài viết chưa có tiêu đề";
  const excerpt = text?.startsWith(title)
    ? text.slice(title.length).trim()
    : text;
  const date = Date.parse(post.publishedAt || post.createdAt || "");
  const detail = [
    post.status && statusLabel(post.status),
    Number.isFinite(date) && dateFormat.format(date),
    post.campaign?.name,
  ]
    .filter(Boolean)
    .join(" · ");
  const keywords = searchKey([headline, text, post.topic, detail].join(" "));
  return {
    id: post.id,
    title: title.replace(/\s+/g, " "),
    excerpt: excerpt?.slice(0, 160),
    detail,
    keywords,
  };
}

export function PostPicker({
  posts,
  value,
  onChange,
  label,
  placeholder = "Chọn một bài viết",
  disabled,
  required,
  id,
  name,
}: Props) {
  const uid = useId();
  const inputId = id ?? uid;
  const listId = `${uid}-posts`;
  const input = useRef<HTMLInputElement>(null);
  const activeRow = useRef<HTMLLIElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [cursor, setCursor] = useState("");
  const open = !disabled && query !== null;
  const rows = useMemo(() => posts.map(describe), [posts]);
  const selected = rows.find((item) => item.id === value);
  const search = searchKey(query ?? "").trim();
  const matches = search
    ? rows.filter((item) => item.keywords.includes(search))
    : rows;
  const activeIndex = Math.max(
    0,
    matches.findIndex((item) => item.id === cursor),
  );
  const active = matches[activeIndex];

  useEffect(() => {
    if (open) activeRow.current?.scrollIntoView({ block: "nearest" });
  }, [open, active?.id]);

  function show() {
    if (open) return;
    setCursor(value);
    setQuery("");
  }

  function choose(next: string) {
    onChange(next);
    setQuery(null);
  }

  return (
    <div className={`field ${styles.picker}`}>
      <label htmlFor={inputId}>{label}</label>
      {name && (
        <input type="hidden" name={name} value={value} disabled={disabled} />
      )}
      <div className={styles.control}>
        <Search size={17} aria-hidden />
        <input
          id={inputId}
          ref={input}
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={open}
          aria-activedescendant={
            open && active ? `${uid}-row-${activeIndex}` : undefined
          }
          required={required}
          disabled={disabled}
          value={open ? query : (selected?.title ?? "")}
          placeholder={open ? "Tìm theo tiêu đề hoặc nội dung" : placeholder}
          onFocus={show}
          onClick={show}
          onBlur={() => setQuery(null)}
          onChange={(event) => {
            setCursor("");
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) return show();
              const step = event.key === "ArrowDown" ? 1 : -1;
              const next =
                matches[(activeIndex + step + matches.length) % matches.length];
              if (next) setCursor(next.id);
            } else if (open && event.key === "Enter") {
              event.preventDefault();
              if (active) choose(active.id);
            } else if (open && event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setQuery(null);
            }
          }}
        />
        {value && !required && !disabled ? (
          <button
            type="button"
            aria-label="Bỏ chọn bài viết"
            onClick={() => {
              input.current?.focus();
              choose("");
            }}
          >
            <X size={17} aria-hidden />
          </button>
        ) : (
          <ChevronDown size={17} aria-hidden />
        )}
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label={label}
        className={styles.options}
        hidden={!open}
        onMouseDown={(event) => event.preventDefault()}
      >
        {open &&
          matches.map((item, index) => (
            <li
              key={item.id}
              id={`${uid}-row-${index}`}
              ref={index === activeIndex ? activeRow : undefined}
              role="option"
              aria-selected={item.id === value}
              className={index === activeIndex ? styles.active : undefined}
              onClick={() => choose(item.id)}
            >
              <div>
                <strong>{item.title}</strong>
                {item.excerpt && <span>{item.excerpt}</span>}
                {item.detail && <small>{item.detail}</small>}
              </div>
              {item.id === value && <Check size={18} aria-hidden />}
            </li>
          ))}
      </ul>
      {open && !matches.length && (
        <p className="hint" role="status">
          {rows.length ? "Không tìm thấy bài phù hợp." : "Chưa có bài viết."}
        </p>
      )}
    </div>
  );
}
