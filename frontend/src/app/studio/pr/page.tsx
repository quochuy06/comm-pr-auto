"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, FilePlus2, Save } from "lucide-react";
import styles from "../studio.module.css";
import { useResource, send, errorMessage } from "@/lib/api";
import type { PrConfig, PrContent, PrOutbox } from "@/lib/types";
import { PageTitle, Notice, Badge, Empty, dateTime } from "@/components/ui";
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
          <span>Chế độ hiện tại:</span>
          <Badge value={config.mode} />
          {config.pageId !== "default" && (
            <span className="muted">Page {config.pageId}</span>
          )}
          <span className="muted">
            Phiên bản cấu hình: {config.version ?? "—"}
          </span>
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
          <p className="hint mt">
            Nếu cấu hình vừa được thay đổi, trang sẽ tải lại để bạn kiểm tra
            trước khi lưu lần nữa.
          </p>
        </form>
      ) : !isAdmin ? (
        <p className="hint mt">Chỉ quản trị viên được đổi chế độ PR.</p>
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
          <p className="notice mt">
            Bạn đang tạo bản nháp nội bộ. Duyệt nội dung rồi chọn bình luận khi
            đặt lịch đăng bài.
          </p>
          <button className="btn" disabled={busy}>
            <FilePlus2 size={17} aria-hidden />
            {busy ? "Đang gửi…" : "Tạo nội dung PR"}
          </button>
        </form>
      ) : (
        <p className="hint">
          Chỉ quản trị viên hoặc biên tập viên được tạo nội dung PR.
        </p>
      )}
      <div className="stack mt">
        {contents?.length ? (
          contents.map((c) => (
            <article className="comment" key={c.id}>
              <div className="row between wrap">
                <div className="row wrap">
                  <Badge value={c.status} />
                  <span className="muted compact">
                    Phiên bản nội dung: {c.version ?? "—"}
                  </span>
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
              <p className="hint">
                Người tạo: {c.createdBy || "—"} · Người duyệt:{" "}
                {c.reviewedBy || "—"}
                {c.pageId === "default" &&
                  " · Bản dùng trong môi trường mô phỏng"}
              </p>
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
  return (
    <section className="card">
      <h2>Hàng đợi gửi PR</h2>
      <Notice error={formError || error} message={message} />
      {outbox?.length ? (
        <div className={styles.outbox}>
          <table aria-label="Hàng đợi gửi PR">
            <thead>
              <tr>
                <th>Thời điểm tạo</th>
                <th>Mã xuất bản</th>
                <th>Bài đăng</th>
                <th>Nội dung PR tại thời điểm tạo</th>
                <th>Trạng thái</th>
                <th>Mã Facebook</th>
                <th>Chi tiết</th>
              </tr>
            </thead>
            <tbody>
              {outbox.map((o) => (
                <tr key={o.id}>
                  <td data-label="Thời điểm tạo">{dateTime(o.createdAt)}</td>
                  <td data-label="Mã xuất bản">{o.publicationKey || "—"}</td>
                  <td data-label="Bài đăng">
                    {o.postId || "—"}
                    {o.scheduleId ? (
                      <>
                        <br />
                        <small className="muted">lịch: {o.scheduleId}</small>
                      </>
                    ) : null}
                  </td>
                  <td data-label="Nội dung PR tại thời điểm tạo">
                    {o.contentSnapshot?.text || "—"}
                    {o.contentId ? (
                      <>
                        <br />
                        <small className="muted">
                          nội dung: {o.contentId} · v
                          {o.contentSnapshot?.version ?? "—"}
                        </small>
                      </>
                    ) : null}
                  </td>
                  <td data-label="Trạng thái">
                    <Badge value={o.status} />
                  </td>
                  <td data-label="Mã Facebook">{o.externalId || "—"}</td>
                  <td data-label="Chi tiết">
                    {o.error ||
                      (o.status === "WAITING_APPROVAL"
                        ? "Chờ xác nhận gửi"
                        : "—")}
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
                              "Đã xác nhận. Workflow sẽ gửi comment PR.",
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
                            "Đã xác minh comment trên Facebook.",
                          );
                        }}
                      >
                        <label htmlFor={`pr-verify-${o.id}`}>
                          ID comment đã có trên Facebook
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
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>
          {loading ? "Đang tải…" : "Chưa có bản ghi PR nào trong hàng đợi gửi."}
        </Empty>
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
