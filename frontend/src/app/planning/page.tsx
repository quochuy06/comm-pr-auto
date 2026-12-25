"use client";
import { useState } from "react";
import {
  CalendarDays,
  CircleCheck,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { PostPicker } from "@/components/post-picker";
import { displayError } from "@/lib/presentation";
import { ScheduleWeek, localDay } from "./schedule-week";
import styles from "./planning.module.css";
import Link from "next/link";
import { useResource, send, errorMessage } from "@/lib/api";
import { useAuth } from "@/components/shell";
import { PageTitle, Notice, Badge, Empty, dateTime } from "@/components/ui";
import type { Campaign, Post, PrConfig, PrContent } from "@/lib/types";
const contentKinds = { POST: "Bài viết", IMAGE: "Ảnh", VIDEO: "Video" };
const knowledgeStatuses = {
  SUFFICIENT: "Có tri thức đã duyệt phù hợp",
  INSUFFICIENT: "Thiếu tri thức đã duyệt phù hợp",
  CONFLICT: "Nguồn tri thức có xung đột",
};
type Idea = {
  topic: string;
  targetAudience: string;
  platform: string;
  suggestedDate: string;
  rationale: string;
  contentKind?: keyof typeof contentKinds;
};
type PlanResult = {
  summary: string;
  items: Idea[];
  knowledgeStatus?: keyof typeof knowledgeStatuses;
  groundedSources?: { id: string; version: number }[];
};
type Plan = {
  id: string;
  status: string;
  campaign?: Campaign;
  result?: PlanResult;
  createdPosts?: Record<string, string>;
  job?: { error?: string };
};
type Schedule = {
  id: string;
  status: string;
  scheduledAt: string;
  error?: string;
  pageId?: string;
  permalink?: string;
  post: Post;
};
export default function PlanningPage() {
  const user = useAuth();
  const editor = user?.role !== "REVIEWER";
  const reviewer = user?.role !== "EDITOR";
  const [planning, setPlanning] = useState(false);
  const campaigns = useResource<Campaign[]>(editor ? "/campaigns" : null);
  const plans = useResource<Plan[]>(
    planning ? "/artifacts?kind=planning" : null,
    5000,
  );
  const posts = useResource<Post[]>(
    "/posts?status=APPROVED",
    planning ? 0 : 5000,
  );
  const schedules = useResource<Schedule[]>(
    "/schedules?target=FACEBOOK",
    planning ? 0 : 5000,
  );
  const facebook = useResource<{
    connected: boolean;
    pageId?: string;
    pageName?: string;
    error?: string;
  }>("/facebook/connection");
  const prConfig = useResource<PrConfig>("/pr/config", 15000);
  const prContents = useResource<PrContent[]>(
    prConfig.data && prConfig.data.mode !== "OFF"
      ? "/pr/content?status=APPROVED"
      : null,
    15000,
  );
  const approvedPr =
    prContents.data?.filter(
      (item) =>
        item.pageId === facebook.data?.pageId &&
        item.approvedVersion === item.version,
    ) ?? [];
  const { data: pageHealth } = useResource<{
    status: string;
    message: string;
    checkedAt: string;
  }>("/facebook/connection/status", 60000);
  const connectedPage =
    !facebook.error && facebook.data?.connected === true ? facebook.data : null;
  const [selectedDay, setSelectedDay] = useState("");
  const [limit, setLimit] = useState(5);
  const [selection, setSelection] = useState("");
  const eligible = posts.data?.filter((p) => p.platform === "Facebook") ?? [];
  const selectedPost = eligible.find((p) => p.id === selection);
  const visible =
    schedules.data?.filter(
      (s) => !selectedDay || selectedDay === localDay(new Date(s.scheduledAt)),
    ) ?? [];
  const prEnabled = prConfig.data && prConfig.data.mode !== "OFF";
  const [busy, setBusy] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function action(path: string, method = "POST", body = {}) {
    setBusy(true);
    setScheduling(path.endsWith("/schedule"));
    setError("");
    setMessage("");
    try {
      await send(path, method, body);
      if (planning) plans.refresh();
      else {
        schedules.refresh();
        posts.refresh();
      }
      if (path.endsWith("/schedule")) {
        setSelection("");
        setMessage("Đã lưu lịch đăng Facebook.");
      } else {
        setMessage(
          method === "DELETE" ? "Đã hủy lịch đăng." : "Đã ghi nhận yêu cầu.",
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle title="Kế hoạch & lịch đăng">
        {!planning && (
          <button
            className="btn"
            onClick={() => {
              const picker = document.getElementById("schedule-post");
              picker?.scrollIntoView({ block: "center" });
              picker?.focus({ preventScroll: true });
            }}
          >
            <Plus size={18} aria-hidden /> Đặt lịch
          </button>
        )}
      </PageTitle>
      <Notice
        error={
          (!scheduling && error) ||
          (planning
            ? campaigns.error || plans.error
            : schedules.error || posts.error)
        }
        message={scheduling ? "" : message}
      />
      <div className="tabs" role="group" aria-label="Chế độ xem">
        <button
          className={!planning ? "active" : ""}
          aria-pressed={!planning}
          onClick={() => setPlanning(false)}
        >
          Lịch đăng
        </button>
        <button
          className={planning ? "active" : ""}
          aria-pressed={planning}
          onClick={() => setPlanning(true)}
        >
          {editor ? "Lập kế hoạch với AI" : "Kế hoạch chiến dịch"}
        </button>
      </div>
      <div hidden={planning} className="split">
        <section
          id="publication-schedules"
          className="card"
          aria-label="Lịch đăng Facebook"
        >
          <ScheduleWeek
            entries={schedules.data ?? []}
            selected={selectedDay}
            onSelect={(day) => {
              setSelectedDay(day);
              setLimit(5);
            }}
          />
          {schedules.loading ? (
            <Empty>Đang tải lịch đăng…</Empty>
          ) : (
            !selectedDay &&
            !schedules.data?.length && <Empty>Chưa có lịch đăng.</Empty>
          )}
          {visible.slice(0, limit).map((s) => (
            <article className={styles.entry} key={s.id}>
              <div className="row between wrap">
                <strong>{s.post.headline || s.post.topic}</strong>
                {s.status === "PENDING" ? (
                  <span className="badge">Đã lên lịch</span>
                ) : (
                  <Badge value={s.status} />
                )}
              </div>
              <time className="muted compact" dateTime={s.scheduledAt}>
                {dateTime(s.scheduledAt)}
              </time>
              {s.permalink && (
                <a
                  href={s.permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn secondary small"
                >
                  Xem bài trên Facebook
                </a>
              )}
              <Notice error={s.error} />
              {s.status === "UNCERTAIN" && (
                <p>
                  Kiểm tra Page trước khi xử lý tiếp. Hệ thống giữ nguyên bài và
                  không tự gửi lại.
                </p>
              )}
              {s.status === "UNCERTAIN" && user?.role === "ADMIN" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void action(`/schedules/${s.id}/reconcile`, "POST", {
                      externalPostId: f.get("externalPostId"),
                    });
                  }}
                >
                  <div className="field">
                    <label htmlFor={`reconcile-${s.id}`}>
                      Mã bài đăng trên Facebook để đối soát
                    </label>
                    <input
                      id={`reconcile-${s.id}`}
                      name="externalPostId"
                      required
                      pattern="[0-9]+_[0-9]+"
                      maxLength={100}
                    />
                  </div>
                  <button disabled={busy} className="btn secondary small">
                    Kiểm tra và xác nhận bài đã đăng
                  </button>
                </form>
              )}
              {["PENDING", "FAILED"].includes(s.status) && (
                <button
                  disabled={busy}
                  className="btn secondary small"
                  onClick={() => action(`/schedules/${s.id}`, "DELETE")}
                >
                  Hủy lịch
                </button>
              )}
            </article>
          ))}
          {visible.length > limit && (
            <button
              type="button"
              className="text-action"
              onClick={() => setLimit(limit + 5)}
            >
              Xem thêm lịch đăng ({visible.length - limit})
            </button>
          )}
        </section>
        <section className={`card ${styles.schedule}`}>
          <h2>Đặt lịch đăng Facebook</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (
                !connectedPage ||
                !selectedPost ||
                busy ||
                posts.error ||
                facebook.refreshing
              )
                return;
              const f = new FormData(e.currentTarget);
              const value = String(f.get("scheduledAt"));
              const [contentId, expectedVersion] = String(
                f.get("prContent") ?? "",
              ).split(":");
              void action(`/posts/${selectedPost.id}/schedule`, "POST", {
                scheduledAt: new Date(value).toISOString(),
                target: "FACEBOOK",
                confirmFacebook: f.get("confirmFacebook") === "on",
                ...(contentId
                  ? {
                      pr: {
                        contentId,
                        expectedVersion: Number(expectedVersion),
                      },
                    }
                  : {}),
              });
            }}
          >
            <div className={`row between ${styles.connection}`}>
              {facebook.loading || facebook.refreshing ? (
                <span role="status">Đang kiểm tra kết nối…</span>
              ) : connectedPage ? (
                <span className="row">
                  <CircleCheck size={17} aria-hidden />
                  {connectedPage.pageName || "Đã kết nối Facebook"}
                </span>
              ) : (
                <span>
                  {displayError(
                    facebook.error ||
                      facebook.data?.error ||
                      "Facebook chưa kết nối.",
                  )}
                </span>
              )}
              <button
                type="button"
                className="icon-button"
                title="Kiểm tra lại kết nối"
                aria-label="Kiểm tra lại kết nối"
                disabled={facebook.loading || facebook.refreshing}
                onClick={facebook.refresh}
              >
                <RefreshCw size={16} aria-hidden />
              </button>
            </div>
            {pageHealth && pageHealth.status !== "OK" && (
              <Notice error={pageHealth.message} />
            )}
            <PostPicker
              id="schedule-post"
              name="postId"
              label="Bài đã duyệt"
              posts={eligible}
              value={selectedPost?.id ?? ""}
              onChange={(id) => {
                setSelection(id);
                setMessage("");
              }}
              placeholder={
                posts.loading
                  ? "Đang tải bài…"
                  : !eligible.length
                    ? "Chưa có bài Facebook đã duyệt"
                    : "Chọn bài"
              }
              required
            />
            <div className="field">
              <label htmlFor="schedule-time">
                Ngày giờ đăng <small className="muted">(giờ thiết bị)</small>
              </label>
              <input
                id="schedule-time"
                name="scheduledAt"
                type="datetime-local"
                required
              />
            </div>
            {prEnabled && (
              <div className="field">
                <label htmlFor="schedule-pr">Bình luận PR sau khi đăng</label>
                <select id="schedule-pr" name="prContent">
                  <option value="">Không kèm bình luận PR</option>
                  {approvedPr.map((item) => (
                    <option key={item.id} value={`${item.id}:${item.version}`}>
                      {item.text.length > 45
                        ? item.text.slice(0, 42) + "…"
                        : item.text}{" "}
                      · Bản {item.version}
                    </option>
                  ))}
                </select>
                <p className="hint">
                  {prConfig.data?.mode === "AUTO"
                    ? "Bình luận đã chọn sẽ được tự động gửi sau khi xác nhận bài đã đăng."
                    : "Người duyệt xác nhận gửi bình luận trong Studio PR sau khi bài đã đăng."}{" "}
                  <Link href="/studio/pr">Mở Studio PR</Link>
                </p>
              </div>
            )}
            <Notice
              error={prConfig.error || (prEnabled ? prContents.error : "")}
            />
            <div className="field">
              <label className="check-row">
                <input
                  key={`${connectedPage?.pageId}-${selectedPost?.id}`}
                  type="checkbox"
                  name="confirmFacebook"
                  disabled={!connectedPage || !selectedPost}
                  required
                />{" "}
                Tôi xác nhận đăng công khai nội dung và ảnh đã duyệt lên{" "}
                {connectedPage?.pageName || "Facebook Page"} vào giờ đã chọn.
              </label>
            </div>
            {scheduling && <Notice error={error} message={message} />}
            <button
              className="btn"
              disabled={
                busy ||
                !connectedPage ||
                !selectedPost ||
                !!posts.error ||
                facebook.refreshing
              }
            >
              <CalendarDays size={17} aria-hidden />{" "}
              {busy ? "Đang xử lý…" : "Lưu lịch đăng"}
            </button>
          </form>
        </section>
      </div>
      <div
        hidden={!planning}
        className={editor ? `grid two ${styles.plans}` : undefined}
      >
        {editor && (
          <section className="card">
            <h2>Lập kế hoạch với AI</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void action(`/campaigns/${f.get("campaignId")}/plan`, "POST", {
                  brief: f.get("brief"),
                  count: Number(f.get("count")),
                });
              }}
            >
              <div className="field">
                <label htmlFor="plan-campaign">Chiến dịch</label>
                <select id="plan-campaign" name="campaignId" required>
                  <option value="">Chọn chiến dịch</option>
                  {campaigns.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="plan-brief">
                  Mục tiêu, đối tượng, khoảng thời gian và dữ kiện
                </label>
                <textarea
                  id="plan-brief"
                  name="brief"
                  required
                  maxLength={5000}
                  rows={5}
                  placeholder="Ví dụ: Giới thiệu dịch vụ sửa xe đạp cho sinh viên, trong tuần tới…"
                />
              </div>
              <div className="field">
                <label htmlFor="plan-count">Số ý tưởng</label>
                <input
                  id="plan-count"
                  name="count"
                  type="number"
                  min={1}
                  max={20}
                  defaultValue={5}
                  required
                />
              </div>
              <button className="btn" disabled={busy}>
                <Sparkles size={17} aria-hidden /> Tạo kế hoạch
              </button>
            </form>
          </section>
        )}
        <section className="stack">
          <h2>Kế hoạch chiến dịch</h2>
          {plans.loading && <p role="status">Đang tải kế hoạch…</p>}
          {!plans.loading && !plans.error && !plans.data?.length && (
            <Empty>
              Chưa có kế hoạch. Tạo chiến dịch rồi gửi yêu cầu lập kế hoạch.
            </Empty>
          )}
          {plans.data?.map((p) => (
            <details className={`card ${styles.plan}`} key={p.id}>
              <summary>
                <strong>{p.campaign?.name || "Kế hoạch"}</strong>
                <Badge value={p.status} />
                {!!p.result?.items.length && (
                  <small className="muted">
                    {p.result.items.length} ý tưởng
                  </small>
                )}
              </summary>
              <Notice error={p.job?.error} />
              <p>{p.result?.summary}</p>
              {p.result?.knowledgeStatus && (
                <p className="muted">
                  {knowledgeStatuses[p.result.knowledgeStatus]}
                </p>
              )}
              {!!p.result?.groundedSources?.length && (
                <p className="hint mb">
                  Đã tham chiếu {p.result.groundedSources.length} nguồn tri
                  thức.
                </p>
              )}
              {reviewer && p.status === "PENDING_APPROVAL" && (
                <div className="row wrap">
                  <button
                    disabled={busy}
                    className="btn"
                    onClick={() =>
                      action(`/artifacts/${p.id}/approve`, "PATCH")
                    }
                  >
                    Duyệt kế hoạch
                  </button>
                  <button
                    disabled={busy}
                    className="btn secondary"
                    onClick={() => action(`/artifacts/${p.id}/reject`, "PATCH")}
                  >
                    Từ chối
                  </button>
                </div>
              )}
              {editor && p.status === "FAILED" && (
                <button
                  disabled={busy}
                  className="btn secondary"
                  onClick={() => action(`/artifacts/${p.id}/retry`)}
                >
                  Thử lại
                </button>
              )}
              {p.result?.items.map((idea, i) => (
                <div className="comment" key={i}>
                  <strong>
                    {i + 1}. {idea.topic}
                  </strong>
                  <p className="muted">
                    {contentKinds[idea.contentKind ?? "POST"]} · {idea.platform}{" "}
                    · {idea.suggestedDate} · {idea.targetAudience}
                  </p>
                  <p>{idea.rationale}</p>
                  {p.createdPosts?.[i] ? (
                    <Link href="/studio" className="btn secondary small">
                      Đã tạo bài — mở Studio
                    </Link>
                  ) : (
                    editor &&
                    p.status === "APPROVED" && (
                      <button
                        disabled={busy}
                        className="btn secondary small"
                        onClick={() => action(`/artifacts/${p.id}/items/${i}`)}
                      >
                        Tạo bản nháp bài viết
                      </button>
                    )
                  )}
                </div>
              ))}
            </details>
          ))}
        </section>
      </div>
    </>
  );
}
