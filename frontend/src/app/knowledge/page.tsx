"use client";
import { SourceText } from "@/components/source-text";
import Link from "next/link";
import {
  Archive,
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Files,
  Plus,
  RefreshCw,
} from "lucide-react";
import styles from "./knowledge.module.css";
import { useLayoutEffect, useRef, useState } from "react";
import { displayFileName, fileSearchKey, searchKey } from "@/lib/presentation";
import { api, send, errorMessage, useResource } from "@/lib/api";
import { useAuth } from "@/components/shell";
import { PageTitle, Notice, Empty } from "@/components/ui";
type Kind = "FAQ" | "UPLOAD";
type Body = { title: string; question: string; answer: string };
type Version = {
  id: string;
  version: number;
  status: string;
  body: Partial<Body>;
  chunks: { id: string; text: string }[];
  createdBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
};
type Document = {
  id: string;
  kind: Kind;
  title: string;
  activeVersionId: string | null;
  archivedAt: string | null;
  versions: Version[];
};
const sourceName = (doc: Document) =>
  doc.kind === "UPLOAD" ? displayFileName(doc.title) : doc.title;
const blank: Body = { title: "", question: "", answer: "" };

function faqFields(doc: Document): Body {
  const fields = doc.versions[0]?.body;
  if (doc.kind !== "FAQ" || !fields) return blank;
  return {
    title: fields.title ?? "",
    question: fields.question ?? "",
    answer: fields.answer ?? "",
  };
}
const labels: Record<string, string> = {
  DRAFT: "Bản nháp",
  PENDING_APPROVAL: "Chờ duyệt",
  APPROVED: "Đã duyệt",
  REJECTED: "Từ chối",
};

function SourceList({
  sources,
  selectedId,
  busy,
  onOpen,
}: {
  sources: Document[];
  selectedId?: string;
  busy: boolean;
  onOpen: (id: string, trigger: HTMLButtonElement) => Promise<void>;
}) {
  return (
    <ul className={styles.list}>
      {sources.map((doc) => {
        const version = doc.versions[0];
        const active = !!doc.activeVersionId && !doc.archivedAt;
        const status = labels[version?.status] || "Chưa có phiên bản";
        return (
          <li key={doc.id}>
            <button
              type="button"
              className={styles.entry}
              aria-current={selectedId === doc.id}
              disabled={busy}
              onClick={(event) => void onOpen(doc.id, event.currentTarget)}
            >
              <span className={styles.icon}>
                {doc.kind === "FAQ" ? (
                  <BookOpen size={18} aria-hidden />
                ) : (
                  <Files size={18} aria-hidden />
                )}
              </span>
              <span>
                <strong>{sourceName(doc)}</strong>
                <span className={styles.meta}>
                  {version && <span>Phiên bản {version.version}</span>}
                  {doc.archivedAt ? (
                    <span>Đã lưu trữ</span>
                  ) : (
                    <>
                      <span
                        className={`badge ${version?.status === "APPROVED" ? "good" : version?.status === "PENDING_APPROVAL" ? "warn" : version?.status === "REJECTED" ? "danger" : ""}`}
                      >
                        {status}
                      </span>
                      {active ? (
                        <span className={styles.active}>
                          {version?.id === doc.activeVersionId
                            ? "Đang dùng"
                            : "Đang dùng bản trước"}
                        </span>
                      ) : (
                        <span>Chưa dùng</span>
                      )}
                    </>
                  )}
                </span>
              </span>
              <ChevronRight size={18} aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export default function KnowledgePage() {
  const [kind, setKind] = useState<Kind>("FAQ");
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [reading, setReading] = useState(false);
  const sourceList = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const listOffset = useRef(0);
  const isFaq = kind === "FAQ";
  const user = useAuth(),
    writable = user?.role === "ADMIN" || user?.role === "EDITOR",
    reviewer = user?.role === "ADMIN" || user?.role === "REVIEWER";
  const {
    data,
    error: loadError,
    loading,
    refresh,
  } = useResource<{ items: Document[]; nextCursor: string | null }>(
    `/knowledge/documents?limit=100&kind=${kind}`,
  );
  const [selected, setSelected] = useState<Document | null>(null),
    [body, setBody] = useState<Body>(blank);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const latest = selected?.versions[0];
  const normalize = isFaq ? searchKey : fileSearchKey;
  const needle = normalize(query);
  const items =
    data?.items.filter(
      (doc) => doc.kind === kind && normalize(doc.title).includes(needle),
    ) ?? [];
  const current = items.filter((doc) => !doc.archivedAt);
  const archived = items.filter((doc) => doc.archivedAt);
  // Only the narrow layout switches panes. Keep the desktop panes independent.
  useLayoutEffect(() => {
    if (!opener.current || !window.matchMedia("(max-width: 880px)").matches)
      return;
    if (reading) {
      back.current?.focus({ preventScroll: true });
      back.current?.scrollIntoView({ block: "nearest" });
    } else {
      if (sourceList.current) sourceList.current.scrollTop = listOffset.current;
      const trigger = opener.current.isConnected
        ? opener.current
        : sourceList.current;
      trigger?.focus({ preventScroll: true });
      trigger?.scrollIntoView({ block: "nearest" });
      opener.current = null;
    }
  }, [reading]);
  function showDetails(trigger: HTMLButtonElement) {
    opener.current = trigger;
    listOffset.current = sourceList.current?.scrollTop ?? 0;
    setReading(true);
  }
  function resetSelection() {
    setSelected(null);
    setBody(blank);
    setError("");
    setNotice("");
  }
  async function open(id: string, trigger?: HTMLButtonElement) {
    if (trigger && selected?.id === id && !reading) {
      showDetails(trigger);
      return;
    }
    setBusy(true);
    resetSelection();
    try {
      const doc = await api<Document>(`/knowledge/documents/${id}`);
      if (doc.kind !== kind || doc.id !== id)
        throw new Error("Nguồn đã thay đổi. Hãy tải lại danh sách.");
      setSelected(doc);
      setBody(faqFields(doc));
      if (trigger) showDetails(trigger);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function act(action: string, extra: object = {}) {
    if (busy || !selected || !latest || selected.kind !== kind) return;
    if (action === "versions" && !isFaq) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await send<Document>(
        `/knowledge/documents/${selected.id}/${action}`,
        "POST",
        { expectedVersion: latest.version, ...extra },
      );
      setSelected(updated);
      if (updated.archivedAt) setShowArchived(true);
      if (action === "versions") setBody(faqFields(updated));
      refresh();
      setNotice("Đã lưu thay đổi.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle title="Tri thức thương hiệu">
        <div className="row wrap">
          <Link
            className="btn secondary"
            href="/knowledge/documents#embeddings"
          >
            <RefreshCw size={18} aria-hidden />
            Đồng bộ nguồn
          </Link>
          <Link className="btn" href="/knowledge/documents">
            <Files size={18} aria-hidden />
            Tài liệu &amp; hỏi đáp
          </Link>
        </div>
      </PageTitle>
      <Notice error={error || loadError} message={notice} />
      <div
        className={`${styles.columns} ${reading ? styles.reading : styles.browsing}`}
      >
        <section className={`card ${styles.panel}`} aria-busy={loading}>
          <div className="row between wrap">
            <h2>Nguồn tri thức</h2>
            <button
              type="button"
              className={styles.reload}
              disabled={busy}
              onClick={() => {
                refresh();
                if (selected) void open(selected.id);
              }}
            >
              <RefreshCw size={16} aria-hidden /> Tải lại
            </button>
          </div>
          <div
            className="tabs mt"
            role="group"
            aria-label="Loại nguồn tri thức"
          >
            {(["FAQ", "UPLOAD"] as const).map((type) => (
              <button
                key={type}
                type="button"
                className={type === kind ? "active" : ""}
                aria-pressed={kind === type}
                disabled={busy}
                onClick={() => {
                  if (kind === type) return;
                  resetSelection();
                  setReading(false);
                  setShowArchived(false);
                  setQuery("");
                  setKind(type);
                }}
              >
                {type === "FAQ" ? (
                  <BookOpen size={16} aria-hidden />
                ) : (
                  <Files size={16} aria-hidden />
                )}
                {type === "FAQ" ? "FAQ" : "Tệp tải lên"}
              </button>
            ))}
          </div>
          <input
            className="mb"
            type="search"
            value={query}
            aria-label="Tìm nguồn tri thức"
            placeholder="Tìm nguồn…"
            onChange={(e) => setQuery(e.target.value)}
          />
          <div
            ref={sourceList}
            key={kind + query}
            className={styles.scrollArea}
            role="region"
            aria-label="Danh sách nguồn tri thức"
            tabIndex={0}
          >
            {loading ? (
              <p>Đang tải…</p>
            ) : !items.length ? (
              <Empty>
                {query
                  ? "Không tìm thấy nguồn phù hợp."
                  : isFaq
                    ? "Chưa có FAQ."
                    : "Chưa có tệp tải lên."}
              </Empty>
            ) : (
              <>
                {current.length ? (
                  <SourceList
                    sources={current}
                    selectedId={selected?.id}
                    busy={busy}
                    onOpen={open}
                  />
                ) : (
                  <p className="muted">
                    Tất cả nguồn trong danh sách đã được lưu trữ.
                  </p>
                )}
                {archived.length > 0 && (
                  <>
                    <button
                      type="button"
                      className={styles.archive}
                      aria-expanded={showArchived}
                      onClick={() => setShowArchived(!showArchived)}
                    >
                      <Archive size={16} aria-hidden />
                      Đã lưu trữ ({archived.length})
                      <ChevronRight size={16} aria-hidden />
                    </button>
                    {showArchived && (
                      <SourceList
                        sources={archived}
                        selectedId={selected?.id}
                        busy={busy}
                        onOpen={open}
                      />
                    )}
                  </>
                )}
              </>
            )}
            {data?.nextCursor && (
              <p className="muted">
                Đang hiển thị 100 {isFaq ? "FAQ" : "tệp"} mới nhất.
              </p>
            )}
          </div>
          {isFaq && writable && (
            <button
              className={styles.reload}
              disabled={busy}
              onClick={(event) => {
                if (selected || reading) resetSelection();
                showDetails(event.currentTarget);
              }}
            >
              <Plus size={18} aria-hidden />
              Thêm FAQ
            </button>
          )}
        </section>
        <section className={`card ${styles.panel}`} aria-busy={busy}>
          <button
            ref={back}
            className={`${styles.reload} ${styles.back}`}
            type="button"
            disabled={busy}
            onClick={() => setReading(false)}
          >
            <ArrowLeft size={17} aria-hidden />
            Danh sách nguồn
          </button>
          <div className="row between wrap">
            <h2>
              {isFaq
                ? latest
                  ? `FAQ · phiên bản ${latest.version}`
                  : writable
                    ? "Tạo FAQ"
                    : "Nội dung FAQ"
                : selected
                  ? sourceName(selected)
                  : "Nội dung tệp"}
            </h2>
            {latest && (
              <span
                className={`badge ${latest.status === "APPROVED" ? "good" : latest.status === "REJECTED" ? "danger" : latest.status === "PENDING_APPROVAL" ? "warn" : ""}`}
              >
                {labels[latest.status] || "Chưa xác định"}
              </span>
            )}
          </div>
          <div
            key={selected?.id ?? kind}
            className={styles.scrollArea}
            role="region"
            aria-label="Nội dung và lịch sử nguồn"
            tabIndex={0}
          >
            {!selected && (!writable || !isFaq) && (
              <p className="notice info">
                Chọn một {isFaq ? "FAQ" : "tệp"} để xem nội dung và lịch sử
                duyệt.
              </p>
            )}
            {selected && isFaq && !writable && !selected.archivedAt && (
              <p className="notice info">
                Chỉ biên tập viên và quản trị viên được sửa FAQ.
              </p>
            )}
            {!isFaq && selected && !latest && (
              <p className="notice info">
                Chưa có nội dung trích xuất. Kiểm tra tệp trong mục Tài liệu
                &amp; hỏi đáp.
              </p>
            )}
            {selected?.archivedAt && (
              <p className="notice info">
                Tài liệu đã lưu trữ và không được dùng làm nguồn.
              </p>
            )}
            {isFaq && (selected || writable) && (
              <form
                key={selected?.id || "new"}
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (busy) return;
                  if (selected) {
                    await act("versions", body);
                    return;
                  }
                  setBusy(true);
                  setError("");
                  setNotice("");
                  try {
                    setSelected(
                      await send<Document>("/knowledge/documents", "POST", {
                        kind: "FAQ",
                        ...body,
                      }),
                    );
                    refresh();
                    setNotice(
                      "Đã lưu bản nháp. Hãy gửi duyệt khi nội dung sẵn sàng.",
                    );
                  } catch (e) {
                    setError(errorMessage(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <fieldset
                  disabled={busy || !writable || !!selected?.archivedAt}
                  style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
                >
                  {(
                    [
                      ["title", "Tiêu đề", 160],
                      ["question", "Câu hỏi", 1000],
                      ["answer", "Câu trả lời", 10000],
                    ] as const
                  ).map(([key, label, max]) => (
                    <div className="field" key={key}>
                      <label htmlFor={`faq-${key}`}>{label}</label>
                      <textarea
                        id={`faq-${key}`}
                        name={key}
                        rows={key === "answer" ? 4 : key === "title" ? 1 : 2}
                        className={styles.text}
                        required
                        maxLength={max}
                        value={body[key]}
                        onChange={(e) =>
                          setBody({ ...body, [key]: e.target.value })
                        }
                      />
                    </div>
                  ))}
                  {writable && (
                    <>
                      <p className="hint mb">
                        Chỉ bản đã duyệt và còn hiệu lực mới được dùng để trả
                        lời.
                      </p>
                      <button className="btn" type="submit">
                        {busy
                          ? "Đang xử lý…"
                          : selected
                            ? "Lưu bản nháp mới"
                            : "Lưu FAQ nháp"}
                      </button>
                    </>
                  )}
                </fieldset>
              </form>
            )}
            {selected && latest && !selected.archivedAt && (
              <div className="row wrap mt">
                {writable && latest?.status === "DRAFT" && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => void act("submit")}
                  >
                    Gửi phiên bản đã lưu để duyệt
                  </button>
                )}
                {reviewer && latest?.status === "PENDING_APPROVAL" && (
                  <>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        void act("review", { decision: "APPROVE" })
                      }
                    >
                      Duyệt phiên bản đã lưu
                    </button>
                    <button
                      className="btn secondary"
                      disabled={busy}
                      onClick={() => void act("review", { decision: "REJECT" })}
                    >
                      Từ chối
                    </button>
                  </>
                )}
                {reviewer && (
                  <button
                    className="btn secondary"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Sau khi lưu trữ, tài liệu sẽ ngừng được dùng để trả lời. Tiếp tục?",
                        )
                      )
                        void act("archive");
                    }}
                  >
                    Lưu trữ nguồn
                  </button>
                )}
              </div>
            )}
            {selected?.archivedAt && (
              <div className="row wrap mt">
                {reviewer && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => void act("restore")}
                  >
                    Bỏ lưu trữ — dùng lại làm nguồn
                  </button>
                )}
              </div>
            )}
            {selected && latest && (
              <>
                <hr className="divider" />
                <h3>{isFaq ? "Lịch sử phiên bản" : "Nội dung tệp"}</h3>
                {latest.status === "PENDING_APPROVAL" && reviewer && (
                  <p className="hint">
                    {isFaq
                      ? "Thao tác duyệt chỉ áp dụng cho nội dung đã lưu."
                      : "Kiểm tra các đoạn trích trước khi duyệt tệp."}
                  </p>
                )}
                {selected.versions.map((v) => (
                  <article key={v.id} className={styles.record}>
                    <strong>
                      Phiên bản {v.version} ·{" "}
                      {labels[v.status] || "Chưa xác định"}
                      {selected.activeVersionId === v.id ? " · Đang dùng" : ""}
                    </strong>
                    {isFaq ? (
                      <>
                        <h4>{v.body.title}</h4>
                        <p className="prose-content">{v.body.question}</p>
                        <p className="prose-content">
                          <SourceText text={v.body.answer} />
                        </p>
                      </>
                    ) : (
                      <details
                        className={styles.extracted}
                        open={v.id === latest.id}
                      >
                        <summary>
                          Nội dung trích xuất · {v.chunks.length} đoạn
                        </summary>
                        {v.chunks.map((chunk, index) => (
                          <div key={chunk.id}>
                            <small className="muted">Đoạn {index + 1}</small>
                            <p className="prose-content">
                              <SourceText text={chunk.text} />
                            </p>
                          </div>
                        ))}
                      </details>
                    )}
                    {v.reviewedAt && (
                      <small className="muted">
                        Đã xem xét lúc{" "}
                        {new Date(v.reviewedAt).toLocaleString("vi-VN")}
                      </small>
                    )}
                  </article>
                ))}
              </>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
