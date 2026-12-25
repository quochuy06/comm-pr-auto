"use client";
import { BarChart3, Pencil, Plus, X, CalendarDays, Search } from "lucide-react";
import { searchKey } from "@/lib/presentation";
import styles from "./campaigns.module.css";
import Link from "next/link";
import { useRef, useState } from "react";
import { useResource, send, errorMessage } from "@/lib/api";
import type { Campaign } from "@/lib/types";
import { PageTitle, Notice, Empty } from "@/components/ui";
import { useAuth } from "@/components/shell";
function Description({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const short = text.replace(/\s+/g, " ").trim();
  const long = short.length > 130 || text.split("\n").length > 2;
  return (
    <p className="muted">
      {long && !expanded ? (
        short.slice(0, 130) + "…"
      ) : (
        <span className="prose-content">{text}</span>
      )}
      {long && (
        <button
          type="button"
          aria-expanded={expanded}
          className="text-action"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Thu gọn" : "Xem thêm"}
        </button>
      )}
    </p>
  );
}

const batchSize = 8;
export default function CampaignsPage() {
  const { data, error, loading, refresh } =
    useResource<Campaign[]>("/campaigns");
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [actionError, setError] = useState("");
  const user = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const writable = user?.role === "ADMIN" || user?.role === "EDITOR";
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(batchSize);
  const needle = searchKey(query);
  const filtered =
    data?.filter((c) =>
      searchKey(c.name + " " + (c.description || "")).includes(needle),
    ) ?? [];
  return (
    <>
      <PageTitle title="Chiến dịch">
        <div className="row wrap">
          <Link href="/planning" className="btn secondary">
            <CalendarDays size={17} aria-hidden />
            Lịch đăng
          </Link>
          {writable && (
            <button
              className="btn"
              onClick={() => {
                setEditing(null);
                dialog.current?.showModal();
              }}
            >
              <Plus size={18} />
              Tạo chiến dịch
            </button>
          )}
        </div>
      </PageTitle>
      <Notice error={error} message={message} />
      {loading && <p role="status">Đang tải chiến dịch…</p>}
      {error && (
        <button className="btn secondary" onClick={refresh}>
          Tải lại
        </button>
      )}
      {!!data?.length && (
        <section
          className={`card ${styles.list}`}
          aria-label="Danh sách chiến dịch"
        >
          <div className="row between wrap">
            <div className={styles.search}>
              <Search size={17} aria-hidden />
              <input
                type="search"
                aria-label="Tìm chiến dịch"
                placeholder="Tìm theo tên hoặc mô tả"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setLimit(batchSize);
                }}
              />
            </div>
            <span role="status" className="muted compact">
              {filtered.length} chiến dịch
            </span>
          </div>
          {filtered.slice(0, limit).map((c) => (
            <article key={c.id} aria-label={c.name}>
              <div>
                <div className="row wrap">
                  <h2>{c.name}</h2>
                  <small className="muted">{c._count?.posts ?? 0} bài</small>
                </div>
                {c.description && <Description text={c.description} />}
              </div>
              <div className={`row ${styles.actions}`}>
                <Link
                  href={{ pathname: "/insights", query: { campaign: c.name } }}
                  className="text-action"
                  aria-label={`Báo cáo của ${c.name}`}
                >
                  <BarChart3 size={17} aria-hidden /> Báo cáo
                </Link>
                {writable && (
                  <button
                    className="btn secondary small"
                    aria-label={`Chỉnh sửa ${c.name}`}
                    onClick={() => {
                      setEditing(c);
                      dialog.current?.showModal();
                    }}
                  >
                    <Pencil size={16} aria-hidden /> Chỉnh sửa
                  </button>
                )}
              </div>
            </article>
          ))}
          {!filtered.length && (
            <Empty>Không tìm thấy chiến dịch phù hợp.</Empty>
          )}
          {limit < filtered.length && (
            <button
              className="btn secondary"
              onClick={() => setLimit(limit + batchSize)}
            >
              Xem thêm chiến dịch
            </button>
          )}
        </section>
      )}
      {data?.length === 0 && (
        <Empty>
          Chưa có chiến dịch.{writable && " Hãy tạo chiến dịch đầu tiên."}
        </Empty>
      )}
      {writable && (
        <dialog
          ref={dialog}
          aria-labelledby="campaign-heading"
          className="page-search"
          onCancel={(event) => {
            if (busy) event.preventDefault();
          }}
          onClose={() => {
            setError("");
            setEditing(null);
          }}
        >
          <div className="row between mb">
            <h2 id="campaign-heading">
              {editing ? "Chỉnh sửa chiến dịch" : "Tạo chiến dịch"}
            </h2>
            <button
              type="button"
              className="icon-button"
              aria-label="Đóng"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              <X size={20} />
            </button>
          </div>
          <Notice error={actionError} />
          <form
            key={editing?.id || "new"}
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const form = e.currentTarget;
              setBusy(true);
              setError("");
              try {
                await send(
                  editing ? `/campaigns/${editing.id}` : "/campaigns",
                  editing ? "PATCH" : "POST",
                  { name: f.get("name"), description: f.get("description") },
                );
                setMessage("Đã lưu chiến dịch.");
                if (!editing) {
                  setQuery("");
                  setLimit(batchSize);
                }
                setEditing(null);
                form.reset();
                dialog.current?.close();
                refresh();
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="field">
              <label htmlFor="campaign-name">Tên chiến dịch</label>
              <input
                id="campaign-name"
                name="name"
                maxLength={160}
                required
                defaultValue={editing?.name}
              />
            </div>
            <div className="field">
              <label htmlFor="campaign-description">
                Mục tiêu và thông tin đã xác minh
              </label>
              <textarea
                id="campaign-description"
                name="description"
                rows={6}
                maxLength={3000}
                defaultValue={editing?.description || ""}
                placeholder="Sản phẩm, thông điệp, sự kiện và các dữ kiện được phép sử dụng…"
              />
            </div>
            <div className="row">
              <button className="btn" disabled={busy}>
                {busy ? "Đang lưu…" : "Lưu chiến dịch"}
              </button>
              {editing && (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => dialog.current?.close()}
                >
                  Hủy
                </button>
              )}
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
