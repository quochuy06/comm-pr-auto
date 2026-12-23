"use client";
import Link from "next/link";
import { BookOpen, ChevronRight, Files, Plus, RefreshCw } from "lucide-react";
import styles from "./knowledge.module.css";
import { useState } from "react";
import { api, send, errorMessage, useResource } from "@/lib/api";
import { useAuth } from "@/components/shell";
import { PageTitle, Notice, Empty } from "@/components/ui";
type Body = { title: string; question: string; answer: string };
type Version = {
  id: string;
  version: number;
  status: string;
  body: Body;
  createdBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
};
type Document = {
  id: string;
  title: string;
  activeVersionId: string | null;
  archivedAt: string | null;
  versions: Version[];
};
const blank: Body = { title: "", question: "", answer: "" };
const labels: Record<string, string> = {
  DRAFT: "Bản nháp",
  PENDING_APPROVAL: "Chờ duyệt",
  APPROVED: "Đã duyệt",
  REJECTED: "Từ chối",
};
export default function KnowledgePage() {
  const user = useAuth(),
    writable = user?.role === "ADMIN" || user?.role === "EDITOR",
    reviewer = user?.role === "ADMIN" || user?.role === "REVIEWER";
  const {
    data,
    error: loadError,
    loading,
    refresh,
  } = useResource<{ items: Document[]; nextCursor: string | null }>(
    "/knowledge/documents?limit=100",
  );
  const [selected, setSelected] = useState<Document | null>(null),
    [body, setBody] = useState<Body>(blank);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const latest = selected?.versions[0];
  async function open(id: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const doc = await api<Document>(`/knowledge/documents/${id}`);
      setSelected(doc);
      setBody(doc.versions[0]?.body || blank);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function act(action: string, extra: object = {}) {
    if (busy || !selected || !latest) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setSelected(
        await send<Document>(
          `/knowledge/documents/${selected.id}/${action}`,
          "POST",
          { expectedVersion: latest.version, ...extra },
        ),
      );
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
      <PageTitle
        title="Tri thức thương hiệu"
        description="Quản lý nguồn thông tin dùng để soạn phản hồi."
      >
        <div className="row wrap">
          <Link className="btn secondary" href="/knowledge/documents#embeddings">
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
      <div className={styles.columns}>
        <section className="card" aria-busy={loading}>
          <div className="row between wrap">
            <h2>Câu hỏi thường gặp</h2>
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
          {loading ? (
            <p>Đang tải…</p>
          ) : !data?.items.length ? (
            <Empty>Chưa có FAQ.</Empty>
          ) : (
            <ul className={styles.list}>
              {data.items.map((doc) => {
                const version = doc.versions[0];
                return (
                  <li key={doc.id}>
                    <button
                      type="button"
                      className={styles.entry}
                      aria-current={selected?.id === doc.id}
                      disabled={busy}
                      onClick={() => void open(doc.id)}
                    >
                      <span className={styles.icon}>
                        <BookOpen size={18} aria-hidden />
                      </span>
                      <span>
                        <strong>{doc.title}</strong>
                        <small className="muted block">
                          {version && `Phiên bản ${version.version} · `}
                          {doc.archivedAt
                            ? "Đã lưu trữ"
                            : labels[version?.status] || "Chưa có phiên bản"}
                          {doc.activeVersionId
                            ? " · Có nguồn đang hoạt động"
                            : " · Chưa có nguồn hoạt động"}
                        </small>
                      </span>
                      <ChevronRight size={18} aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {data?.nextCursor && (
            <p className="muted">Đang hiển thị 100 FAQ mới nhất.</p>
          )}
          {writable && (
            <button
              className={styles.reload}
              disabled={busy}
              onClick={() => {
                setSelected(null);
                setBody(blank);
                setError("");
                setNotice("");
              }}
            >
              <Plus size={18} aria-hidden />
              Thêm FAQ
            </button>
          )}
        </section>
        <section className="card" aria-busy={busy}>
          <div className="row between wrap">
            <h2>
              {selected
                ? `FAQ · phiên bản ${latest?.version}`
                : writable
                  ? "Tạo FAQ"
                  : "Nội dung FAQ"}
            </h2>
            {latest && (
              <span
                className={`badge ${latest.status === "APPROVED" ? "good" : latest.status === "REJECTED" ? "danger" : latest.status === "PENDING_APPROVAL" ? "warn" : ""}`}
              >
                {labels[latest.status] || latest.status}
              </span>
            )}
          </div>
          {!selected && !writable && (
            <p className="notice info">
              Chọn một FAQ để xem nội dung và lịch sử duyệt.
            </p>
          )}
          {selected?.archivedAt && (
            <p className="notice info">
              Tài liệu đã lưu trữ và không được dùng làm nguồn.
            </p>
          )}
          <form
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
              <p className="notice info">
                Chỉ phiên bản đã duyệt và đang hoạt động mới được dùng làm nguồn
                trả lời.
              </p>
              {writable && (
                <button className="btn" type="submit">
                  {busy
                    ? "Đang xử lý…"
                    : selected
                      ? "Lưu thành phiên bản nháp mới"
                      : "Lưu FAQ nháp"}
                </button>
              )}
            </fieldset>
          </form>
          {selected && !selected.archivedAt && (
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
                    onClick={() => void act("review", { decision: "APPROVE" })}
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
                        "Lưu trữ nguồn = loại tài liệu khỏi nguồn tri thức (không dùng để trả lời). Tiếp tục?",
                      )
                    )
                      void act("archive");
                  }}
                >
                  Lưu trữ nguồn (không dùng làm nguồn)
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
          {selected && (
            <>
              <hr className="divider" />
              <h3>Lịch sử và nguồn đã lưu</h3>
              <p className="muted">
                Gửi duyệt/duyệt áp dụng nội dung đã lưu bên dưới. Thay đổi trong
                form cần lưu thành phiên bản mới trước.
              </p>
              {selected.versions.map((v) => (
                <article key={v.id} className={styles.record}>
                  <strong>
                    v{v.version} · {labels[v.status]}
                    {selected.activeVersionId === v.id
                      ? " · Nguồn đang hoạt động"
                      : ""}
                  </strong>
                  <h4>{v.body.title}</h4>
                  <p className="prose-content">{v.body.question}</p>
                  <p className="prose-content">{v.body.answer}</p>
                  <small className="muted">
                    Soạn: {v.createdBy}
                    {v.reviewedBy
                      ? ` · Duyệt: ${v.reviewedBy} · ${new Date(v.reviewedAt!).toLocaleString("vi-VN")}`
                      : ""}
                  </small>
                </article>
              ))}
            </>
          )}
        </section>
      </div>
    </>
  );
}
