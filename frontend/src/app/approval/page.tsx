"use client";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, FileText, MessageCircle, ShieldAlert } from "lucide-react";
import { queueDate, ReviewQueue } from "./review-queue";
import styles from "./review.module.css";
import { useResource, send, errorMessage } from "@/lib/api";
import { activityDetail } from "@/lib/activity";
import type { Post, ReviewComment } from "@/lib/types";
import {
  PageTitle,
  Notice,
  Badge,
  Banner,
  Empty,
  dateTime,
  label,
} from "@/components/ui";
import { ImageAssessment } from "@/components/image-assessment";
import { useAuth } from "@/components/shell";
import { CommentSummary } from "./comment-summary";
import { FacebookReplyDelivery } from "@/components/facebook";
function PostReview({
  post,
  refresh,
  canReview,
}: {
  post: Post;
  refresh: () => void;
  canReview: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [replaceBanner, setReplaceBanner] = useState(false);
  const reviewReason = activityDetail(post.reviewReason);
  const disabled =
    !canReview ||
    busy ||
    post.status === "DRAFT" ||
    post.imageReviewStatus === "PENDING";
  const [error, setError] = useState("");
  async function act(action: string, body: unknown = {}) {
    setBusy(true);
    setError("");
    try {
      await send(`/posts/${post.id}/${action}`, "PATCH", body);
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="card">
      <div className="row between wrap mb">
        <div>
          <h2>{post.headline || post.topic}</h2>
          <small className="muted">
            {[
              post.campaign?.name || "Bài độc lập",
              activityDetail(post.platform),
              dateTime(post.createdAt),
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </div>
        <Badge value={post.status} />
      </div>
      <Notice error={error} />
      <fieldset disabled={disabled}>
        <div className="field">
          <label htmlFor={`headline-${post.id}`}>Tiêu đề</label>
          <input
            form={`approve-${post.id}`}
            id={`headline-${post.id}`}
            name="headline"
            defaultValue={post.headline || ""}
            required
            maxLength={500}
          />
        </div>
        <div className="field">
          <label htmlFor={`content-${post.id}`}>Nội dung</label>
          <textarea
            form={`approve-${post.id}`}
            id={`content-${post.id}`}
            name="content"
            defaultValue={post.content || ""}
            rows={5}
            required
            maxLength={12000}
          />
        </div>
      </fieldset>
      <div className="stack">
        <div>
          <Banner key={post.bannerUrl} src={post.bannerUrl} alt={post.topic} />
          <div className="row wrap mt">
            <Badge value={post.imageStatus} />
            <span className="muted compact">Rủi ro</span>
            <Badge value={post.risk} />
          </div>
          {reviewReason && <p className="hint mt">{reviewReason}</p>}
          <ImageAssessment post={post} refresh={refresh} />
          {post.imagePrompt && (
            <details className="mt">
              <summary>Mô tả ảnh</summary>
              <p className="hint">{post.imagePrompt}</p>
            </details>
          )}
        </div>
        <form
          id={`approve-${post.id}`}
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              "approve",
              Object.fromEntries(new FormData(e.currentTarget)),
            );
          }}
        >
          <fieldset disabled={disabled}>
            {post.bannerUrl && canReview && (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={replaceBanner}
                  onChange={(e) => setReplaceBanner(e.target.checked)}
                />
                Dùng ảnh khác
              </label>
            )}
            {post.bannerUrl && !replaceBanner ? (
              <input type="hidden" name="bannerUrl" value={post.bannerUrl} />
            ) : (
              <div className="field">
                <label htmlFor={`banner-${post.id}`}>Đường dẫn ảnh</label>
                <input
                  id={`banner-${post.id}`}
                  name="bannerUrl"
                  placeholder="https://…"
                  required
                  maxLength={6000}
                />
                <p className="hint">
                  Kiểm tra ảnh thay thế trước khi duyệt bài.
                </p>
              </div>
            )}
          </fieldset>
          <p className="hint">
            Sau khi duyệt, bài viết cần được đặt lịch trước khi đăng.
          </p>
          <div className="row between wrap mt">
            {canReview && (
              <button
                disabled={busy}
                type="button"
                className="btn danger"
                onClick={() => void act("reject")}
              >
                Từ chối
              </button>
            )}
            <Link className="btn secondary" href="/studio">
              Mở Studio
            </Link>
            <button className="btn" disabled={disabled}>
              <Check size={18} aria-hidden="true" /> Duyệt bài để lên lịch
            </button>
          </div>
          {post.status === "DRAFT" && (
            <p className="hint mt">
              Chờ AI hoàn tất. Nếu xử lý lỗi, vào Studio chọn bài và tạo lại.
            </p>
          )}
          {!canReview && (
            <p className="hint mt">
              Chỉ người duyệt hoặc quản trị viên có thể phê duyệt.
            </p>
          )}
        </form>
      </div>
    </article>
  );
}
function CommentReview({
  comment: c,
  refresh,
  canReview,
}: {
  comment: ReviewComment;
  refresh: () => void;
  canReview: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reason = activityDetail(c.reason);
  async function act(action: string, body: unknown = {}) {
    setBusy(true);
    setError("");
    try {
      await send(
        `/comments/${c.id}/${action}`,
        action === "retry" ? "POST" : "PATCH",
        body,
      );
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="card" id={`comment-${c.id}`}>
      <h2>{c.post?.topic}</h2>
      <div className="row wrap">
        <strong>
          {c.source === "FACEBOOK" ? c.author : "Bình luận mô phỏng"}
        </strong>
        <Badge value={c.sentiment} />
        <Badge value={c.risk} />
        <Badge value={c.analysisStatus} />
      </div>
      <blockquote className={styles.quote}>{c.text}</blockquote>
      {c.source === "FACEBOOK" && (
        <p className="hint">
          Facebook · Phản hồi sẽ được gửi công khai sau khi duyệt
          {c.remoteDeleted ? " · Bình luận đã bị xóa" : ""}
        </p>
      )}
      <FacebookReplyDelivery comment={c} refresh={refresh} />
      <Notice error={error} />
      {reason && <p className="hint mb">{reason}</p>}
      {c.replyStatus === "PENDING" && !c.remoteDeleted && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act("reply", {
              replyText: new FormData(e.currentTarget).get("replyText"),
              ...(c.source === "FACEBOOK"
                ? {
                    confirmFacebook:
                      new FormData(e.currentTarget).get("confirmFacebook") ===
                      "on",
                    sourceHash: c.sourceHash,
                  }
                : {}),
            });
          }}
        >
          <label htmlFor={`reply-${c.id}`}>Phản hồi đề xuất</label>
          <textarea
            id={`reply-${c.id}`}
            name="replyText"
            defaultValue={c.suggestedReply || ""}
            rows={4}
            maxLength={5000}
            required
            disabled={!canReview || busy}
          />
          {c.source === "FACEBOOK" && (
            <label className="check-row mt">
              <input
                type="checkbox"
                name="confirmFacebook"
                required
                disabled={!canReview || busy}
              />{" "}
              Tôi đã kiểm tra nội dung và xác nhận gửi phản hồi công khai lên
              Facebook.
            </label>
          )}
          <div className="row wrap mt">
            <button disabled={!canReview || busy} className="btn">
              {c.source === "FACEBOOK"
                ? "Duyệt và gửi Facebook"
                : "Duyệt phản hồi"}
            </button>
            <button
              disabled={!canReview || busy}
              className="btn danger"
              type="button"
              onClick={() => void act("reject")}
            >
              Từ chối
            </button>
          </div>
        </form>
      )}
      {c.analysisStatus === "FAILED" && !c.remoteDeleted && (
        <button
          className="btn secondary"
          disabled={!canReview || busy}
          onClick={() => void act("retry")}
        >
          Phân tích lại
        </button>
      )}
    </article>
  );
}
export default function ApprovalPage() {
  const posts = useResource<Post[]>("/posts", 6000);
  const comments = useResource<ReviewComment[]>("/comments", 6000);
  const [selectedTab, setTab] = useState<"posts" | "comments" | null>(null);
  const user = useAuth();
  const canReview = user?.role === "ADMIN" || user?.role === "REVIEWER";
  const pendingPosts =
    posts.data?.filter((p) =>
      ["DRAFT", "PENDING_APPROVAL"].includes(p.status),
    ) || [];
  const pendingComments =
    comments.data?.filter(
      (c) =>
        !c.remoteDeleted &&
        (c.replyStatus === "PENDING" ||
          c.analysisStatus === "FAILED" ||
          ["PENDING", "SENDING", "FAILED", "UNCERTAIN"].includes(
            c.facebookReply?.status || "",
          )),
    ) || [];
  // Choose a non-empty queue once. Later polls must not move the reviewer.
  const tab =
    selectedTab ??
    (!posts.loading && !pendingPosts.length && pendingComments.length
      ? "comments"
      : "posts");
  if (!selectedTab && !posts.loading && !comments.loading) setTab(tab);
  return (
    <>
      <PageTitle title="Hàng đợi duyệt" />
      <Notice error={posts.error || comments.error} />
      <div className="tabs">
        <button
          className={tab === "posts" ? "active" : ""}
          aria-pressed={tab === "posts"}
          onClick={() => setTab("posts")}
        >
          Bài PR ({pendingPosts.length})
        </button>
        <button
          className={tab === "comments" ? "active" : ""}
          aria-pressed={tab === "comments"}
          onClick={() => setTab("comments")}
        >
          Phản hồi bình luận ({pendingComments.length})
        </button>
        <Link className="btn secondary" href="/alerts">
          <ShieldAlert size={18} aria-hidden="true" /> Thông cáo khủng hoảng
        </Link>
      </div>
      {/* Keep edits in both queues while the reviewer switches tabs. */}
      <div className="stack" hidden={tab !== "posts"}>
        {pendingPosts.length ? (
          <ReviewQueue
            key="posts"
            title="Bài trong hàng đợi"
            items={pendingPosts.map((p) => ({
              id: p.id,
              title: p.headline || p.topic,
              subtitle: `${p.status === "DRAFT" ? "Đang soạn" : "Chờ duyệt"} · ${queueDate(p.createdAt)}`,
              icon: p.bannerUrl ? (
                <Image
                  src={p.bannerUrl}
                  alt=""
                  width={58}
                  height={42}
                  unoptimized
                />
              ) : (
                <FileText size={19} />
              ),
              detail: (
                <PostReview
                  key={
                    p.id +
                    p.status +
                    (p.bannerUrl || "") +
                    (p.headline || "") +
                    (p.content || "")
                  }
                  post={p}
                  refresh={posts.refresh}
                  canReview={canReview}
                />
              ),
            }))}
          />
        ) : (
          <Empty>
            {posts.loading ? "Đang tải…" : "Không có bài viết chờ duyệt."}
          </Empty>
        )}
      </div>
      <div className="stack" hidden={tab !== "comments"}>
        {pendingComments.length ? (
          <ReviewQueue
            key="comments"
            title="Bình luận cần xử lý"
            summary={
              canReview && tab === "comments"
                ? (select) => (
                    <CommentSummary
                      comments={pendingComments}
                      select={select}
                    />
                  )
                : undefined
            }
            items={pendingComments.map((c) => ({
              id: c.id,
              title: c.text,
              icon: <MessageCircle size={19} />,
              subtitle: [
                c.source === "FACEBOOK" ? "Facebook" : "Mô phỏng",
                c.facebookReply
                  ? label(c.facebookReply.status)
                  : c.analysisStatus === "FAILED"
                    ? "Lỗi phân tích"
                    : c.source === "FACEBOOK"
                      ? c.author
                      : "Chờ duyệt",
                queueDate(c.createdAt),
              ].join(" · "),
              detail: (
                <CommentReview
                  key={c.id + c.replyStatus + c.analysisStatus + c.sourceHash}
                  comment={c}
                  refresh={comments.refresh}
                  canReview={canReview}
                />
              ),
            }))}
          />
        ) : (
          <>
            {canReview && tab === "comments" && !comments.loading && (
              <CommentSummary comments={pendingComments} />
            )}
            <Empty>
              {comments.loading ? "Đang tải…" : "Không có phản hồi cần xử lý."}
            </Empty>
          </>
        )}
      </div>
    </>
  );
}
