"use client";
import Link from "next/link";
import { BookOpen, FileText, RefreshCw, Trash2, Upload } from "lucide-react";
import styles from "../knowledge.module.css";
import {
  displayError,
  displayFileName,
  fileSearchKey,
} from "@/lib/presentation";
import { useState, useSyncExternalStore } from "react";
import { send, errorMessage, useResource } from "@/lib/api";
import { PageTitle, Notice, Empty, dateTime } from "@/components/ui";
import { useAuth } from "@/components/shell";
import { EmbeddingsSection, useEmbeddings } from "./embeddings";
import { QaSection } from "./questions";

type SourceFile = {
  filename: string;
  sizeBytes: number;
  extractionStatus: "OK" | "FAILED";
  extractionError: string | null;
};
type UploadVersion = {
  id: string;
  version: number;
  status: string;
  extractionStatus: string;
  chunkCount: number;
  createdAt: string;
};
type UploadRecord = {
  documentId: string;
  title: string;
  archived: boolean;
  sourceFile: SourceFile | null;
  versions: UploadVersion[];
};
const MAX_FILES = 10;
const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED = [".pdf", ".docx", ".txt"];
function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`;
  if (bytes >= 1024)
    return `${(bytes / 1024).toLocaleString("vi-VN", { maximumFractionDigits: 0 })} KB`;
  return `${bytes} B`;
}

async function uploadDocument(file: File): Promise<UploadRecord> {
  const response = await fetch(
    `/api/documents/upload?filename=${encodeURIComponent(file.name)}`,
    {
      method: "POST",
      body: file,
      credentials: "include",
      headers: { "Content-Type": "application/octet-stream" },
    },
  );
  const body = await response
    .json()
    .catch(() => ({ message: "Máy chủ không phản hồi đúng định dạng." }));
  if (!response.ok) throw new Error(body.message || "Không thể tải tệp lên.");
  return body.data as UploadRecord;
}

type UploadResult = {
  filename: string;
  summary: string;
  ok: boolean;
};

function UploadSection({ onUploaded }: { onUploaded: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<UploadResult[]>([]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setResults([]);
    if (!files.length || files.length > MAX_FILES) {
      setError(`Hãy chọn từ 1 đến ${MAX_FILES} tệp.`);
      return;
    }

    const form = e.currentTarget;
    setBusy(true);
    try {
      for (const file of files) {
        let result: UploadResult;
        try {
          if (!ACCEPTED.some((ext) => file.name.toLowerCase().endsWith(ext))) {
            throw new Error(
              "Hãy chọn tài liệu PDF, Word (DOCX) hoặc văn bản thuần.",
            );
          }
          if (file.size === 0 || file.size > MAX_BYTES) {
            throw new Error(
              "Tệp phải có nội dung và có dung lượng tối đa 5 MB.",
            );
          }
          const record = await uploadDocument(file);
          const ok = record.sourceFile?.extractionStatus === "OK";
          result = {
            filename: file.name,
            ok,
            summary: ok
              ? `Đã trích xuất ${record.versions[0]?.chunkCount ?? 0} đoạn.`
              : record.sourceFile?.extractionError ||
                "Không trích xuất được nội dung.",
          };
        } catch (err) {
          result = {
            filename: file.name,
            ok: false,
            summary: errorMessage(err),
          };
        }
        setResults((previous) => [...previous, result]);
      }
      form.reset();
      setFiles([]);
      onUploaded();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.upload} aria-busy={busy}>
      <Notice error={error} />
      <form onSubmit={submit}>
        <div className="row wrap">
          <label htmlFor="doc-file" className="btn secondary">
            <Upload size={17} aria-hidden />
            {files.length ? "Chọn lại" : "Chọn tệp tài liệu"}
          </label>
          <input
            id="doc-file"
            className={styles.sr}
            aria-label="Tệp tài liệu"
            type="file"
            accept=".pdf,.docx,.txt"
            multiple
            disabled={busy}
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              setError(
                selected.length > MAX_FILES
                  ? `Chỉ chọn tối đa ${MAX_FILES} tệp mỗi lượt.`
                  : "",
              );
              setFiles(selected);
              setResults([]);
            }}
          />
          {files.length > 0 && (
            <button
              className="btn"
              type="submit"
              disabled={busy || files.length > MAX_FILES}
            >
              {busy
                ? `Đang xử lý ${results.length}/${files.length} tệp…`
                : `Tải lên (${files.length})`}
            </button>
          )}
        </div>
        <p className="hint">
          {files.length > 0
            ? files.map((file) => displayFileName(file.name)).join(", ")
            : `PDF, Word (DOCX) hoặc văn bản thuần · Tối đa ${MAX_FILES} tệp, mỗi tệp 5 MB.`}
        </p>
      </form>
      <div aria-live="polite">
        {results.length > 0 && (
          <div className="mt">
            <h3>Kết quả từng tệp</h3>
            <ul>
              {results.map((result, index) => (
                <li key={index}>
                  <strong>{displayFileName(result.filename)}</strong>{" "}
                  <span className={`badge ${result.ok ? "good" : "danger"}`}>
                    {result.ok ? "Đã trích xuất" : "Lỗi"}
                  </span>
                  <p className="hint">
                    {result.ok ? result.summary : displayError(result.summary)}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

function documentName(rec: UploadRecord) {
  return displayFileName(rec.sourceFile?.filename ?? rec.title);
}

function DocumentsSection({
  data,
  loadError,
  loading,
  refresh,
}: {
  data: UploadRecord[] | null;
  loadError: string;
  loading: boolean;
  refresh: () => void;
}) {
  const [query, setQuery] = useState("");
  const needle = fileSearchKey(query);
  const visible =
    data?.filter((rec) =>
      fileSearchKey(rec.sourceFile?.filename ?? rec.title).includes(needle),
    ) ?? [];
  const canDelete = useAuth()?.role === "ADMIN";
  const [deleteTarget, setDeleteTarget] = useState<UploadRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteMessage, setDeleteMessage] = useState("");

  async function confirmDelete() {
    if (!canDelete || !deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await send(`/documents/${deleteTarget.documentId}`, "DELETE");
      setDeleteMessage(`Đã xóa tài liệu ${documentName(deleteTarget)}.`);
      setDeleteTarget(null);
      refresh();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section aria-label="Danh sách tài liệu">
      <div className="row mb">
        <input
          type="search"
          aria-label="Tìm tài liệu"
          placeholder="Tìm tài liệu…"
          value={query}
          disabled={deleting}
          onChange={(e) => {
            setQuery(e.target.value);
            setDeleteTarget(null);
            setDeleteError("");
          }}
        />
        <button
          className="icon-button"
          type="button"
          onClick={refresh}
          disabled={loading || deleting}
          aria-label="Tải lại tài liệu"
          title="Tải lại tài liệu"
        >
          <RefreshCw size={18} aria-hidden />
        </button>
      </div>
      <Notice error={loadError} message={deleteMessage} />
      {loading ? (
        <p role="status">Đang tải danh sách tài liệu…</p>
      ) : !visible.length ? (
        !loadError && (
          <Empty>
            {needle
              ? "Không tìm thấy tài liệu phù hợp."
              : "Chưa có tài liệu nào."}
          </Empty>
        )
      ) : (
        <ul
          className={styles.documentList}
          key={needle}
          tabIndex={0}
          aria-label="Các tệp đã tải lên"
        >
          {visible.map((rec) => {
            const source = rec.sourceFile;
            const latest = rec.versions[0];
            const confirming = deleteTarget?.documentId === rec.documentId;
            return (
              <li className={styles.document} key={rec.documentId}>
                <div className="row">
                  <span className={styles.icon}>
                    <FileText size={18} aria-hidden />
                  </span>
                  <div className={styles.documentName}>
                    <strong>{documentName(rec)}</strong>
                    <div className={styles.meta}>
                      {rec.archived ? (
                        <span>Đã lưu trữ</span>
                      ) : source?.extractionStatus === "OK" ? (
                        <span className={styles.active}>Đã trích xuất</span>
                      ) : (
                        source && (
                          <span className="badge danger">Lỗi trích xuất</span>
                        )
                      )}
                      {latest && (
                        <time dateTime={latest.createdAt}>
                          {dateTime(latest.createdAt)}
                        </time>
                      )}
                      {source && <span>{formatSize(source.sizeBytes)}</span>}
                    </div>
                  </div>
                  {canDelete && (
                    <button
                      type="button"
                      className={`icon-button ${styles.remove}`}
                      title="Xóa tài liệu"
                      aria-label={`Xóa ${documentName(rec)}`}
                      aria-expanded={confirming}
                      disabled={deleting}
                      onClick={() => {
                        setDeleteError("");
                        setDeleteMessage("");
                        setDeleteTarget(confirming ? null : rec);
                      }}
                    >
                      <Trash2 size={17} aria-hidden />
                    </button>
                  )}
                </div>
                {source?.extractionStatus === "FAILED" && (
                  <Notice
                    error={
                      source.extractionError ||
                      "Không trích xuất được nội dung."
                    }
                  />
                )}
                {confirming && canDelete && (
                  <div
                    className={styles.confirm}
                    role="group"
                    aria-label="Xác nhận xóa tài liệu"
                  >
                    <p>
                      Xóa <strong>{documentName(rec)}</strong> khỏi kho tri thức
                      và ngừng dùng làm nguồn?
                    </p>
                    <Notice error={deleteError} />
                    <div className="row wrap">
                      <button
                        className="btn secondary small"
                        type="button"
                        disabled={deleting}
                        onClick={() => {
                          setDeleteTarget(null);
                          setDeleteError("");
                        }}
                      >
                        Hủy
                      </button>
                      <button
                        className="btn danger small"
                        type="button"
                        disabled={deleting}
                        onClick={() => void confirmDelete()}
                      >
                        {deleting ? "Đang xóa…" : "Xác nhận xóa"}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function watchHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

export default function KnowledgeDocumentsPage() {
  const section = useSyncExternalStore(
    watchHash,
    () => location.hash,
    () => "",
  );
  const syncing = section === "#embeddings";
  const asking = section === "#qa";
  const role = useAuth()?.role;
  const embeddings = useEmbeddings();
  const {
    data: documents,
    error: loadError,
    loading,
    refresh: refreshDocuments,
  } = useResource<UploadRecord[]>("/documents");
  function refresh() {
    refreshDocuments();
    embeddings.refresh();
  }
  return (
    <>
      <PageTitle title="Tài liệu & hỏi đáp">
        <Link className="btn secondary" href="/knowledge">
          <BookOpen size={17} aria-hidden /> Tri thức thương hiệu
        </Link>
      </PageTitle>
      <nav id="documents" className="tabs" aria-label="Quản lý tài liệu">
        <a
          href="#documents"
          aria-current={!syncing && !asking ? "page" : undefined}
        >
          Thư viện
        </a>
        <a
          href="#qa"
          aria-current={asking ? "page" : undefined}
          className={styles.qaJump}
        >
          Hỏi đáp
        </a>
        <a href="#embeddings" aria-current={syncing ? "page" : undefined}>
          Đồng bộ nguồn
        </a>
      </nav>
      <div
        className={`${styles.columns} ${asking ? styles.showAnswer : styles.showLibrary}`}
        hidden={syncing}
      >
        <section className="card" id="library">
          <h2>Thư viện tài liệu</h2>
          {(role === "ADMIN" || role === "EDITOR") && (
            <UploadSection onUploaded={refresh} />
          )}
          <DocumentsSection
            data={documents}
            loadError={loadError}
            loading={loading}
            refresh={refresh}
          />
        </section>
        <QaSection
          refresh={embeddings.refresh}
          documents={
            embeddings.error
              ? []
              : (embeddings.data?.items.filter(
                  (item) => item.versionId && item.total > 0,
                ) ?? [])
          }
        />
      </div>
      <div hidden={!syncing}>
        <EmbeddingsSection {...embeddings} />
      </div>
    </>
  );
}
