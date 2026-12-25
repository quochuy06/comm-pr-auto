"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ExternalLink, FilePlus2, Save } from "lucide-react";
import styles from "../studio.module.css";
import { useResource, send, errorMessage } from "@/lib/api";
import type { PrConfig, PrContent, PrOutbox } from "@/lib/types";
import { PageTitle, Notice, Badge, Empty, dateTime } from "@/components/ui";
import { displayError } from "@/lib/presentation";
import { useAuth } from "@/components/shell";
function PrConfigCard() {
  const { data: config, error, refresh } = useResource<PrConfig>("/pr/config");
  const user = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState("");
  const [message, setMessage] = useState("");
  return (
    <section className="card">
      <h2>Chế độ PR</h2>
      {config ? (
        <div className="row wrap">
          <Badge value={config.mode} />
          {config.pageId === "default" && (
            <span className="muted">Mô phỏng</span>
          )}
        </div>
      ) : (
        <Empty>{error ? "Không tải được cấu hình PR." : "Đang tải…"}</Empty>
      )}
      <Notice error={actionError || error} message={message} />
      {isAdmin && config ? (
        <form
          key={`${config.version}:${config.mode}`}
          className="mt"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            setBusy(true);
            setError("");
            setMessage("");
            try {
              await send("/pr/config", "PUT", {
                mode: f.get("mode"),
                version: config.version,
              });
              setMessage("Đã lưu chế độ PR.");
              refresh();
            } catch (err) {
              setError(errorMessage(err));
              refresh();
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="field">
            <label htmlFor="pr-mode">Đổi chế độ PR</label>
            <select
              id="pr-mode"
              name="mode"
              defaultValue={config.mode}
              disabled={busy}
            >
              <option value="OFF">Tắt</option>
              <option value="SEMI_AUTO">Bán tự động</option>
              <option value="AUTO">Tự động</option>
            </select>
          </div>
          <button className="btn" disabled={busy}>
            <Save size={17} aria-hidden />
            {busy ? "Đang lưu…" : "Lưu chế độ PR"}
          </button>
        </form>
      ) : null}
    </section>
  );
}
function PrContentCard() {
  const {
    data: contents,
    error,
    loading,
    refresh,
  } = useResource<PrContent[]>("/pr/content", 8000);
  const user = useAuth();
  const canCreate = user?.role === "ADMIN" || user?.role === "EDITOR";
  const canApprove = user?.role === "ADMIN" || user?.role === "REVIEWER";
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState("");
  const [message, setMessage] = useState("");
  const [limit, setLimit] = useState(5);
  const [editing, setEditing] = useState<PrContent | null>(null);
  async function act(
    path: string,
    body: unknown,
    okMessage: string,
    method: "POST" | "PATCH" = "POST",
  ) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await send(path, method, body);
      setMessage(okMessage);
      refresh();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      refresh();
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card">
      <h2>Nội dung bình luận</h2>
      <Notice error={actionError || error} message={message} />
      {canCreate ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            const created = await act(
              "/pr/content",
              { text: f.get("text") },
              "Đã tạo nội dung PR (bản nháp).",
            );
            if (created) form.reset();
          }}
        >
          <label htmlFor="pr-text">Nội dung PR mới</label>
          <textarea
            id="pr-text"
            name="text"
            rows={5}
            placeholder="Viết bình luận của Page cho bài đăng…"
            maxLength={2000}
            required
            disabled={busy}
          />
          <p className="hint mb">
            Bình luận được lưu dưới dạng nháp. Sau khi duyệt, bạn có thể chọn
            bình luận khi đặt lịch.
          </p>
          <button className="btn" disabled={busy}>
            <FilePlus2 size={17} aria-hidden />
            {busy ? "Đang gửi…" : "Tạo nội dung PR"}
          </button>
        </form>
      ) : null}
      <div className="stack mt">
        {contents?.length ? (
          contents.slice(0, limit).map((c) => (
            <article className="comment" key={c.id}>
              <div className="row between wrap">
                <div className="row wrap">
                  <Badge value={c.status} />
                  <span className="muted compact">Bản {c.version}</span>
                  {c.pageId === "default" && (
                    <span className="muted compact">Mô phỏng</span>
                  )}
                </div>
                <small className="muted">{dateTime(c.createdAt)}</small>
              </div>
              {editing?.id === c.id ? (
                <form
                  key={`${editing.id}:${editing.version}`}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const text = new FormData(e.currentTarget).get("text");
                    const saved = await act(
                      `/pr/content/${editing.id}`,
                      { text, expectedVersion: editing.version },
                      "Đã lưu nội dung. Phiên bản có thay đổi cần được duyệt lại.",
                      "PATCH",
                    );
                    if (saved) setEditing(null);
                  }}
                >
                  <label htmlFor={`pr-edit-${c.id}`}>
                    Sửa nội dung phiên bản {editing.version}
                  </label>
                  <textarea
                    id={`pr-edit-${c.id}`}
                    name="text"
                    defaultValue={editing.text}
                    rows={3}
                    maxLength={2000}
                    required
                    disabled={busy}
                  />
                  <div className="actions">
                    <button className="btn small" disabled={busy}>
                      Lưu
                    </button>
                    <button
                      className="btn secondary small"
                      type="button"
                      onClick={() => setEditing(null)}
                      disabled={busy}
                    >
                      Hủy
                    </button>
                  </div>
                </form>
              ) : (
                <p className="prose-content mt">{c.text || "—"}</p>
              )}
              {c.status !== "ARCHIVED" && editing?.id !== c.id && (
                <div className="actions">
                  {canCreate && (
                    <button
                      className="btn secondary small"
                      type="button"
                      disabled={busy}
                      onClick={() => setEditing(c)}
                    >
                      Sửa nội dung
                    </button>
                  )}
                  {canApprove && c.approvedVersion !== c.version && (
                    <button
                      className="btn small"
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          `/pr/content/${c.id}/approve`,
                          { expectedVersion: c.version },
                          `Đã duyệt nội dung PR phiên bản ${c.version}.`,
                        )
                      }
                    >
                      Duyệt phiên bản {c.version}
                    </button>
                  )}
                </div>
              )}
            </article>
          ))
        ) : (
          <Empty>{loading ? "Đang tải…" : "Chưa có nội dung PR nào."}</Empty>
        )}
        {(contents?.length ?? 0) > limit && (
          <button
            type="button"
            className="btn secondary"
            onClick={() => setLimit(limit + 5)}
          >
            Xem thêm bình luận
          </button>
        )}
      </div>
    </section>
  );
}
function PrOutboxCard() {
  const {
    data: outbox,
    error,
    loading,
    refresh,
  } = useResource<PrOutbox[]>("/pr/outbox", 8000);
  const user = useAuth();
  const canConfirm = user?.role === "ADMIN" || user?.role === "REVIEWER";
  const [limit, setLimit] = useState(5);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  async function act(
    id: string,
    action: "confirm" | "reconcile",
    body: unknown,
    notice: string,
  ) {
    setBusy(true);
    setFormError("");
    setMessage("");
    try {
      await send(`/pr/outbox/${id}/${action}`, "POST", body);
      setMessage(notice);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      refresh();
      setBusy(false);
    }
  }
  const requiresAction = (item: PrOutbox) =>
    ["WAITING_APPROVAL", "UNCERTAIN"].includes(item.status);
  const items = outbox
    ?.slice()
    .sort((a, b) => Number(requiresAction(b)) - Number(requiresAction(a)));
  return (
    <section className="card">
      <h2>Hàng đợi gửi PR</h2>
      <Notice error={formError || error} message={message} />
      {items?.length ? (
        <div className={styles.outbox}>
          {items.slice(0, limit).map((o) => {
            const externalPost =
              o.publicationKey?.match(/^facebook:(\d+_\d+)$/)?.[1];
            return (
              <article key={o.id}>
                <div className="row between wrap">
                  <Badge value={o.status} />
                  <small className="muted">{dateTime(o.createdAt)}</small>
                </div>
                {o.pageId === "default" && <p className="hint">Bản mô phỏng</p>}
                {o.contentSnapshot && (
                  <p className="prose-content mt">{o.contentSnapshot.text}</p>
                )}
                {externalPost && (
                  <a
                    className="text-action"
                    target="_blank"
                    rel="noreferrer"
                    href={`https://www.facebook.com/${externalPost}`}
                  >
                    Xem bài đăng trên Facebook{" "}
                    <ExternalLink size={16} aria-hidden />
                  </a>
                )}
                {o.error && (
                  <p className="notice error">{displayError(o.error)}</p>
                )}
                {canConfirm &&
                  o.status === "WAITING_APPROVAL" &&
                  o.contentSnapshot && (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        void act(
                          o.id,
                          "confirm",
                          {
                            expectedVersion: o.contentSnapshot?.version,
                            confirmFacebook:
                              form.get("confirmFacebook") === "on",
                          },
                          "Đã xác nhận gửi bình luận PR.",
                        );
                      }}
                    >
                      <label className="check-row">
                        <input
                          name="confirmFacebook"
                          type="checkbox"
                          required
                        />{" "}
                        Gửi công khai phiên bản {o.contentSnapshot.version}
                      </label>
                      <button
                        type="submit"
                        className="btn small"
                        disabled={busy}
                      >
                        Xác nhận gửi
                      </button>
                    </form>
                  )}
                {user?.role === "ADMIN" && o.status === "UNCERTAIN" && (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      void act(
                        o.id,
                        "reconcile",
                        { externalId: form.get("externalId") },
                        "Đã xác minh bình luận trên Facebook.",
                      );
                    }}
                  >
                    <label htmlFor={`pr-verify-${o.id}`}>
                      Mã bình luận cần đối soát trên Facebook
                    </label>
                    <input
                      id={`pr-verify-${o.id}`}
                      name="externalId"
                      pattern="[0-9]+_[0-9]+"
                      maxLength={100}
                      required
                    />
                    <button
                      type="submit"
                      className="btn secondary small"
                      disabled={busy}
                    >
                      Đối soát
                    </button>
                  </form>
                )}
              </article>
            );
          })}
          {items.length > limit && (
            <button
              type="button"
              className="btn secondary"
              onClick={() => setLimit(limit + 5)}
            >
              Xem thêm trong hàng đợi
            </button>
          )}
        </div>
      ) : (
        <Empty>{loading ? "Đang tải…" : "Chưa có bình luận chờ gửi."}</Empty>
      )}
    </section>
  );
}
export default function StudioPrPage() {
  return (
    <>
      <PageTitle
        title="Bình luận PR của Page"
        description="Soạn và duyệt nội dung nội bộ trước khi gửi bình luận công khai dưới bài đăng."
      >
        <Link className="btn secondary" href="/studio">
          <ArrowLeft size={18} aria-hidden /> Quay lại Studio
        </Link>
      </PageTitle>
      <div className="split">
        <PrContentCard />
        <div className="stack">
          <PrConfigCard />
          <PrOutboxCard />
        </div>
      </div>
    </>
  );
}
