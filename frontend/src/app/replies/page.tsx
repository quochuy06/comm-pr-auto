"use client";
import { SourceText } from "@/components/source-text";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  Check,
  Send,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Mail,
  MessageCircle,
  Workflow,
} from "lucide-react";
import { activityDetail } from "@/lib/activity";
import {
  displayError,
  displayFileName,
  sourceLocation,
} from "@/lib/presentation";
import { queueDate, ReviewQueue } from "../approval/review-queue";
import styles from "../approval/review.module.css";
import { useResource, send, errorMessage } from "@/lib/api";
import type { ReplyDecision, ReplyReviewStatus } from "@/lib/types";
import {
  PageTitle,
  Notice,
  Badge,
  Empty,
  dateTime,
  label,
} from "@/components/ui";
import { useAuth } from "@/components/shell";
import {
  canRequestSuggestion,
  deliveryNotice,
  explainReview,
  isCallNotice,
  messengerTiming,
  replyMenu,
  sendIssue,
  snapshotMismatch,
} from "./review";

const intents = {
  INFORMATION: "Hỏi thông tin",
  PURCHASE: "Quan tâm mua hàng",
  COMPLAINT: "Khiếu nại",
  OTHER: "Khác",
};

function ReviewContext({ decision: d }: { decision: ReplyDecision }) {
  if (snapshotMismatch(d))
    return (
      <Notice error="Nguồn này không khớp với yêu cầu hoặc trang hiện tại. Hãy kiểm tra lại phản hồi." />
    );

  // Manually entered decisions may have arbitrary metadata. Only an inbound
  // linked to this exact request carries the workflow's classification.
  const snapshot = d.sourceSnapshot;
  const linked = d.adviceKey && snapshot?.requestId === d.adviceKey;
  const labels = linked ? snapshot.classification : null;
  const sources = snapshot?.sources;
  const review = explainReview(d);
  const canSuggest = canRequestSuggestion(d);
  const purchase = d.suggestionKind === "ACKNOWLEDGEMENT" && canSuggest;

  return (
    <div className="mt">
      {review && review.blocked && !canSuggest && (
        <div className="notice error">
          <strong>{review.title}</strong>
          <p>
            {activityDetail(review.reason) ||
              "Hãy kiểm tra lại nguồn và nội dung gốc."}
          </p>
        </div>
      )}
      {purchase && d.replyText && !d.deliveryBlock && (
        <p className="hint">{review?.reason}</p>
      )}
      {labels && (
        <details className="mt">
          <summary>
            Đánh giá của AI · Rủi ro{" "}
            {label(labels.risk ?? "UNKNOWN").toLocaleLowerCase("vi-VN")}
          </summary>
          <div className="row wrap mt">
            <span>
              Cảm xúc <Badge value={labels?.sentiment ?? "UNKNOWN"} />
            </span>
            <span>
              Ý định{" "}
              <span className="badge">
                {labels?.intent ? intents[labels.intent] : "Chưa đánh giá"}
              </span>
            </span>
            <span>
              Rủi ro <Badge value={labels?.risk ?? "UNKNOWN"} />
            </span>
            {labels?.sensitive && (
              <span className="badge danger">Nhạy cảm</span>
            )}
          </div>
        </details>
      )}
      {review && !purchase && !review.blocked && d.status !== "PENDING" && (
        <p className="hint">{activityDetail(review.reason)}</p>
      )}
      {d.ruleId && <p className="hint">Đã áp dụng luật từ khóa.</p>}
      {!!sources?.length && (
        <details className="mt">
          <summary>Nguồn khi soạn phản hồi ({sources.length})</summary>
          <ol>
            {sources.map((source, i) => (
              <li key={source.id + "-" + i} className="prose-content">
                <strong>
                  {linked && source.title
                    ? source.locator === "FAQ"
                      ? source.title
                      : displayFileName(source.title)
                    : `Nguồn ${i + 1}`}
                </strong>{" "}
                · Phiên bản {source.version}
                {linked && sourceLocation(source.locator) && (
                  <> · {sourceLocation(source.locator)}</>
                )}
                {linked && source.excerpt && (
                  <p>
                    <SourceText text={source.excerpt} />
                  </p>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function ReplyPreview({ decision }: { decision: ReplyDecision }) {
  const menu = replyMenu(decision);
  if (!menu)
    return (
      <p className={styles.answer}>
        {decision.replyText || "Chưa có nội dung phản hồi."}
      </p>
    );
  const preview = (
    <a
      className={styles.menuPreview}
      href={menu.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Xem trước ảnh thực đơn trong thẻ mới"
    >
      <Image
        unoptimized
        src={menu.url}
        referrerPolicy="no-referrer"
        width={2048}
        height={2897}
        alt=""
      />
      <span>
        Xem trước ảnh <ExternalLink size={14} aria-hidden="true" />
      </span>
    </a>
  );
  return (
    <div className={styles.answer}>
      {menu.caption && <p>{menu.caption}</p>}
      {preview}
      {decision.status === "PENDING" && menu.caption && (
        <p className="hint">
          Sau khi duyệt, hệ thống gửi lời nhắn trước rồi gửi ảnh riêng.
        </p>
      )}
    </div>
  );
}

const seconds = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

function MessengerTiming({ decision }: { decision: ReplyDecision }) {
  const time = messengerTiming(decision);
  if (!time) return null;
  const entries = [
    [
      decision.sendStatus === "FAILED"
        ? "Tới khi báo lỗi"
        : "Tới khi Meta xác nhận",
      time.totalMs,
    ],
    ["Chờ nhận tin", time.waitMs],
    ["AI phân loại và soạn", time.aiMs],
    ["Xử lý gửi", time.sendMs],
  ] as const;
  return (
    <details className={styles.timing}>
      <summary>
        Thời gian phản hồi
        {time.totalMs !== null &&
          ` · ${seconds.format(time.totalMs / 1000)} giây`}
      </summary>
      <dl aria-label="Thời gian phản hồi Messenger">
        {entries.map(
          ([label, ms]) =>
            ms !== null && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{seconds.format(ms / 1000)} giây</dd>
              </div>
            ),
        )}
      </dl>
      {time.totalMs !== null && decision.reviewedAt && (
        <p className="hint">Tổng thời gian gồm cả lúc chờ duyệt.</p>
      )}
    </details>
  );
}

function SendResult({
  decision,
  showBadge = true,
}: {
  decision: ReplyDecision;
  showBadge?: boolean;
}) {
  if (!decision.sendStatus)
    return <span className="muted">Chưa có lượt gửi</span>;
  const issue = sendIssue(decision);
  return (
    <div>
      {showBadge && (
        <Badge
          value={
            decision.sendStatus === "PENDING" ? "QUEUED" : decision.sendStatus
          }
        />
      )}
      {issue && <p className={styles.sendIssue}>{displayError(issue)}</p>}
      <MessengerTiming decision={decision} />
      {decision.sendStatus === "UNCERTAIN" && (
        <p className="hint">
          Kiểm tra{" "}
          {decision.channel === "COMMENT"
            ? "bình luận trên Page"
            : "hộp thư Messenger"}{" "}
          trước khi trả lời để tránh gửi trùng.
        </p>
      )}
    </div>
  );
}

type ReplyDraft = { kind: "edit" | "reject"; version: string; text: string };

function DecisionCard({
  decision: d,
  refresh,
  onResolved,
  canReview,
  draft,
  setDraft,
}: {
  decision: ReplyDecision;
  refresh: () => void;
  onResolved: (notice: { message?: string; error?: string }) => void;
  canReview: boolean;
  draft?: ReplyDraft;
  setDraft: (next: ReplyDraft | null) => void;
}) {
  const [operation, setOperation] = useState("");
  const busy = Boolean(operation);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const actionable = d.status === "PENDING";
  const offersDraft = canRequestSuggestion(d);
  const canSuggest = canReview && offersDraft;
  const canEdit =
    canReview &&
    actionable &&
    !snapshotMismatch(d) &&
    !d.attemptedAt &&
    !d.sendStatus &&
    d.decision !== "SKIPPED" &&
    (!d.deliveryBlock || offersDraft);
  const version = d.updatedAt ?? d.createdAt;
  const activeDraft =
    canReview && actionable && draft?.version === version &&
    (draft.kind !== "edit" || canEdit) ? draft : null;
  const editing = activeDraft?.kind === "edit";
  const rejecting = activeDraft?.kind === "reject";
  const review = explainReview(d);
  const canSend = canEdit && d.adviceKey && !review?.blocked;
  const manual = offersDraft && (d.suggestionKind === "REVIEW" || d.sourceSnapshot?.reviewDraft);
  const showNote = offersDraft && (d.deliveryBlock || manual);
  const warning = Boolean(
    d.deliveryBlock ||
    d.sourceSnapshot?.classification?.risk === "HIGH" ||
    d.sourceSnapshot?.classification?.sensitive ||
    d.sourceSnapshot?.classification?.intent === "COMPLAINT",
  );
  const base = `/reply-decisions/${d.id}`;
  function sendNow(text: string) {
    if (busy || !canSend || !text.trim() || text.trim().length > 2000) return;
    const destination =
      d.channel === "COMMENT"
        ? "công khai dưới bình luận Facebook"
        : "riêng qua Messenger";
    const question = manual
      ? `${review?.reason}\n\nBạn đã kiểm tra và đồng ý gửi phản hồi này ${destination}?`
      : `Gửi phản hồi này ${destination}?`;
    if (!window.confirm(`${question}\n\n${text.trim()}`))
      return;
    void act(
      base + "/send",
      "POST",
      { confirmSend: true, replyText: text.trim() },
      "APPROVED",
      "",
    );
  }
  async function act(
    path: string,
    method: string,
    body: Record<string, unknown>,
    expectedStatus: ReplyReviewStatus,
    okMessage: string,
  ) {
    setOperation(path);
    setError("");
    setMessage("");
    try {
      const updated = await send<ReplyDecision>(path, method, {
        ...body,
        expectedUpdatedAt: d.updatedAt
          ? (activeDraft?.version ?? d.updatedAt)
          : undefined,
      });
      if (updated.status !== expectedStatus) {
        setError("Quyết định này đã được xử lý. Danh sách đang được cập nhật.");
        return;
      }
      if (updated.status === "PENDING") setMessage(okMessage);
      else
        onResolved(
          path === base + "/send"
            ? deliveryNotice(updated)
            : { message: okMessage },
        );
      setDraft(null);
    } catch (e) {
      if (path === base + "/send") {
        onResolved({
          error:
            displayError(errorMessage(e)) +
            " Kiểm tra lịch sử gửi trước khi thử lại.",
        });
      } else setError(errorMessage(e));
    } finally {
      refresh();
      setOperation("");
    }
  }
  return (
    <article className="card">
      <div className="row between wrap mb">
        <div className="row wrap">
          <Badge value={actionable ? d.decision : d.status} />
          <span className="muted compact">
            {d.channel === "COMMENT"
              ? "Facebook · Công khai"
              : "Messenger · Riêng tư"}
          </span>
        </div>
        <small className="muted">{dateTime(d.createdAt)}</small>
      </div>
      <h2>
        {d.channel === "COMMENT"
          ? "Bình luận của khách"
          : isCallNotice(d)
            ? "Thông báo cuộc gọi"
            : "Tin nhắn của khách"}
      </h2>
      <blockquote className={styles.quote}>{d.inboundText}</blockquote>
      {showNote && review && (
        <div className={warning ? "notice error" : "notice info"}>
          {d.deliveryBlock && <strong>Chỉ lưu nháp. </strong>}
          {activityDetail(review.reason) || "Hãy kiểm tra lại hội thoại."}
        </div>
      )}
      <div>
        <div className="row between wrap">
          <strong>
            {actionable ? "Phản hồi đề xuất" : "Nội dung phản hồi"}
          </strong>
          {canSuggest && !editing && !rejecting && (
            <button
              type="button"
              className={d.replyText ? "btn secondary small" : "btn small"}
              disabled={busy}
              onClick={() => {
                if (
                  d.replyText &&
                  !window.confirm(
                    "Thay nội dung đang có bằng gợi ý mới của AI?",
                  )
                )
                  return;
                void act(base + "/suggest", "POST", {}, "PENDING", "");
              }}
            >
              <Sparkles size={16} aria-hidden="true" />
              {operation === base + "/suggest"
                ? "AI đang soạn…"
                : d.replyText
                  ? "Gợi ý lại"
                  : "Gợi ý bằng AI"}
            </button>
          )}
        </div>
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
                "Đã lưu nội dung phản hồi.",
              );
            }}
          >
            <textarea
              aria-label="Nội dung phản hồi"
              id={`reply-edit-${d.id}`}
              name="replyText"
              value={activeDraft.text}
              onChange={(e) =>
                setDraft({ ...activeDraft, text: e.target.value })
              }
              rows={4}
              maxLength={2000}
              required
              disabled={busy}
            />
            <div className="row wrap mt">
              {canSend && (
                <button
                  type="button"
                  className="btn small"
                  disabled={busy || !activeDraft.text.trim()}
                  onClick={() => sendNow(activeDraft.text)}
                >
                  <Send size={16} aria-hidden="true" />
                  {operation === base + "/send" ? "Đang gửi…" : "Gửi ngay"}
                </button>
              )}
              <button
                className={canSend ? "btn secondary small" : "btn small"}
                disabled={busy || !activeDraft.text.trim()}
              >
                {operation === base
                  ? "Đang lưu…"
                  : canSend || canSuggest
                    ? "Lưu nháp"
                    : "Lưu nội dung phản hồi"}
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
        ) : !d.replyText && canSuggest ? (
          !showNote && (
            <p className="hint" role="status">
              {operation === base + "/suggest"
                ? "AI đang chuẩn bị bản nháp để bạn duyệt."
                : d.suggestionKind === "ACKNOWLEDGEMENT"
                  ? "AI có thể soạn lời tiếp nhận yêu cầu của khách."
                  : "AI sẽ tra cứu nguồn đã duyệt để soạn bản nháp."}
            </p>
          )
        ) : (
          <ReplyPreview decision={d} />
        )}
      </div>
      <Notice error={error} message={message} />
      {canReview && actionable && !editing && !rejecting && (
        <div className="row wrap mt">
          {canSend && (
            <button
              className="btn small"
              disabled={busy}
              onClick={() => sendNow(d.replyText || "")}
            >
              <Send size={16} aria-hidden="true" />
              {operation === base + "/send" ? "Đang gửi…" : "Gửi ngay"}
            </button>
          )}
          {!d.adviceKey && (
            <button
              className="btn small"
              disabled={busy || snapshotMismatch(d) || review?.blocked}
              onClick={() =>
                void act(
                  base + "/approve",
                  "POST",
                  {},
                  "APPROVED",
                  "Đã duyệt quyết định phản hồi.",
                )
              }
            >
              <Check size={17} aria-hidden="true" /> Duyệt phản hồi
            </button>
          )}
          {canEdit && (
            <button
              className="btn secondary small"
              disabled={busy}
              onClick={() =>
                setDraft({ kind: "edit", version, text: d.replyText ?? "" })
              }
            >
              {d.replyText ? "Sửa phản hồi" : "Soạn nháp"}
            </button>
          )}
          <button
            className="btn danger small"
            disabled={busy}
            onClick={() => setDraft({ kind: "reject", version, text: "" })}
          >
            Từ chối
          </button>
        </div>
      )}
      <ReviewContext decision={d} />
      {d.sendStatus && (
        <div className="mt">
          <h3>Trạng thái gửi</h3>
          <SendResult decision={d} />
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
            value={activeDraft.text}
            onChange={(e) => setDraft({ ...activeDraft, text: e.target.value })}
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
      {!canReview && actionable && (
        <p className="hint mt">
          Chỉ người duyệt hoặc quản trị viên được sửa, duyệt hoặc từ chối quyết
          định phản hồi.
        </p>
      )}
      {canReview && actionable && draft && draft.version !== version && (
        <p className="hint mt">
          Nội dung đã thay đổi. Hãy mở lại thao tác để xem phiên bản mới.
        </p>
      )}
    </article>
  );
}
type ReplyFilter = { channel: string; status: string };
function decisionQuery({ channel, status }: ReplyFilter) {
  const params = new URLSearchParams();
  if (channel) params.set("channel", channel);
  if (status) params.set("status", status);
  return params.toString();
}

export default function RepliesPage() {
  const [tab, setTab] = useState<"queue" | "history">("queue");
  const [filters, setFilters] = useState({
    queue: { channel: "", status: "PENDING" },
    history: { channel: "", status: "" },
  });
  const { channel, status } = filters[tab];
  function updateFilters(change: Partial<ReplyFilter>) {
    setFilters((previous) => ({
      ...previous,
      [tab]: { ...previous[tab], ...change },
    }));
  }
  const queueQuery = decisionQuery(filters.queue);
  const historyQuery = decisionQuery(filters.history);
  return (
    <>
      <PageTitle title="Duyệt phản hồi">
        <Link className="btn secondary" href="/settings/automation">
          <Workflow size={18} aria-hidden="true" /> Tự động hóa
        </Link>
      </PageTitle>
      <div className={styles.tools}>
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
        <div className={styles.filters}>
          <label htmlFor="filter-channel">
            Kênh
            <select
              id="filter-channel"
              value={channel}
              onChange={(e) => updateFilters({ channel: e.target.value })}
            >
              <option value="">Tất cả kênh</option>
              <option value="COMMENT">Bình luận</option>
              <option value="MESSENGER">Messenger</option>
            </select>
          </label>
          <label htmlFor="filter-status">
            Trạng thái duyệt
            <select
              id="filter-status"
              value={status}
              onChange={(e) => updateFilters({ status: e.target.value })}
            >
              <option value="">Tất cả trạng thái</option>
              <option value="PENDING">Chờ xử lý</option>
              <option value="APPROVED">Đã duyệt</option>
              <option value="REJECTED">Từ chối</option>
            </select>
          </label>
        </div>
      </div>
      {/* Keep drafts mounted while history uses its own filters. */}
      <div hidden={tab !== "queue"}>
        <ReplyDecisionResults
          query={queueQuery}
          active={tab === "queue"}
          clearFilters={() => updateFilters({ channel: "", status: "" })}
        />
      </div>
      {tab === "history" && (
        <HistoryResults key={historyQuery} query={historyQuery} />
      )}
    </>
  );
}

function ReplyDecisionResults({
  query,
  active,
  clearFilters,
}: {
  query: string;
  active: boolean;
  clearFilters: () => void;
}) {
  const user = useAuth();
  const canReview = user?.role === "ADMIN" || user?.role === "REVIEWER";
  const [notice, setNotice] = useState<{ message?: string; error?: string }>(
    {},
  );
  const noticeRef = useRef<HTMLDivElement>(null);
  // Filtering replaces the result set. Keep unsaved text in this page only,
  // restoring it for the same decision and version when it appears again.
  const [drafts, setDrafts] = useState(() => new Map<string, ReplyDraft>());
  function changeDraft(id: string, draft: ReplyDraft | null) {
    setDrafts((previous) => {
      if (!draft && previous.get(id) !== drafts.get(id)) return previous;
      const next = new Map(previous);
      if (draft) next.set(id, draft);
      else next.delete(id);
      return next;
    });
  }
  useEffect(() => {
    if (notice.message || notice.error)
      noticeRef.current?.scrollIntoView({ block: "nearest" });
    if (!notice.message) return;
    const timer = window.setTimeout(() => setNotice({}), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const { data, error, loading, refresh } = useResource<ReplyDecision[]>(
    `/reply-decisions${query ? `?${query}` : ""}`,
    active ? 8000 : 0,
  );
  if (!data && error) return <Notice error={error} />;
  const decisions = (data || [])
    .slice()
    .sort((a, b) => priority(a) - priority(b));
  return (
    <div className="stack">
      {(error || notice.error || notice.message) && (
        <div ref={noticeRef} style={{ scrollMarginTop: 80 }}>
          <Notice error={error || notice.error} message={notice.message} />
        </div>
      )}
      {decisions.length ? (
        <ReviewQueue
          title="Hội thoại"
          items={decisions.map((d) => ({
            id: d.id,
            title: d.inboundText || label(d.channel),
            subtitle: `${label(d.channel)} · ${queueStatus(d)} · ${queueDate(d.createdAt)}`,
            icon:
              d.channel === "COMMENT" ? (
                <MessageCircle size={19} />
              ) : (
                <Mail size={19} />
              ),
            detail: (
              <DecisionCard
                decision={d}
                refresh={refresh}
                onResolved={setNotice}
                canReview={canReview}
                draft={drafts.get(d.id)}
                setDraft={(draft) => changeDraft(d.id, draft)}
              />
            ),
          }))}
        />
      ) : (
        <Empty>
          {loading ? (
            "Đang tải phản hồi…"
          ) : query ? (
            <>
              <p>Không có phản hồi khớp bộ lọc.</p>
              <button
                type="button"
                className="btn secondary mt"
                onClick={clearFilters}
              >
                Xem tất cả phản hồi
              </button>
            </>
          ) : (
            "Chưa có phản hồi."
          )}
        </Empty>
      )}
    </div>
  );
}

function priority(d: ReplyDecision) {
  if (d.status === "PENDING") {
    if (
      d.deliveryBlock ||
      d.decision === "SKIPPED" ||
      d.sendStatus === "SKIPPED"
    )
      return 2;
    return d.escalatedAt ? 0 : 1;
  }
  return d.sendStatus === "FAILED" || d.sendStatus === "UNCERTAIN" ? 3 : 4;
}

function queueStatus(d: ReplyDecision) {
  if (d.deliveryBlock) return "Chưa thể gửi";
  if (d.sendStatus)
    return label(d.sendStatus === "PENDING" ? "QUEUED" : d.sendStatus);
  if (d.status !== "PENDING") return label(d.status);
  return d.escalatedAt ? "Đã chuyển cấp" : label(d.decision);
}

function HistoryResults({ query }: { query: string }) {
  const { data, error, loading } = useResource<ReplyDecision[]>(
    `/reply-decisions${query ? `?${query}` : ""}`,
    8000,
  );
  return (
    <>
      <Notice error={error} />
      {data?.length ? (
        <History decisions={data} />
      ) : (
        !error && (
          <Empty>
            {loading
              ? "Đang tải lịch sử…"
              : "Chưa có lịch sử phản hồi khớp bộ lọc."}
          </Empty>
        )
      )}
    </>
  );
}

function History({ decisions }: { decisions: ReplyDecision[] }) {
  const user = useAuth();
  const [page, setPage] = useState(0);
  const size = 8;
  const pages = Math.ceil(decisions.length / size);
  const current = Math.min(page, pages - 1);
  const start = current * size;
  return (
    <section
      className={`card ${styles.history}`}
      aria-label="Lịch sử và đối soát gửi"
    >
      <div className="row between wrap">
        <h2>Lịch sử phản hồi</h2>
        {pages > 1 && (
          <div className="row">
            <button
              type="button"
              className="icon-button"
              disabled={!current}
              aria-label="Trang trước"
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft size={18} aria-hidden />
            </button>
            <span className="muted compact" aria-live="polite">
              Trang {current + 1} / {pages}
            </span>
            <button
              type="button"
              className="icon-button"
              disabled={current === pages - 1}
              aria-label="Trang sau"
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight size={18} aria-hidden />
            </button>
          </div>
        )}
      </div>
      {decisions.slice(start, start + size).map((d) => (
        <details key={d.id} className={styles.record}>
          <summary>
            <span>
              <small className="muted">
                {label(d.channel)} · {dateTime(d.createdAt)}
              </small>
              <strong>{d.inboundText}</strong>
            </span>
            <span className="row wrap">
              <Badge value={d.status} />
              {d.sendStatus && (
                <Badge
                  value={d.sendStatus === "PENDING" ? "QUEUED" : d.sendStatus}
                />
              )}
            </span>
            <ChevronRight size={18} aria-hidden />
          </summary>
          <ReplyPreview decision={d} />
          {d.reviewedAt && (
            <p className="hint">
              {d.reviewedBy === user?.id ? "Bạn" : "Người duyệt"} đã xử lý lúc{" "}
              {dateTime(d.reviewedAt)}.
            </p>
          )}
          <SendResult decision={d} showBadge={false} />
        </details>
      ))}
    </section>
  );
}
