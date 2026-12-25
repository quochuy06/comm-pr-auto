"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { FileText, MessageCircle, Sparkles } from "lucide-react";
import { PostPicker } from "@/components/post-picker";
import styles from "./studio.module.css";
import { send, useResource, errorMessage } from "@/lib/api";
import type { Campaign, Post } from "@/lib/types";
import { PageTitle, Notice, Banner, Badge } from "@/components/ui";
import { displayError } from "@/lib/presentation";
import { ImageAssessment } from "@/components/image-assessment";
import { FacebookPostControls } from "@/components/facebook";
import { useAuth } from "@/components/shell";
function PublishedText({ content }: { content: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = content.length > 360 || content.split("\n").length > 6;
  return (
    <div className={styles.copy}>
      <p
        id="published-content"
        className={`prose-content ${long && !expanded ? styles.excerpt : ""}`}
      >
        {content}
      </p>
      {long && (
        <button
          type="button"
          className="text-action"
          aria-expanded={expanded}
          aria-controls="published-content"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Thu gọn nội dung" : "Xem toàn bộ nội dung"}
        </button>
      )}
    </div>
  );
}

function Preview({ id }: { id: string }) {
  const {
    data: post,
    error,
    refresh,
  } = useResource<Post>(`/posts/${id}`, 5000);
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState("");
  const user = useAuth();
  if (!post)
    return error ? (
      <Notice error={error} />
    ) : (
      <p role="status">Đang tải bài viết…</p>
    );
  const active = ["QUEUED", "RUNNING"].includes(post.job?.status || "");
  const canRegenerate = ["DRAFT", "REJECTED", "PENDING_APPROVAL"].includes(
    post.status,
  );
  const hasAssessment =
    post.imageReviewStatus !== "NOT_REVIEWED" ||
    !!post.imagePrompt ||
    !!post.imageError;
  const needsImage =
    !active &&
    !!post.content &&
    (post.imageStatus === "FAILED" || post.imageReviewStatus === "ERROR");
  const compactReview =
    post.status === "PUBLISHED" &&
    !active &&
    !post.job?.error &&
    post.job?.status !== "FAILED" &&
    !post.imageError &&
    post.imageStatus !== "FAILED" &&
    (!post.risk || ["LOW", "UNKNOWN"].includes(post.risk)) &&
    (!hasAssessment || ["PASS", "MANUAL"].includes(post.imageReviewStatus)) &&
    (hasAssessment || !!post.reviewReason || post.risk === "LOW");
  const assessment = (
    <>
      {post.risk && post.risk !== "UNKNOWN" && (
        <div className="row wrap">
          <span>Rủi ro</span>
          <Badge value={post.risk} />
        </div>
      )}
      {hasAssessment && post.status !== "PUBLISHING" && (
        <ImageAssessment post={post} refresh={refresh} />
      )}
      {post.reviewReason && (
        <p className="hint">Kiểm tra AI: {post.reviewReason}</p>
      )}
    </>
  );
  return (
    <div className={`stack ${styles.preview}`}>
      <Notice error={actionError || error} />
      <div className="row between wrap">
        <Badge value={post.status} />
        <span className="muted">{post.platform}</span>
      </div>
      {post.job &&
        (active || post.job.error || post.job.status === "FAILED") && (
          <div
            className={`notice ${post.job.status === "FAILED" ? "error" : "info"}`}
            role="status"
          >
            <div className="row wrap">
              <span>Yêu cầu AI:</span>
              <Badge
                value={
                  needsImage && post.job.status === "SUCCEEDED"
                    ? "PARTIAL"
                    : post.job.status
                }
              />
            </div>
            {post.job.error && (
              <p className="mt">{displayError(post.job.error)}</p>
            )}
          </div>
        )}
      {needsImage && (
        <p className="notice info" role="status">
          Đã lưu nội dung. Bạn có thể thử lại riêng ảnh trước khi duyệt.
        </p>
      )}
      {post.headline && !post.content?.trim().startsWith(post.headline) && (
        <h3>{post.headline}</h3>
      )}
      {post.content ? (
        post.status === "PUBLISHED" ? (
          <PublishedText content={post.content} />
        ) : (
          <p className="prose-content">{post.content}</p>
        )
      ) : active ? (
        <p className="muted">Nội dung sẽ hiện ở đây khi AI soạn xong.</p>
      ) : null}
      {post.bannerUrl && (
        <Banner
          key={post.bannerUrl}
          src={post.bannerUrl}
          alt={post.headline || "Ảnh bài viết"}
        />
      )}
      {compactReview ? (
        <details className={styles.more}>
          <summary>Kết quả kiểm tra bài viết</summary>
          {assessment}
        </details>
      ) : (
        assessment
      )}
      {user?.role !== "REVIEWER" && canRegenerate && (
        <details className={styles.more}>
          <summary>Tạo lại bài và ảnh</summary>
          <form
            key={post.id + (post.imagePrompt || "")}
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              setBusy(true);
              setError("");
              try {
                await send(`/posts/${post.id}/regenerate`, "POST", {
                  imagePrompt: f.get("imagePrompt"),
                });
                refresh();
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <label htmlFor="regenerate-prompt">Điều chỉnh mô tả hình ảnh</label>
            <textarea
              id="regenerate-prompt"
              name="imagePrompt"
              defaultValue={post.imagePrompt || ""}
              maxLength={2000}
              rows={3}
            />
            <p className="hint mb">
              AI sẽ viết lại nội dung, tạo ảnh mới và kiểm tra lại bài.
            </p>
            <button disabled={busy || active} className="btn secondary">
              {busy ? "Đang gửi…" : "Tạo lại bài và ảnh"}
            </button>
          </form>
        </details>
      )}
      {["PUBLISHED", "CRISIS_ALERT"].includes(post.status) &&
        post.schedule?.target === "FACEBOOK" && (
          <FacebookPostControls post={post} refresh={refresh} />
        )}
      {post.status === "APPROVED" && (
        <Link className="btn secondary" href="/planning">
          Đặt lịch đăng Facebook
        </Link>
      )}
      {post.status === "CRISIS_ALERT" && (
        <Link className="btn secondary" href="/alerts">
          Xem cảnh báo
        </Link>
      )}
      {post.status === "PENDING_APPROVAL" && (
        <Link className="btn secondary" href="/approval">
          Mở hàng đợi duyệt
        </Link>
      )}
    </div>
  );
}
export default function StudioPage() {
  const user = useAuth();
  const reviewer = user?.role === "REVIEWER";
  const { data: campaigns, error: campaignError } = useResource<Campaign[]>(
    reviewer ? null : "/campaigns",
  );
  const {
    data: posts,
    refresh,
    loading,
    error: postsError,
    setData: setPosts,
  } = useResource<Post[]>("/posts", 10000);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preview = useRef<HTMLElement>(null);
  return (
    <>
      <PageTitle
        title="Studio bài viết"
        description={
          reviewer
            ? "Tài khoản người duyệt có thể xem kết quả."
            : "Soạn bài và kiểm tra ảnh trước khi gửi duyệt."
        }
      >
        <Link className="btn secondary" href="/studio/pr">
          <MessageCircle size={18} aria-hidden /> Bình luận PR
        </Link>
      </PageTitle>
      <div className={reviewer ? styles.reader : `grid two ${styles.columns}`}>
        {!reviewer && (
          <section
            className={`card ${styles.composer}`}
            id="compose-post"
            tabIndex={-1}
          >
            <h2>Thông tin bài viết</h2>
            <Notice error={campaignError} />
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                setBusy(true);
                setError("");
                try {
                  const post = await send<Post>(
                    "/posts/generate",
                    "POST",
                    Object.fromEntries(f),
                  );
                  setPosts((prev) => [
                    post,
                    ...(prev ?? []).filter((p) => p.id !== post.id),
                  ]);
                  setSelected(post.id);
                  refresh();
                  preview.current?.scrollIntoView({ block: "start" });
                } catch (err) {
                  setError(errorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div className="field">
                <label htmlFor="campaignId">Chiến dịch</label>
                <select id="campaignId" name="campaignId">
                  <option value="">Bài viết độc lập</option>
                  {campaigns?.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="topic">Chủ đề và thông điệp</label>
                <textarea
                  id="topic"
                  name="topic"
                  rows={4}
                  required
                  maxLength={1500}
                  placeholder="Ví dụ: Khuyến khích khách mang ly cá nhân khi đến quán."
                />
              </div>
              <div className="field">
                <label htmlFor="targetAudience">Đối tượng</label>
                <input
                  id="targetAudience"
                  name="targetAudience"
                  maxLength={500}
                  defaultValue="Sinh viên và nhân viên văn phòng"
                />
              </div>
              <div className="grid two">
                <div className="field">
                  <label htmlFor="tone">Giọng điệu</label>
                  <select id="tone" name="tone">
                    <option>Gần gũi, tích cực</option>
                    <option>Chuyên nghiệp, tin cậy</option>
                    <option>Trang trọng, thận trọng</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="platform">Nền tảng</label>
                  <select id="platform" name="platform">
                    <option>Facebook</option>
                    <option>LinkedIn</option>
                    <option>X</option>
                  </select>
                </div>
              </div>
              <details className={`field ${styles.more}`}>
                <summary>Định hướng hình ảnh (tùy chọn)</summary>
                <textarea
                  id="imagePrompt"
                  aria-label="Định hướng hình ảnh"
                  name="imagePrompt"
                  rows={2}
                  maxLength={2000}
                  placeholder="Ví dụ: Ly màu xanh trên bàn gỗ, ánh sáng ban ngày."
                />
              </details>
              <Notice error={error} />
              <button disabled={busy} className="btn full">
                <Sparkles size={18} aria-hidden />
                {busy ? "Đang gửi yêu cầu…" : "Tạo bài viết với AI"}
              </button>
            </form>
          </section>
        )}
        <section ref={preview} className={`card ${styles.previewCard}`}>
          <div className={`row between ${styles.heading}`}>
            <h2>Xem trước</h2>
            {selected && !reviewer && (
              <a className="text-action" href="#compose-post">
                Soạn bài mới
              </a>
            )}
          </div>
          <Notice error={postsError} />
          <PostPicker
            id="selectedPost"
            label="Bài viết"
            posts={posts ?? []}
            value={selected}
            onChange={setSelected}
            placeholder={loading ? "Đang tải bài viết…" : "Chọn một bài viết"}
            disabled={loading}
          />
          {selected ? (
            <Preview key={selected} id={selected} />
          ) : (
            <div className={styles.emptyPreview}>
              <FileText size={28} aria-hidden />
              <p>
                {posts?.length === 0
                  ? "Chưa có bài viết."
                  : "Chọn bài để xem nội dung và hình ảnh."}
              </p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
