"use client";

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight, Plus, Search, X } from "lucide-react";
import { Badge, Empty, Notice, label } from "@/components/ui";
import { searchKey } from "@/lib/presentation";
import { errorMessage, send } from "@/lib/api";
import styles from "./reports.module.css";

import { formatTime, periodText, type Period } from "./report-text";
export type { Period } from "./report-text";

const pageSize = 6;

function Dialog({
  title,
  onDismiss,
  busy = false,
  compact,
  children,
}: {
  title: string;
  onDismiss: () => void;
  busy?: boolean;
  compact?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      className={`${styles.dialog} ${compact ? styles.compact : ""}`}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onDismiss();
      }}
    >
      <header>
        <h2 id={heading}>{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Đóng"
          disabled={busy}
          onClick={onDismiss}
        >
          <X size={20} />
        </button>
      </header>
      <div className={styles.body}>{children}</div>
    </dialog>
  );
}

type Entry = {
  id: string;
  status: string;
  createdAt?: string;
  input: { period?: Period; capturedAt?: string };
};

type ReportProps<T extends Entry> = {
  title: string;
  heading?: ReactNode;
  empty: string;
  resources: {
    data: T[] | null;
    loading: boolean;
    error: string;
    refresh: () => void;
  };
  describe: (entry: T) => string;
  detail: (entry: T) => ReactNode;
  action?: ReactNode;
  initialQuery?: string;
};

export function ReportList<T extends Entry>(props: ReportProps<T>) {
  const { title, heading, action } = props;
  return (
    <section className={`card ${styles.library}`} aria-label={title}>
      <div className="row between wrap">
        {heading ?? <h2>{title}</h2>}
        {action}
      </div>
      <ReportRows key={title} {...props} />
    </section>
  );
}

function ReportRows<T extends Entry>({
  empty,
  resources,
  describe,
  detail,
  initialQuery = "",
}: ReportProps<T>) {
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const items = resources.data ?? [];
  const selected = items.find((item) => item.id === selectedId);
  const timestamp = selected?.input.capturedAt ?? selected?.createdAt;
  const needle = searchKey(query.trim());
  const states = new Set(items.map((item) => item.status));
  if (status) states.add(status);
  const entries = items.map((item) => {
    const time = item.input.capturedAt ?? item.createdAt;
    return {
      item,
      name: describe(item),
      period: item.input.period ? periodText(item.input.period) : "",
      created: time ? formatTime(time) : "",
    };
  });
  const duplicates = new Set<string>();
  const seen = new Set<string>();
  for (const { name, period } of entries) {
    const key = name + "\n" + period;
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  const filtered = entries.filter(
    ({ item, name, period, created }) =>
      (!status || item.status === status) &&
      (!needle ||
        searchKey(
          [
            name,
            period,
            created,
            item.input.period && periodText(item.input.period, true),
          ].join(" "),
        ).includes(needle)),
  );
  const pageCount = Math.ceil(filtered.length / pageSize);
  const current = Math.max(0, Math.min(page, pageCount - 1));
  const start = current * pageSize;
  const listRef = useRef<HTMLDivElement>(null);
  function changePage(next: number) {
    setPage(next);
    listRef.current?.scrollIntoView({ block: "start" });
  }

  return (
    <>
      {resources.loading && (
        <p role="status" className="muted mt">
          Đang tải…
        </p>
      )}
      {resources.error && (
        <div className="mt">
          <Notice error={resources.error} />
          <button className="btn secondary small" onClick={resources.refresh}>
            Tải lại
          </button>
        </div>
      )}
      {!resources.loading && !resources.error && !items.length && (
        <div className="mt">
          <Empty>{empty}</Empty>
        </div>
      )}
      {!!items.length && (
        <>
          <div className={styles.filters} ref={listRef}>
            {(items.length > 1 || query || status) && (
              <div className={styles.search}>
                <Search size={17} aria-hidden />
                <input
                  type="search"
                  aria-label="Tìm theo tên hoặc ngày"
                  placeholder="Tìm theo tên hoặc ngày"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(0);
                  }}
                />
              </div>
            )}
            {(states.size > 1 || status) && (
              <select
                aria-label="Lọc theo trạng thái"
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value);
                  setPage(0);
                }}
              >
                <option value="">Tất cả trạng thái</option>
                {Array.from(states).map((value) => (
                  <option key={value} value={value}>
                    {label(value)}
                  </option>
                ))}
              </select>
            )}
          </div>
          {!filtered.length && (
            <Empty>
              <p>Không có kết quả phù hợp.</p>
              <button
                className="btn secondary small"
                onClick={() => {
                  setStatus("");
                  setQuery("");
                  setPage(0);
                }}
              >
                Xóa bộ lọc
              </button>
            </Empty>
          )}
          {filtered
            .slice(start, start + pageSize)
            .map(({ item, name, period, created }) => (
              <button
                key={item.id}
                type="button"
                className={styles.entry}
                aria-haspopup="dialog"
                onClick={() => setSelectedId(item.id)}
              >
                <span className={styles.info}>
                  <strong>{name}</strong>
                </span>
                {period && <small className={styles.period}>{period}</small>}
                {created && (
                  <small
                    className={
                      period && !duplicates.has(name + "\n" + period)
                        ? styles.optionalDate
                        : styles.created
                    }
                  >
                    Tạo lúc {created}
                  </small>
                )}
                <Badge value={item.status} />
                <ChevronRight size={18} aria-hidden />
              </button>
            ))}
          {pageCount > 1 && (
            <div className={styles.pagination}>
              <span role="status">
                {start + 1}–{Math.min(start + pageSize, filtered.length)} trong{" "}
                {filtered.length}
              </span>
              <button
                aria-label="Trang trước"
                className="icon-button"
                disabled={!current}
                onClick={() => changePage(current - 1)}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                aria-label="Trang sau"
                className="icon-button"
                disabled={current === pageCount - 1}
                onClick={() => changePage(current + 1)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          )}
        </>
      )}
      {selected && (
        <Dialog title={describe(selected)} onDismiss={() => setSelectedId("")}>
          <div className={styles.status}>
            <div>
              {selected.input.period && (
                <strong title={periodText(selected.input.period, true)}>
                  {periodText(selected.input.period)}
                </strong>
              )}
              {timestamp && (
                <small className="muted">
                  {selected.input.capturedAt ? "Ghi nhận" : "Tạo lúc"}{" "}
                  {formatTime(timestamp)} (giờ Việt Nam)
                </small>
              )}
            </div>
            <Badge value={selected.status} />
          </div>
          {detail(selected)}
        </Dialog>
      )}
    </>
  );
}

export function CreateButton({
  title,
  onSuccess,
  request,
  children,
}: {
  title: string;
  onSuccess: () => void;
  request: (form: FormData) => { path: string; body?: object };
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <button
        className="btn"
        aria-haspopup="dialog"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        <Plus size={17} aria-hidden />
        {title}
      </button>
      {open && (
        <Dialog
          compact
          title={title}
          busy={busy}
          onDismiss={() => setOpen(false)}
        >
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              setError("");
              try {
                const { path, body } = request(
                  new FormData(event.currentTarget),
                );
                await send(path, "POST", body);
                setOpen(false);
                onSuccess();
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {children}
            <Notice error={error} />
            <button className="btn" disabled={busy} aria-busy={busy}>
              {busy ? "Đang gửi…" : title}
            </button>
          </form>
        </Dialog>
      )}
    </>
  );
}

export function ReportDates({ prefix }: { prefix: string }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  return (
    <>
      <div
        className="row wrap mb"
        role="group"
        aria-label="Chọn nhanh kỳ báo cáo"
      >
        {[7, 30].map((days) => (
          <button
            key={days}
            type="button"
            className="btn secondary small"
            onClick={() => {
              // datetime-local needs a wall clock value, even outside Vietnam.
              const end = Date.now() + 7 * 60 * 60 * 1000;
              setFrom(
                new Date(end - days * 86400000).toISOString().slice(0, 16),
              );
              setTo(new Date(end).toISOString().slice(0, 16));
            }}
          >
            {days} ngày qua
          </button>
        ))}
      </div>
      <div className="field">
        <label htmlFor={prefix + "-from"}>Từ thời điểm</label>
        <input
          name="from"
          id={prefix + "-from"}
          type="datetime-local"
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          required
        />
      </div>
      <div className="field">
        <label htmlFor={prefix + "-to"}>Đến trước thời điểm</label>
        <input
          name="to"
          id={prefix + "-to"}
          type="datetime-local"
          required
          value={to}
          onChange={(event) => setTo(event.target.value)}
        />
        <p className="hint">
          Dùng giờ Việt Nam. Kỳ báo cáo tối đa 366 ngày và đã kết thúc.
        </p>
      </div>
    </>
  );
}

export function reportPeriod(form: FormData) {
  const start = new Date(form.get("from") + "+07:00");
  const end = new Date(form.get("to") + "+07:00");
  if (!(start < end))
    throw new Error("Thời điểm kết thúc phải sau thời điểm bắt đầu.");
  if (end.getTime() > Date.now())
    throw new Error("Chọn kỳ báo cáo đã kết thúc.");
  if (end.getTime() - start.getTime() > 366 * 86400000)
    throw new Error("Kỳ báo cáo tối đa 366 ngày.");
  return { from: start.toISOString(), to: end.toISOString() };
}
