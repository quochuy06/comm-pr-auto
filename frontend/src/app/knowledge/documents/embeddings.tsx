import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { displayFileName, fileSearchKey, searchKey } from "@/lib/presentation";
import { useAuth } from "@/components/shell";
import { Empty, Notice } from "@/components/ui";
import { errorMessage, send, useResource } from "@/lib/api";

const states = {
  INACTIVE: { text: "Chưa hoạt động", color: "" },
  PENDING: { text: "Chờ đồng bộ", color: "warn" },
  PROCESSING: { text: "Đang xử lý", color: "" },
  READY: { text: "Sẵn sàng", color: "good" },
  ERROR: { text: "Lỗi đồng bộ", color: "danger" },
};

export type EmbeddingItem = {
  documentId: string;
  title: string;
  kind: "FAQ" | "UPLOAD";
  versionId: string | null;
  version: number | null;
  status: keyof typeof states;
  indexed: number;
  total: number;
  error: string | null;
};

type IndexStatus = { model: string; items: EmbeddingItem[] };

export function useEmbeddings() {
  const resource = useResource<IndexStatus>("/knowledge/embeddings");
  const { data, error, refresh } = resource;

  useEffect(() => {
    if (error || !data?.items.some((item) => item.status === "PROCESSING"))
      return;
    const timer = setTimeout(refresh, 2000);
    return () => clearTimeout(timer);
  }, [data, error, refresh]);

  return resource;
}

function name(item: EmbeddingItem) {
  return item.kind === "FAQ" ? item.title : displayFileName(item.title);
}

export function EmbeddingsSection({
  data,
  error,
  loading,
  refresh,
}: ReturnType<typeof useEmbeddings>) {
  const role = useAuth()?.role;
  const [query, setQuery] = useState("");
  const items =
    data?.items.filter((item) => {
      const normalize = item.kind === "FAQ" ? searchKey : fileSearchKey;
      return normalize(item.title).includes(normalize(query));
    }) ?? [];
  const active = items.filter((item) => item.status !== "INACTIVE");
  const inactive = items.filter((item) => item.status === "INACTIVE");
  const canSync = role === "ADMIN" || role === "EDITOR";
  const [pending, setPending] = useState<string | null>(null);
  const [syncError, setSyncError] = useState("");
  const [requestedVersion, setRequestedVersion] = useState<string | null>(null);
  const ready =
    requestedVersion &&
    data?.items.find(
      (item) => item.versionId === requestedVersion && item.status === "READY",
    );

  async function sync(item: EmbeddingItem) {
    if (!canSync || pending || !item.versionId || !item.total) return;
    setPending(item.documentId);
    setSyncError("");
    setRequestedVersion(null);
    try {
      await send(
        `/knowledge/documents/${encodeURIComponent(item.documentId)}/embeddings`,
        "POST",
        {
          versionId: item.versionId,
        },
      );
      setRequestedVersion(item.versionId);
    } catch (e) {
      setSyncError(errorMessage(e));
    } finally {
      setPending(null);
      refresh();
    }
  }

  function renderItem(item: EmbeddingItem) {
    const state = states[item.status];
    const action = item.status === "PENDING" ? "Đồng bộ" : "Đồng bộ lại";
    return (
      <li className="workflow-item" key={item.documentId}>
        <div className="row wrap between">
          <div style={{ overflowWrap: "anywhere" }}>
            <strong>{name(item)}</strong>
            <p className="hint">
              {item.kind === "FAQ" ? "FAQ" : "Tệp tải lên"}
              {item.versionId &&
                ` · Phiên bản ${item.version} · ${item.indexed}/${item.total} đoạn`}
            </p>
          </div>
          <div className="row wrap">
            <span className={`badge ${state.color}`}>{state.text}</span>
            {canSync &&
              item.versionId &&
              item.total > 0 &&
              ["PENDING", "READY", "ERROR"].includes(item.status) && (
                <button
                  type="button"
                  className="btn secondary small"
                  aria-label={`${action} ${name(item)}`}
                  disabled={!!pending}
                  onClick={() => void sync(item)}
                >
                  {pending === item.documentId ? "Đang gửi…" : action}
                </button>
              )}
          </div>
        </div>
        <Notice error={item.error ?? ""} />
      </li>
    );
  }

  return (
    <section className="card" id="embeddings" aria-labelledby="embedding-title">
      <div className="row wrap between">
        <h2 id="embedding-title">Đồng bộ nguồn</h2>
        <button
          type="button"
          className="btn secondary small"
          disabled={loading || !!pending}
          onClick={() => {
            setSyncError("");
            setRequestedVersion(null);
            refresh();
          }}
        >
          <RefreshCw size={14} aria-hidden /> Cập nhật trạng thái
        </button>
      </div>
      <p className="muted mt">
        {canSync
          ? "Đồng bộ lại để bổ sung đoạn còn thiếu từ nguồn đã duyệt."
          : "Chỉ quản trị viên và biên tập viên có quyền đồng bộ."}
      </p>
      <input
        type="search"
        aria-label="Tìm nguồn đồng bộ"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Tìm nguồn…"
      />
      <Notice
        error={error || syncError}
        message={
          !error && ready
            ? `Đã đồng bộ “${name(ready)}” phiên bản ${ready.version}.`
            : ""
        }
      />
      {loading ? (
        <p role="status">Đang kiểm tra nguồn…</p>
      ) : error ? null : !data?.items.length ? (
        <Empty>Chưa có FAQ hoặc tài liệu nào để đồng bộ.</Empty>
      ) : (
        <ul aria-live="polite">
          {!items.length && (
            <li className="muted mt">Không tìm thấy nguồn phù hợp.</li>
          )}
          {active.map(renderItem)}
          {!!inactive.length && (
            <li>
              <details open={!!query.trim() || !active.length}>
                <summary>Nguồn chưa hoạt động ({inactive.length})</summary>
                <ul>{inactive.map(renderItem)}</ul>
              </details>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
