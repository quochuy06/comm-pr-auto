import { useState, type FormEvent } from "react";
import { Sparkles } from "lucide-react";
import styles from "../studio.module.css";
import { errorMessage, send, useResource } from "@/lib/api";
import { dateTime, Notice } from "@/components/ui";
import { useAuth } from "@/components/shell";
import { PostPicker } from "@/components/post-picker";
import {
  validDuration,
  VideoEstimate,
  type VideoOptions,
} from "./generation-options";

type SourcePost = { id: string; topic: string; headline: string | null };
type Scene = {
  seconds: number;
  visual: string;
  narration: string;
  sourceIds: string[];
};
type Draft = { title: string; prompt: string; scenes: Scene[] };
type Script = {
  version: number;
  draft: Draft;
  review: { reason: string } | null;
  acceptedAt: string | null;
  acceptedBy: string | null;
};
type ScriptJob = {
  jobId: string;
  postId: string;
  duration: number;
  aspectRatio: string;
  status: string;
  error: string | null;
  createdAt: string;
  script: Script | null;
};

const statusLabel: Record<string, string> = {
  QUEUED: "Đang chờ",
  RUNNING: "Đang soạn",
  FAILED: "Thất bại",
  CANCELLED: "Đã hủy",
};
const failureLabel: Record<string, string> = {
  VIDEO_SCRIPT_CONTEXT_FAILED: "Không đọc được bài hoặc nguồn đã duyệt.",
  VIDEO_SCRIPT_DRAFT_FAILED:
    "Kịch bản không đạt yêu cầu về phân cảnh, thời lượng hoặc nguồn.",
  VIDEO_SCRIPT_REVIEW_FAILED: "Chưa nhận được đánh giá dữ kiện hợp lệ.",
  VIDEO_SCRIPT_TIMEOUT:
    "Tác vụ quá thời gian chờ. Hãy tạo yêu cầu mới nếu cần.",
  VIDEO_SCRIPT_UNGROUNDED: "Kịch bản có dữ kiện chưa được xác nhận.",
  VIDEO_SCRIPT_SOURCE_CHANGED:
    "Bài viết hoặc nguồn đã duyệt vừa thay đổi. Hãy tạo kịch bản mới.",
};

function ScriptDraft({
  job,
  script,
  writable,
  canAccept,
  refresh,
}: {
  job: ScriptJob;
  script: Script;
  writable: boolean;
  canAccept: boolean;
  refresh: () => void;
}) {
  const [draft, setDraft] = useState(script.draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = JSON.stringify(draft) !== JSON.stringify(script.draft);
  const editable = writable && !script.acceptedAt;

  function changeScene(index: number, patch: Partial<Scene>) {
    setDraft((current) => ({
      ...current,
      scenes: current.scenes.map((scene, i) =>
        i === index ? { ...scene, ...patch } : scene,
      ),
    }));
  }

  async function update(action: "edit" | "accept") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const path = `/video/scripts/${job.jobId}`;
      const body = { expectedVersion: script.version };
      if (action === "edit")
        await send<ScriptJob>(path, "PATCH", { ...body, draft });
      else await send<ScriptJob>(`${path}/accept`, "POST", body);
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        void update("edit");
      }}
    >
      <Notice error={error} />
      {script.acceptedAt && (
        <p>Đã chấp nhận lúc {dateTime(script.acceptedAt)}.</p>
      )}
      {script.review && (
        <p className="muted">
          Đánh giá dữ kiện của bản do AI soạn · {script.review.reason}
        </p>
      )}
      {!script.review && !script.acceptedAt && (
        <p className="muted">
          Kiểm tra lại dữ kiện của bản đã chỉnh sửa trước khi chấp nhận.
        </p>
      )}
      <fieldset
        disabled={busy || !editable}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
        <label className="field">
          Tiêu đề
          <input
            value={draft.title}
            maxLength={200}
            required
            onChange={(event) =>
              setDraft({ ...draft, title: event.target.value })
            }
          />
        </label>
        <label className="field">
          Mô tả video
          <textarea
            value={draft.prompt}
            maxLength={2000}
            rows={4}
            required
            onChange={(event) =>
              setDraft({ ...draft, prompt: event.target.value })
            }
          />
        </label>
        {draft.scenes.map((scene, index) => (
          <div className="card" key={index}>
            <h4>Cảnh {index + 1}</h4>
            <label className="field">
              Thời lượng cảnh (giây)
              <input
                type="number"
                value={scene.seconds || ""}
                min={1}
                max={job.duration}
                required
                onChange={(event) =>
                  changeScene(index, { seconds: Number(event.target.value) })
                }
              />
            </label>
            <label className="field">
              Hình ảnh và chuyển động
              <textarea
                value={scene.visual}
                maxLength={800}
                rows={2}
                required
                onChange={(event) =>
                  changeScene(index, { visual: event.target.value })
                }
              />
            </label>
            <label className="field">
              Lời dẫn
              <textarea
                value={scene.narration}
                maxLength={500}
                rows={2}
                onChange={(event) =>
                  changeScene(index, { narration: event.target.value })
                }
              />
            </label>
            {scene.sourceIds.length > 0 && (
              <p className="hint">
                Nguồn từ{" "}
                {[
                  scene.sourceIds.includes(job.postId) && "bài viết đã duyệt",
                  scene.sourceIds.some((id) => id !== job.postId) &&
                    "tri thức thương hiệu",
                ]
                  .filter(Boolean)
                  .join(" và ")}
              </p>
            )}
          </div>
        ))}
        {editable && (
          <button
            className="btn secondary"
            disabled={busy || !dirty}
            type="submit"
          >
            Lưu chỉnh sửa
          </button>
        )}
      </fieldset>
      {canAccept && !script.acceptedAt && (
        <button
          className="btn"
          disabled={dirty || busy}
          type="button"
          onClick={() => void update("accept")}
        >
          Chấp nhận kịch bản
        </button>
      )}
    </form>
  );
}

export default function VideoScriptPanel({
  options,
  canGenerate,
  onGenerate,
}: {
  options: VideoOptions | null;
  canGenerate: boolean;
  onGenerate: (jobId: string, version: number) => void;
}) {
  const user = useAuth();
  const writable = user?.role === "ADMIN" || user?.role === "EDITOR";
  const canAccept = writable || user?.role === "REVIEWER";
  const posts = useResource<SourcePost[]>(
    writable ? "/video/scripts/posts" : null,
  );
  const scripts = useResource<ScriptJob[]>("/video/scripts", 5000);
  const [postId, setPostId] = useState("");
  const [limit, setLimit] = useState(5);
  const [selectedDuration, setSelectedDuration] = useState<string>();
  const scriptOptions = options?.provider === "kie" ? options : null;
  const duration = selectedDuration ?? (scriptOptions ? "15" : "8");
  const seconds = Number(duration);
  const [expanded, setExpanded] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canDraft =
    writable &&
    !busy &&
    posts.data?.some((post) => post.id === postId) &&
    validDuration(scriptOptions, seconds);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canDraft) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const job = await send<ScriptJob>("/video/scripts", "POST", {
        postId,
        duration: seconds,
        aspectRatio: data.get("aspectRatio"),
      });
      setExpanded(job.jobId);
      scripts.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <h2>Kịch bản video</h2>
      <Notice error={error || scripts.error || posts.error} />
      {writable && (
        <form onSubmit={create} className={styles.scriptForm}>
          <PostPicker
            posts={posts.data ?? []}
            value={postId}
            onChange={setPostId}
            label="Bài viết đã duyệt"
            placeholder={posts.loading ? "Đang tải…" : "Chọn bài viết"}
            disabled={busy || !posts.data?.length}
            required
          />
          {posts.data?.length === 0 && (
            <p className="hint mb">Chưa có bài đã duyệt có nội dung.</p>
          )}
          <div className="grid two">
            <label className="field">
              Thời lượng (giây)
              <input
                type="number"
                name="duration"
                min={scriptOptions?.minDuration ?? 3}
                max={scriptOptions?.maxDuration ?? 30}
                value={duration}
                onChange={(event) => setSelectedDuration(event.target.value)}
                required
                disabled={busy}
              />
            </label>
            <label className="field">
              Tỷ lệ khung hình
              <select name="aspectRatio" defaultValue="9:16" disabled={busy}>
                <option value="9:16">9:16 — dọc</option>
                <option value="16:9">16:9 — ngang</option>
                <option value="1:1">1:1 — vuông</option>
              </select>
            </label>
          </div>
          <VideoEstimate options={scriptOptions} seconds={seconds} />
          <button className="btn full" disabled={!canDraft}>
            <Sparkles size={17} aria-hidden />
            {busy ? "Đang gửi…" : "Soạn kịch bản"}
          </button>
        </form>
      )}
      {scripts.loading && <p>Đang tải kịch bản…</p>}
      {scripts.data?.length === 0 && (
        <p className="muted">Chưa có kịch bản video.</p>
      )}
      {scripts.data?.slice(0, limit).map((job) => (
        <article className={styles.job} key={job.jobId}>
          <div className="row between wrap">
            <button
              className="btn secondary"
              type="button"
              aria-expanded={expanded === job.jobId}
              onClick={() =>
                setExpanded(expanded === job.jobId ? "" : job.jobId)
              }
            >
              {job.script?.draft.title ||
                posts.data?.find((post) => post.id === job.postId)?.headline ||
                "Kịch bản video"}
            </button>
            <span
              className={`badge ${job.script?.acceptedAt ? "good" : job.status === "FAILED" ? "danger" : ""}`}
            >
              {job.script
                ? job.script.acceptedAt
                  ? "Đã chấp nhận"
                  : "Bản nháp"
                : statusLabel[job.status] || "Chưa rõ trạng thái"}
            </span>
          </div>
          {expanded === job.jobId && (
            <>
              <p className="muted">
                {job.duration} giây · {job.aspectRatio} ·{" "}
                {dateTime(job.createdAt)}
              </p>
              {job.error && (
                <Notice error={failureLabel[job.error] || job.error} />
              )}
              {job.script && (
                <ScriptDraft
                  key={`${job.jobId}:${job.script.version}`}
                  job={job}
                  script={job.script}
                  writable={writable}
                  canAccept={canAccept}
                  refresh={scripts.refresh}
                />
              )}
              {job.script?.acceptedAt && writable && (
                <>
                  <VideoEstimate options={options} seconds={job.duration} />
                  <button
                    className="btn"
                    type="button"
                    disabled={
                      !canGenerate || !validDuration(options, job.duration)
                    }
                    onClick={() => {
                      if (job.script) onGenerate(job.jobId, job.script.version);
                    }}
                  >
                    Tạo video từ kịch bản
                  </button>
                </>
              )}
            </>
          )}
        </article>
      ))}
      {(scripts.data?.length ?? 0) > limit && (
        <button
          type="button"
          className="btn secondary"
          onClick={() => setLimit(limit + 5)}
        >
          Xem thêm kịch bản
        </button>
      )}
    </section>
  );
}
