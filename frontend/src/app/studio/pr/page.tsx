"use client";
import { useState } from "react";
import Link from "next/link";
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
      <h2>Chế độ PR của Page</h2>
      {config ? (
        <div className="row wrap">
          <span>Chế độ hiện tại:</span>
          <Badge value={config.mode} />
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
            <select id="pr-mode" name="mode" defaultValue={config.mode} disabled={busy}>
              <option value="OFF">Tắt</option>
              <option value="SEMI_AUTO">Bán tự động</option>
              <option value="AUTO">Tự động</option>
            </select>
          </div>
          <button className="btn" disabled={busy}>
            {busy ? "Đang lưu…" : "Lưu chế độ PR"}
          </button>
          <p className="hint mt">
            Nếu cấu hình vừa được thay đổi, trang sẽ tải lại để bạn kiểm tra
            trước khi lưu lần nữa.
          </p>
        </form>
      ) : !isAdmin ? (
        <p className="hint mt">
          Chỉ quản trị viên được đổi chế độ PR.
        </p>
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
  async function act(path: string, body: unknown, okMessage: string, method: "POST" | "PATCH" = "POST") {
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
      <h2>Nội dung PR của Page</h2>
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
            rows={3}
            maxLength={2000}
            required
            disabled={busy}
          />
          <button className="btn mt" disabled={busy}>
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
                  <label htmlFor={`pr-edit-${c.id}`}>Sửa nội dung phiên bản {editing.version}</label>
                  <textarea id={`pr-edit-${c.id}`} name="text" defaultValue={editing.text} rows={3} maxLength={2000} required disabled={busy} />
                  <div className="actions">
                    <button className="btn small" disabled={busy}>Lưu</button>
                    <button className="btn secondary small" type="button" onClick={() => setEditing(null)} disabled={busy}>Hủy</button>
                  </div>
                </form>
              ) : <p className="prose-content mt">{c.text || "—"}</p>}
              <p className="hint">
                Người tạo: {c.createdBy || "—"} · Người duyệt: {c.reviewedBy || "—"}
              </p>
              {c.status !== "ARCHIVED" && editing?.id !== c.id && (
                <div className="actions">
                  {canCreate && (
                    <button className="btn secondary small" type="button" disabled={busy} onClick={() => setEditing(c)}>
                      Sửa nội dung
                    </button>
                  )}
                  {canApprove && c.approvedVersion !== c.version && (
                    <button
                      className="btn small"
                      type="button"
                      disabled={busy}
                      onClick={() => void act(
                        `/pr/content/${c.id}/approve`,
                        { expectedVersion: c.version },
                        `Đã duyệt nội dung PR phiên bản ${c.version}.`,
                      )}
                    >
                      Duyệt phiên bản {c.version}
                    </button>
                  )}
                </div>
              )}
            </article>
          ))
        ) : (
          <Empty>
            {loading ? "Đang tải…" : "Chưa có nội dung PR nào."}
          </Empty>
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
  } = useResource<PrOutbox[]>("/pr/outbox", 8000);
  return (
    <section className="card">
      <h2>Hàng đợi gửi PR</h2>
      <Notice error={error} />
      {outbox?.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Thời điểm tạo</th>
                <th>Mã xuất bản</th>
                <th>Bài đăng</th>
                <th>Nội dung PR tại thời điểm tạo</th>
                <th>Trạng thái</th>
                <th>Mã Facebook</th>
                <th>Lỗi</th>
              </tr>
            </thead>
            <tbody>
              {outbox.map((o) => (
                <tr key={o.id}>
                  <td>{dateTime(o.createdAt)}</td>
                  <td>{o.publicationKey || "—"}</td>
                  <td>
                    {o.postId || "—"}
                    {o.scheduleId ? (
                      <>
                        <br />
                        <small className="muted">
                          lịch: {o.scheduleId}
                        </small>
                      </>
                    ) : null}
                  </td>
                  <td>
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
                  <td>
                    <Badge value={o.status} />
                  </td>
                  <td>{o.externalId || "—"}</td>
                  <td>{o.error || "—"}</td>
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
        title="Bình luận PR của Page (nội bộ)"
        description="Soạn và duyệt bình luận PR của Page dưới bài do hệ thống đăng."
      >
        <Link className="btn secondary" href="/studio">
          Quay lại Studio
        </Link>
      </PageTitle>
      <div className="stack">
        <PrConfigCard />
        <PrContentCard />
        <PrOutboxCard />
      </div>
    </>
  );
}
