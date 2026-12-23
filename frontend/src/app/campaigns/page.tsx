"use client";
import { CoffeeIllustration } from "@/components/brand";
import { Pencil, Plus, X, CalendarDays } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { useResource, send, errorMessage } from "@/lib/api";
import type { Campaign } from "@/lib/types";
import { PageTitle, Notice, Empty } from "@/components/ui";
import { useAuth } from "@/components/shell";
export default function CampaignsPage() {
  const { data, error, refresh } = useResource<Campaign[]>("/campaigns");
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [actionError, setError] = useState("");
  const user = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const writable = user?.role !== "REVIEWER";
  return (
    <>
      <PageTitle
        title="Chiến dịch"
        description="Nhóm các bài PR theo mục tiêu và cung cấp ngữ cảnh thống nhất cho AI."
      >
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
      </PageTitle>
      <Notice error={error} message={message} />
      <section className="campaign-list">
        {data?.map((c, index) => (
          <article className="card" key={c.id}>
            <div className="row between wrap">
              <h2>{c.name}</h2>
              <span className="badge">{c._count?.posts || 0} bài</span>
            </div>
            <CoffeeIllustration variant={index} />
            <p className="muted prose-content">
              {c.description || "Chưa có mô tả."}
            </p>
            <div className="row between wrap">
              {writable && (
                <button
                  className="btn secondary small"
                  onClick={() => {
                    setEditing(c);
                    dialog.current?.showModal();
                  }}
                >
                  <Pencil size={16} />
                  Chỉnh sửa
                </button>
              )}
              <Link href="/planning" className="text-action">
                <CalendarDays size={17} />
                Lịch đăng
              </Link>
            </div>
          </article>
        ))}
        {data?.length === 0 && (
          <Empty>Chưa có chiến dịch. Hãy tạo chiến dịch đầu tiên.</Empty>
        )}
      </section>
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
