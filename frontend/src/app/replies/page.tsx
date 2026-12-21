"use client";
import { useState } from "react";
import { useResource, send, errorMessage } from "@/lib/api";
import type { ReplyDecision, ReplyReviewStatus } from "@/lib/types";
import {
  PageTitle,
  Notice,
  Badge,
  Empty,
  dateTime,
} from "@/components/ui";
import { useAuth } from "@/components/shell";

const reasons = new Map([
  ["ADVICE_CONFIG_CHANGED", "Cấu hình kênh đã thay đổi hoặc kênh đã tắt."],
  ["MESSENGER_WINDOW_CLOSED", "Đã hết thời hạn trả lời tin nhắn Messenger."],
  ["MISSING_APPROVED_SOURCES", "Chưa đủ nguồn đã duyệt để trả lời."],
  ["KNOWLEDGE_CONFLICT", "Các nguồn mâu thuẫn. Cần xác minh thông tin trước khi trả lời."],
  ["AI_NOT_PASSED", "AI chưa phân loại được nội dung hoặc chưa xác minh được câu trả lời."],
  ["KEYWORD_CONFLICT", "Nhiều luật từ khóa cùng khớp và cho kết quả khác nhau."],
  ["HUMAN_REVIEW_REQUIRED", "Nội dung cần người phụ trách xem xét trực tiếp."],
  ["KEYWORD_REPLY_REQUIRES_REVIEW", "Câu trả lời theo luật từ khóa cần được duyệt trước khi gửi."],
  ["SOURCE_AND_REVIEW_PASSED", "Nguồn và nội dung đã qua kiểm tra tự động."],
  ["MODE_REQUIRES_REVIEW", "Chế độ bán tự động yêu cầu người duyệt trước khi gửi."],
  ["SOURCE_CHANGED", "Nguồn đã đổi phiên bản hoặc không còn hiệu lực."],
  ["RISK_REQUIRES_REVIEW", "Nội dung có dấu hiệu rủi ro, cần người phụ trách xử lý."],
]);

const intents = {
  INFORMATION: "Hỏi thông tin",
  PURCHASE: "Quan tâm mua hàng",
  COMPLAINT: "Khiếu nại",
  OTHER: "Khác",
};

function snapshotMismatch(d: ReplyDecision) {
  const snapshot = d.sourceSnapshot;
  return (snapshot?.pageId != null && snapshot.pageId !== d.pageId) ||
    (d.adviceKey && snapshot?.requestId != null && snapshot.requestId !== d.adviceKey) ||
    snapshot?.sources?.some(s => s.pageId != null && s.pageId !== d.pageId);
}

function ReviewContext({ decision: d }: { decision: ReplyDecision }) {
  if (snapshotMismatch(d))
    return <Notice error="Mã yêu cầu hoặc Page của nguồn không khớp. Hãy kiểm tra lại phản hồi." />;

  // Manually entered decisions may have arbitrary metadata. Only an inbound
  // linked to this exact request carries the workflow's classification.
  const snapshot = d.sourceSnapshot;
  const linked = d.adviceKey && snapshot?.requestId === d.adviceKey;
  const labels = linked ? snapshot.classification : null;
  const sources = snapshot?.sources;
  const reason = d.reason ? reasons.get(d.reason) ?? d.reason : null;
  const pending = d.status === "PENDING" && d.decision !== "SKIPPED";

  return (
    <div className="mb">
      {d.adviceKey && (
        <>
          <div className="row wrap">
            <span>Cảm xúc <Badge value={labels?.sentiment ?? "UNKNOWN"} /></span>
            <span>Ý định <span className="badge">{labels?.intent ? intents[labels.intent] : "Chưa đánh giá"}</span></span>
            <span>Rủi ro <Badge value={labels?.risk ?? "UNKNOWN"} /></span>
            {labels?.sensitive && <span className="badge danger">Nhạy cảm</span>}
          </div>
          <p className="hint prose-content">Mã yêu cầu <code>{d.adviceKey}</code></p>
        </>
      )}
      {reason && (
        <p className="prose-content mt">
          <strong>{pending ? "Lý do chờ duyệt" : "Lý do"}</strong> · {reason}
        </p>
      )}
      {d.ruleId && <p className="hint prose-content">Luật áp dụng · {d.ruleId}</p>}
      {!sources?.length ? (
        <p className="hint">Không có nguồn tri thức đi kèm.</p>
      ) : (
        <details className="mt">
          <summary>Nguồn khi soạn phản hồi ({sources.length})</summary>
          <ol>
            {sources.map((source, i) => (
              <li key={source.id + "-" + i} className="prose-content">
                <strong>{linked && source.title ? source.title : source.id}</strong> · v{source.version}
                {linked && source.locator && <> · {source.locator}</>}
                {linked && source.excerpt && <p>{source.excerpt}</p>}
                {linked && source.title && <p className="hint">ID phiên bản <code>{source.id}</code></p>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function SendResult({ decision }: { decision: ReplyDecision }) {
  if (!decision.sendStatus) return <span className="muted">Chưa có lượt gửi</span>;
  return (
    <div>
      <Badge value={decision.sendStatus === "PENDING" ? "QUEUED" : decision.sendStatus} />
      {decision.externalReplyId && <p className="hint">Mã phản hồi Facebook {decision.externalReplyId}</p>}
      {decision.sendError && <p className="hint">{decision.sendError}</p>}
    </div>
  );
}

function DecisionCard({
  decision: d,
  refresh,
  canReview,
}: {
  decision: ReplyDecision;
  refresh: () => void;
  canReview: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState<{ kind: "edit" | "reject"; version: string } | null>(null);
  const actionable = d.status === "PENDING";
  const version = d.updatedAt ?? d.createdAt;
  const activeDraft = canReview && actionable && draft?.version === version ? draft : null;
  const editing = activeDraft?.kind === "edit";
  const rejecting = activeDraft?.kind === "reject";
  async function act(
    path: string,
    method: string,
    body: Record<string, unknown>,
    expectedStatus: ReplyReviewStatus,
    okMessage: string,
  ) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const updated = await send<ReplyDecision>(path, method, {
        ...body,
        expectedUpdatedAt: d.updatedAt ? activeDraft?.version ?? d.updatedAt : undefined,
      });
      if (updated.status !== expectedStatus) {
        setError("Quyết định này đã được xử lý. Danh sách đang được cập nhật.");
        return;
      }
      setMessage(okMessage);
      setDraft(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      refresh();
      setBusy(false);
    }
  }
  return (
    <article className="card">
      <div className="row between wrap mb">
        <div className="row wrap">
          <Badge value={d.channel} />
          <Badge value={d.mode} />
          <Badge value={d.decision} />
          <Badge value={d.status} />
        </div>
        <small className="muted">{dateTime(d.createdAt)}</small>
      </div>
      <ReviewContext decision={d} />
      <div className="grid two">
        <div>
          <strong>Bản gốc (khách gửi)</strong>
          <p className="prose-content mt">{d.inboundText}</p>
        </div>
        <div>
          <strong>Reply đề xuất</strong>
          {editing ? (
            <form
              className="mt"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void act(
                  `/reply-decisions/${d.id}`,
                  "PATCH",
                  { replyText: f.get("replyText") },
                  "PENDING",
                  "Đã lưu nội dung reply.",
                );
              }}
            >
              <label htmlFor={`reply-edit-${d.id}`}>Nội dung reply</label>
              <textarea
                id={`reply-edit-${d.id}`}
                name="replyText"
                defaultValue={d.replyText || ""}
                rows={4}
                maxLength={2000}
                required
                disabled={busy}
              />
              <div className="row wrap mt">
                <button className="btn small" disabled={busy}>
                  {busy ? "Đang lưu…" : "Lưu nội dung reply"}
                </button>
                <button
                  type="button"
                  className="btn secondary small"
                  disabled={busy}
                  onClick={() => setDraft(null)}
                >
                  Hủy
                </button>
              </div>
            </form>
          ) : (
            <p className="prose-content mt">{d.replyText || "—"}</p>
          )}
        </div>
      </div>
      {d.escalatedAt && <p className="hint mt">Đã chuyển cấp lúc {dateTime(d.escalatedAt)}</p>}
      {d.sendStatus && (
        <div className="mt">
          <strong>Trạng thái gửi</strong>
          <SendResult decision={d} />
        </div>
      )}
      <Notice error={error} message={message} />
      {canReview && actionable && !editing && !rejecting && (
        <div className="row wrap mt">
          <button
            className="btn secondary small"
            disabled={busy}
            onClick={() => setDraft({ kind: "edit", version })}
          >
            Sửa reply
          </button>
          <button
            className="btn small"
            disabled={busy || !d.replyText || snapshotMismatch(d) || ["NEEDS_HUMAN", "SKIPPED"].includes(d.decision)}
            onClick={() => {
              if (d.adviceKey) {
                const destination = d.channel === "COMMENT"
                  ? "phản hồi công khai dưới bình luận Facebook"
                  : "tin nhắn riêng tới người đã nhắn qua Messenger";
                if (!window.confirm(`Xác nhận duyệt để hệ thống gửi ${destination}?`)) return;
              }
              void act(
                `/reply-decisions/${d.id}/approve`,
                "POST",
                d.adviceKey ? { confirmSend: true } : {},
                "APPROVED",
                d.adviceKey ? "Đã duyệt và đưa phản hồi vào hàng gửi." : "Đã duyệt quyết định phản hồi.",
              );
            }}
          >
            {d.adviceKey ? "Duyệt để gửi" : "Duyệt"}
          </button>
          <button
            className="btn danger small"
            disabled={busy}
            onClick={() => setDraft({ kind: "reject", version })}
          >
            Từ chối
          </button>
        </div>
      )}
      {rejecting && (
        <form
          className="mt"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void act(
              `/reply-decisions/${d.id}/reject`,
              "POST",
              { reason: f.get("reason") },
              "REJECTED",
              "Đã từ chối quyết định phản hồi.",
            );
          }}
        >
          <label htmlFor={`reject-${d.id}`}>Lý do từ chối</label>
          <textarea
            id={`reject-${d.id}`}
            name="reason"
            rows={2}
            maxLength={1000}
            required
            disabled={busy}
          />
          <div className="row wrap mt">
            <button className="btn danger small" disabled={busy}>
              {busy ? "Đang gửi…" : "Xác nhận từ chối"}
            </button>
            <button
              type="button"
              className="btn secondary small"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              Hủy
            </button>
          </div>
        </form>
      )}
      {!canReview && (
        <p className="hint mt">
          Chỉ người duyệt hoặc quản trị viên được sửa, duyệt hoặc từ chối quyết
          định phản hồi.
        </p>
      )}
      {canReview && d.decision === "NEEDS_HUMAN" && actionable && (
        <p className="hint mt">
          Phản hồi cần người xử lý. Bạn có thể sửa hoặc từ chối sau khi xem lý do chờ duyệt.
        </p>
      )}
      {canReview && actionable && draft && draft.version !== version && (
        <p className="hint mt">Nội dung đã thay đổi. Hãy mở lại thao tác để xem phiên bản mới.</p>
      )}
    </article>
  );
}
export default function RepliesPage() {
  const [tab, setTab] = useState<"queue" | "history">("queue");
  const [channel, setChannel] = useState("");
  const [status, setStatus] = useState("");
  const params = new URLSearchParams();
  if (channel) params.set("channel", channel);
  if (status) params.set("status", status);
  const query = params.toString();
  return (
    <>
      <PageTitle
        title="Hàng duyệt trả lời"
        description="Xem nguồn và duyệt phản hồi cho bình luận hoặc tin nhắn Messenger."
      />
      <div className="card mb">
        <div className="row wrap">
          <div className="field">
            <label htmlFor="filter-channel">Kênh</label>
            <select
              id="filter-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
            >
              <option value="">Tất cả kênh</option>
              <option value="COMMENT">Bình luận</option>
              <option value="MESSENGER">Messenger</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="filter-status">Trạng thái duyệt</label>
            <select
              id="filter-status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">Tất cả trạng thái</option>
              <option value="PENDING">Chờ xử lý</option>
              <option value="APPROVED">Đã duyệt</option>
              <option value="REJECTED">Từ chối</option>
            </select>
          </div>
        </div>
      </div>
      <div className="tabs">
        <button
          className={tab === "queue" ? "active" : ""}
          aria-pressed={tab === "queue"}
          onClick={() => setTab("queue")}
        >
          Chi tiết & thao tác
        </button>
        <button
          className={tab === "history" ? "active" : ""}
          aria-pressed={tab === "history"}
          onClick={() => setTab("history")}
        >
          Lịch sử & đối soát
        </button>
      </div>
      <ReplyDecisionResults key={query} query={query} tab={tab} />
    </>
  );
}

function ReplyDecisionResults({ query, tab }: { query: string; tab: "queue" | "history" }) {
  const user = useAuth();
  const canReview = user?.role === "ADMIN" || user?.role === "REVIEWER";
  const { data, error, loading, refresh } = useResource<ReplyDecision[]>(
    `/reply-decisions${query ? `?${query}` : ""}`,
    8000,
  );
  if (!data && error) return <Notice error={error} />;
  const decisions = data || [];
  return (
    <>
      <Notice error={error} />
      {tab === "queue" ? (
        <div className="stack">
          {decisions.length ? (
            decisions.map((d) => (
              <DecisionCard
                key={d.id}
                decision={d}
                refresh={refresh}
                canReview={canReview}
              />
            ))
          ) : (
            <Empty>
              {loading
                ? "Đang tải hàng duyệt trả lời…"
                : "Không có quyết định phản hồi nào khớp bộ lọc."}
            </Empty>
          )}
        </div>
      ) : (
        <div className="card">
          <p className="hint mb">
            Các lượt gửi cần đối soát sẽ hiển thị cùng kết quả duyệt.
          </p>
          {decisions.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Thời điểm tạo</th>
                    <th>Kênh</th>
                    <th>Bản gốc</th>
                    <th>Trạng thái</th>
                    <th>Người duyệt</th>
                    <th>Thời điểm duyệt</th>
                    <th>Mã yêu cầu</th>
                    <th>Mã nội dung gốc</th>
                    <th>Đối soát gửi</th>
                  </tr>
                </thead>
                <tbody>
                  {decisions.map((d) => (
                    <tr key={d.id}>
                      <td>{dateTime(d.createdAt)}</td>
                      <td>
                        <Badge value={d.channel} />
                      </td>
                      <td>
                        {d.inboundText.slice(0, 100)}
                        {d.inboundText.length > 100 ? "…" : ""}
                      </td>
                      <td>
                        <Badge value={d.status} />
                      </td>
                      <td>{d.reviewedBy || "—"}</td>
                      <td>
                        {d.reviewedAt ? dateTime(d.reviewedAt) : "—"}
                      </td>
                      <td>{d.adviceKey || "—"}</td>
                      <td>{d.inboundId || "—"}</td>
                      <td>
                        <SendResult decision={d} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>
              {loading
                ? "Đang tải lịch sử…"
                : "Chưa có lịch sử quyết định phản hồi."}
            </Empty>
          )}
        </div>
      )}
    </>
  );
}
