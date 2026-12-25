"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ExternalLink, RefreshCw } from "lucide-react";
import styles from "./facebook.module.css";
import { displayError } from "@/lib/presentation";
import { useAuth } from "@/components/shell";
import { useResource, send, errorMessage } from "@/lib/api";
import { Notice, dateTime } from "@/components/ui";
import type { Post, ReviewComment } from "@/lib/types";

export function FacebookPostControls({
  post,
  refresh,
}: {
  post: Post;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const user = useAuth();
  const s = post.schedule;
  if (s?.target !== "FACEBOOK") return null;
  const snapshot = s.metricSnapshots?.[0];
  const metrics = [
    ["Cảm xúc", snapshot?.metrics.reactions],
    ["Bình luận", snapshot?.metrics.comments],
    ["Chia sẻ", snapshot?.metrics.shares],
    ["Lượt xem", snapshot?.metrics.views],
  ] as const;
  async function sync(kind: string) {
    setBusy(true);
    setError("");
    try {
      await send(`/facebook/schedules/${s!.id}/${kind}`);
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.insights} aria-label="Thống kê Facebook">
      {s.permalink ? (
        <a href={s.permalink} target="_blank" rel="noreferrer">
          Xem bài trên Facebook <ExternalLink size={15} aria-hidden />
        </a>
      ) : (
        <strong>Thống kê Facebook</strong>
      )}
      {snapshot && (
        <>
          <dl className={styles.metrics}>
            {metrics.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value?.toLocaleString("vi-VN") ?? "—"}</dd>
              </div>
            ))}
          </dl>
          <p className="hint">
            Số liệu tích lũy đến {dateTime(snapshot.capturedAt)}
            {metrics.some(([, value]) => value == null) && (
              <span className="block">— Chưa có số liệu từ Facebook</span>
            )}
          </p>
          {snapshot.metrics.insightsError && (
            <p className="hint">
              Thống kê · {displayError(snapshot.metrics.insightsError)}
            </p>
          )}
        </>
      )}
      <p className="hint">
        {s.commentsSyncedAt
          ? `Đồng bộ bình luận lúc ${dateTime(s.commentsSyncedAt)}`
          : "Chưa đồng bộ bình luận"}
      </p>
      <Notice error={error || s.commentSyncError || ""} />
      {(user?.role === "ADMIN" || user?.role === "REVIEWER") && (
        <div className="row wrap mt">
          <button
            className="btn secondary small"
            disabled={busy}
            onClick={() => void sync("comments")}
          >
            Đồng bộ bình luận
          </button>
          <button
            className="btn secondary small"
            disabled={busy}
            onClick={() => void sync("metrics")}
          >
            Lấy số liệu Facebook
          </button>
        </div>
      )}
    </section>
  );
}

export function FacebookReplyDelivery({
  comment: c,
  refresh,
}: {
  comment: ReviewComment;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const user = useAuth(),
    r = c.facebookReply;
  if (!r) return null;
  const labels: Record<string, string> = {
    PENDING: "Đã duyệt, chờ gửi Facebook",
    SENDING: "Đang gửi Facebook",
    SENT: "Đã gửi Facebook",
    FAILED: "Gửi Facebook thất bại",
    UNCERTAIN: "Chưa rõ kết quả gửi — cần đối soát",
    CANCELLED: "Đã hủy gửi",
  };
  const changed = r.sourceHash !== c.sourceHash;
  async function act(action: string, body: unknown) {
    setBusy(true);
    setError("");
    try {
      await send(`/facebook/replies/${r!.id}/${action}`, "POST", body);
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="notice info mt">
      <strong>{labels[r.status] || "Cần kiểm tra trạng thái gửi"}</strong>
      {r.automatic && (
        <p className="hint">Gửi theo mẫu đã được quản trị viên bật.</p>
      )}
      <Notice error={r.error ?? ""} />
      {changed && (
        <p>
          Bình luận đã đổi sau khi duyệt; phản hồi này thuộc phiên bản trước.
        </p>
      )}
      {c.remoteDeleted && <p>Bình luận đã bị xóa trên Facebook.</p>}
      {r.status === "FAILED" &&
        !changed &&
        !c.remoteDeleted &&
        (user?.role === "ADMIN" || user?.role === "REVIEWER") && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act("retry", {
                confirmFacebook: true,
                sourceHash: c.sourceHash,
              });
            }}
          >
            <label className="mt">
              <input type="checkbox" required disabled={busy} /> Tôi xác nhận
              gửi lại phản hồi này lên Facebook.
            </label>
            <button className="btn secondary small mt" disabled={busy}>
              Thử gửi lại
            </button>
          </form>
        )}
      {r.status === "UNCERTAIN" && user?.role === "ADMIN" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act("reconcile", {
              externalId: new FormData(e.currentTarget).get("externalId"),
            });
          }}
        >
          <label className="mt">
            Mã phản hồi trên Facebook để đối soát
            <input
              name="externalId"
              required
              pattern="[0-9]+_[0-9]+"
              disabled={busy}
            />
          </label>
          <button className="btn secondary small mt" disabled={busy}>
            Kiểm tra và xác nhận đã gửi
          </button>
        </form>
      )}
      <Notice error={error} />
    </div>
  );
}

export function FacebookSettings() {
  const user = useAuth();
  const { data, error, loading, refreshing, refresh } = useResource<{
    pageName: string;
    userTokenExpiresAt: string | null;
  }>(user?.role === "ADMIN" ? "/facebook/status" : null);
  if (user?.role !== "ADMIN") return null;
  return (
    <section className="card">
      <div className="row between wrap">
        <h2>Kết nối Facebook</h2>
        <button
          className="icon-button"
          type="button"
          aria-label="Kiểm tra kết nối"
          title="Kiểm tra kết nối"
          disabled={loading || refreshing}
          onClick={refresh}
        >
          <RefreshCw size={17} aria-hidden />
        </button>
      </div>
      <Notice error={error} />
      {loading || refreshing ? (
        <p role="status">Đang kiểm tra kết nối…</p>
      ) : (
        !error &&
        data && (
          <>
            <div className="row wrap">
              <strong>{data.pageName}</strong>
              <span className="badge good">Đã kết nối</span>
            </div>
            {data.userTokenExpiresAt && (
              <p className="hint">
                Quyền truy cập của tài khoản hết hạn lúc{" "}
                {dateTime(data.userTokenExpiresAt)}.
              </p>
            )}
          </>
        )
      )}
      <Link href="/settings/automation#greetings" className="text-action">
        Cài đặt lời chào tự động <ArrowRight size={16} aria-hidden />
      </Link>
      <MessengerHistory />
    </section>
  );
}

type Message = {
  id: string;
  senderName: string;
  incomingText: string;
  incomingAt: string;
  replyText: string;
  status: string;
  error: string | null;
};
const greetings: Record<string, string> = {
  PENDING: "Chờ gửi",
  SENDING: "Đang gửi",
  SENT: "Đã gửi",
  FAILED: "Gửi thất bại",
  UNCERTAIN: "Cần kiểm tra hộp thư trước khi gửi lại",
  SKIPPED: "Đã bỏ qua lời chào",
  HUMAN: "Cần người phụ trách",
  CANCELLED: "Đã hủy",
};

function MessengerHistory() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(5);
  const config = useResource<{
    messengerEnabled: boolean;
    messengerSyncError: string | null;
    messengerSyncedAt: string | null;
  }>(open ? "/facebook/automation" : null);
  const history = useResource<Message[]>(
    open ? "/facebook/inbox" : null,
    10000,
  );
  async function sync() {
    if (busy || !config.data?.messengerEnabled) return;
    setBusy(true);
    setError("");
    try {
      await send("/facebook/inbox/sync");
      config.refresh();
      history.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Lịch sử lời chào Messenger</summary>
      <Notice
        error={
          error ||
          config.error ||
          config.data?.messengerSyncError ||
          history.error
        }
      />
      {config.data?.messengerSyncedAt && (
        <p className="hint">
          Đồng bộ gần nhất · {dateTime(config.data.messengerSyncedAt)}
        </p>
      )}
      {config.data?.messengerEnabled && (
        <button
          type="button"
          className="btn secondary small mt"
          disabled={busy}
          onClick={sync}
        >
          {busy ? "Đang đồng bộ…" : "Đồng bộ hộp thư"}
        </button>
      )}
      {history.loading && <p role="status">Đang tải lịch sử…</p>}
      {history.data?.length === 0 && (
        <p className="hint">Chưa có tin nhắn mới thuộc luồng tự động.</p>
      )}
      {history.data?.slice(0, limit).map((message) => (
        <details className={styles.greeting} key={message.id}>
          <summary>
            {message.senderName && !/^[\d_]+$/.test(message.senderName)
              ? message.senderName
              : "Người nhắn"}
            <small>
              {greetings[message.status] || "Chưa rõ trạng thái gửi"} ·{" "}
              {dateTime(message.incomingAt)}
            </small>
          </summary>
          <p className="prose-content">
            {message.incomingText || "Tin nhắn không có văn bản"}
          </p>
          {message.replyText && message.status !== "SKIPPED" && (
            <p className="reply">{message.replyText}</p>
          )}
          {message.error &&
            (["SKIPPED", "HUMAN", "CANCELLED"].includes(message.status) ? (
              <p className="hint">{displayError(message.error)}</p>
            ) : (
              <Notice error={message.error} />
            ))}
        </details>
      ))}
      {(history.data?.length ?? 0) > limit && (
        <button
          type="button"
          className="text-action"
          onClick={() => setLimit(limit + 5)}
        >
          Xem thêm tin nhắn
        </button>
      )}
    </details>
  );
}
