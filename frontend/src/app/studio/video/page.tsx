"use client";
import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Clapperboard,
  Download,
  RefreshCw,
  Video,
} from "lucide-react";
import { displayError } from "@/lib/presentation";
import { api, send, errorMessage, useResource } from "@/lib/api";
import type { VideoJob } from "@/lib/types";
import { PageTitle, Notice, Empty, dateTime } from "@/components/ui";
import { useAuth } from "@/components/shell";
import VideoScriptPanel from "./script-panel";
import {
  validDuration,
  VideoEstimate,
  type VideoOptions,
} from "./generation-options";
import styles from "../studio.module.css";

const statusLabel: Record<string, string> = {
  QUEUED: "Đang chờ trong hàng đợi",
  PENDING: "Đang tạo",
  SUCCEEDED: "Hoàn tất",
  FAILED: "Thất bại",
};
const providerLabel: Record<VideoJob["provider"], string> = {
  kie: "Grok Imagine",
  fal: "Wan 3",
  agnes: "Agnes",
  mock: "Mô phỏng",
};
function VideoStatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`badge ${status === "SUCCEEDED" ? "good" : status === "FAILED" ? "danger" : ""}`}
    >
      {statusLabel[status] || "Chưa rõ trạng thái"}
    </span>
  );
}
const publicationStatusLabel: Record<string, string> = {
  PENDING: "Đã đặt lịch",
  UPLOADING: "Đang tải lên Meta",
  UPLOADED: "Đã tải lên Meta, chờ giờ đăng",
  PUBLISHING: "Meta đang xử lý",
  UNCERTAIN: "Cần đối soát trên Meta",
  PUBLISHED: "Đã đăng trên Facebook",
  FAILED: "Đăng không thành công",
};

type Schedule = {
  id: string;
  videoJobId: string;
  scheduledAt: string;
  status: string;
  approvalCurrent: boolean;
  cancelable: boolean;
  pageId: string | null;
  error: string | null;
  permalink: string | null;
  publishedAt: string | null;
  verifiedAt: string | null;
};

function JobDetail({
  job,
  schedule,
  canApprove,
  canSchedule,
  canReconcile,
  busy,
  onApprove,
  onSchedule,
  onCancelSchedule,
  onReconcile,
}: {
  job: VideoJob;
  schedule?: Schedule;
  canApprove: boolean;
  canSchedule: boolean;
  canReconcile: boolean;
  busy: boolean;
  onApprove: () => void;
  onSchedule: (date: string, caption: string, confirmFacebook: boolean) => void;
  onCancelSchedule: (id: string) => void;
  onReconcile: (id: string) => void;
}) {
  const width = job.result?.width;
  const height = job.result?.height;
  const unsupportedReel = !!(
    width &&
    height &&
    (width < 540 || height < 960 || width * 16 !== height * 9)
  );
  return (
    <div className="stack">
      {job.status === "PENDING" && (
        <p className="notice info">
          {job.params.phase === "STUDIO_QUEUED"
            ? "Studio đang chờ gửi yêu cầu."
            : job.params.phase === "QUEUED"
              ? "Nhà cung cấp đã nhận yêu cầu và đang xếp hàng."
              : "Đang tạo video."}
        </p>
      )}
      {job.status === "FAILED" && (
        <div role="alert" className="notice error">
          Không tạo được video. {job.error && displayError(job.error)}
        </div>
      )}
      {job.result && (
        <>
          <video controls src={job.result.url} className={styles.player} />
          <div className="row wrap">
            <a className="btn secondary" href={job.result.url} download>
              <Download size={17} aria-hidden /> Tải video xuống
            </a>
          </div>
          {job.result.verification === "CONTAINER_ONLY" && (
            <p className="hint">
              Mới kiểm tra định dạng tệp. Hãy xem toàn bộ video trước khi duyệt.
            </p>
          )}
        </>
      )}
      {job.result && (
        <>
          <div className="row wrap">
            {job.approval ? (
              <span className="badge good">
                Đã duyệt · {dateTime(job.approval.reviewedAt)}
              </span>
            ) : (
              <span className="badge">Chờ duyệt video</span>
            )}
            {canApprove && !job.approval && job.result.sha256 && (
              <button
                className="btn"
                type="button"
                onClick={onApprove}
                disabled={busy}
              >
                Duyệt bản video này
              </button>
            )}
          </div>
          {schedule ? (
            <div className="stack">
              <div className="row wrap">
                <span
                  className={`badge ${schedule.status === "PUBLISHED" ? "good" : schedule.status === "FAILED" ? "danger" : ""}`}
                >
                  {publicationStatusLabel[schedule.status] ||
                    "Chưa rõ trạng thái đăng"}
                </span>
                <span className="muted">
                  Giờ hẹn {dateTime(schedule.scheduledAt)}
                </span>
              </div>
              {schedule.status === "PENDING" &&
                (!schedule.approvalCurrent || !schedule.pageId) && (
                  <p className="hint">
                    Hãy hủy lịch cũ và đặt lại lịch với bản đã duyệt và xác nhận
                    đăng công khai.
                  </p>
                )}
              {schedule.error && (
                <p role="status" className="notice error">
                  {displayError(schedule.error)}
                </p>
              )}
              {schedule.status === "PUBLISHED" && (
                <div className="row wrap">
                  {schedule.permalink && (
                    <a
                      className="btn secondary"
                      href={schedule.permalink}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Xem trên Facebook
                    </a>
                  )}
                  <span className="muted">
                    {schedule.publishedAt
                      ? `Giờ Meta đăng ${dateTime(schedule.publishedAt)}`
                      : schedule.verifiedAt &&
                        `Đã xác minh lúc ${dateTime(schedule.verifiedAt)}`}
                  </span>
                </div>
              )}
              {schedule.cancelable && canSchedule && (
                <div>
                  <button
                    className="btn secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => onCancelSchedule(schedule.id)}
                  >
                    Hủy lịch
                  </button>
                </div>
              )}
              {schedule.status === "UNCERTAIN" && canReconcile && (
                <div>
                  <button
                    className="btn secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => onReconcile(schedule.id)}
                  >
                    Kiểm tra lại trên Facebook
                  </button>
                </div>
              )}
            </div>
          ) : canSchedule && job.approval ? (
            unsupportedReel ? (
              <p className="hint">
                Đăng Facebook Reel cần video dọc 9:16, từ 540 × 960.
              </p>
            ) : (
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fields = new FormData(e.currentTarget);
                  onSchedule(
                    String(fields.get("scheduledAt")),
                    String(fields.get("caption") ?? ""),
                    fields.has("confirmFacebook"),
                  );
                }}
              >
                <div>
                  <label htmlFor={`video-schedule-${job.jobId}`}>
                    Giờ đăng theo múi giờ trên thiết bị
                  </label>
                  <input
                    id={`video-schedule-${job.jobId}`}
                    name="scheduledAt"
                    type="datetime-local"
                    required
                    disabled={busy}
                  />
                </div>
                <div>
                  <label htmlFor={`video-caption-${job.jobId}`}>
                    Chú thích trên Facebook (tùy chọn)
                  </label>
                  <textarea
                    id={`video-caption-${job.jobId}`}
                    name="caption"
                    rows={2}
                    maxLength={2200}
                    disabled={busy}
                  />
                </div>
                <label className="check-row">
                  <input
                    name="confirmFacebook"
                    type="checkbox"
                    required
                    disabled={busy}
                  />
                  Đăng video công khai dưới dạng Reel trên Facebook Page đã kết
                  nối
                </label>
                <div>
                  <button className="btn secondary" disabled={busy}>
                    Đặt lịch video
                  </button>
                </div>
              </form>
            )
          ) : null}
        </>
      )}
    </div>
  );
}

export default function VideoStudioPage() {
  const submission = useRef<{ signature: string; id: string } | null>(null);
  const user = useAuth();
  const writable = user?.role === "ADMIN" || user?.role === "EDITOR";
  const canApprove = user?.role === "ADMIN" || user?.role === "REVIEWER";
  const [jobs, setJobs] = useState<VideoJob[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState("");
  const [manual, setManual] = useState(false);
  const [limit, setLimit] = useState(5);
  const results = useRef<HTMLElement>(null);
  const {
    data: schedules,
    error: scheduleError,
    refresh: refreshSchedules,
  } = useResource<Schedule[]>("/video/schedules", 10000);

  const { data: options, error: optionsError } =
    useResource<VideoOptions>("/video/options");
  const [selectedDuration, setSelectedDuration] = useState<string>();
  const duration =
    selectedDuration ?? (options?.provider === "kie" ? "15" : "5");
  const seconds = Number(duration);
  const canGenerate = writable && !!options?.enabled && !busy;
  const canCreate = canGenerate && validDuration(options, seconds);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api<VideoJob[]>("/video/jobs?limit=50")
      .then((list) => {
        if (active) {
          setJobs(list);
          setLoadError("");
        }
      })
      .catch((e: unknown) => {
        if (active) setLoadError(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [revision]);

  // Tự cập nhật từng job đang PENDING mỗi 10 giây cho đến khi có kết quả cuối.
  const pendingKey = (jobs ?? [])
    .filter((job) => job.status === "PENDING")
    .map((job) => job.jobId)
    .join(",");
  useEffect(() => {
    if (!pendingKey) return;
    const ids = pendingKey.split(",");
    const timer = setInterval(() => {
      if (document.hidden) return;
      ids.forEach((jobId) => {
        api<VideoJob>(`/video/jobs/${jobId}`)
          .then((state) => {
            setLoadError("");
            setJobs((prev) =>
              prev
                ? prev.map((job) => (job.jobId === jobId ? state : job))
                : prev,
            );
          })
          .catch((err: unknown) => setLoadError(errorMessage(err)));
      });
    }, 10000);
    return () => clearInterval(timer);
  }, [pendingKey]);

  async function applyVideoAction(url: string, body: object, message: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await send(url, "POST", body);
      setNotice(message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRevision((value) => value + 1);
      refreshSchedules();
      setBusy(false);
    }
  }

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canCreate) return;
    const form = e.currentTarget;
    const f = new FormData(form);
    const prompt = String(f.get("prompt") ?? "").trim();
    if (!prompt) {
      setError("Hãy nhập mô tả video.");
      return;
    }
    await submitVideo(
      {
        prompt,
        duration: seconds,
        aspectRatio: f.get("aspectRatio"),
      },
      () => {
        form.reset();
        setSelectedDuration(undefined);
      },
    );
  }

  async function submitVideo(
    input:
      | {
          prompt: string;
          duration: number;
          aspectRatio: FormDataEntryValue | null;
        }
      | { scriptJobId: string; scriptVersion: number },
    afterSubmit?: () => void,
  ) {
    if (!canGenerate || !options) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const request = { ...input, expectedProvider: options.provider };
      const signature = JSON.stringify(request);
      if (submission.current?.signature !== signature)
        submission.current = { signature, id: crypto.randomUUID() };
      const job = await send<VideoJob>("/video/jobs", "POST", {
        ...request,
        requestId: submission.current.id,
      });
      submission.current = null;
      setJobs((prev) =>
        prev ? [job, ...prev.filter((j) => j.jobId !== job.jobId)] : [job],
      );
      setExpanded(job.jobId);
      results.current?.scrollIntoView({ block: "start" });
      if (job.status === "FAILED")
        setError(job.error || "Tác vụ video thất bại.");
      else setNotice("Đã ghi nhận yêu cầu tạo video.");
      afterSubmit?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle
        title="Video Studio"
        description="Từ bài đã duyệt đến kịch bản, video và lịch đăng Reel."
      >
        {options && (
          <span
            className={`badge ${styles.videoStatus} ${options.enabled ? "" : "warn"}`}
          >
            <Clapperboard size={17} aria-hidden />
            {options.enabled ? "Đã bật tạo video" : "Đang tắt tạo video"}
          </span>
        )}
      </PageTitle>
      <Notice error={error || loadError || scheduleError || optionsError} />
      {notice && (
        <p role="status" className="notice success">
          {notice}
        </p>
      )}
      {writable && options?.provider === "fal" && (
        <p className="notice info">
          Wan 3 · 720p.{" "}
          {options.enabled
            ? "Video tạo tại đây được tính phí theo thời lượng."
            : "Tính năng tạo video trả phí đang tắt."}{" "}
          <a
            href="https://fal.ai/sandbox?models=d9ohpgcregj2ncqltp7g&op=video.text_to_video"
            target="_blank"
            rel="noreferrer"
          >
            Mở fal Sandbox
          </a>{" "}
          để kiểm tra lượt miễn phí.
        </p>
      )}
      {writable && options?.provider === "kie" && (
        <p className="notice info">
          <strong>Grok Imagine · Kie.ai · 720p</strong>{" "}
          {options.enabled
            ? "Mỗi lần tạo video sẽ dùng credit Kie.ai theo thời lượng."
            : "Tạo video đang tắt. Hãy kiểm tra cấu hình Kie.ai trên máy chủ."}
        </p>
      )}
      <div className={`grid two ${styles.columns}`}>
        <div>
          {writable && (
            <div className="tabs" role="group" aria-label="Cách tạo video">
              <button
                type="button"
                aria-pressed={!manual}
                className={!manual ? "active" : ""}
                onClick={() => setManual(false)}
              >
                Từ bài viết
              </button>
              <button
                type="button"
                aria-pressed={manual}
                className={manual ? "active" : ""}
                onClick={() => setManual(true)}
              >
                Từ mô tả
              </button>
            </div>
          )}
          <div hidden={manual && writable}>
            <VideoScriptPanel
              options={options}
              canGenerate={canGenerate}
              onGenerate={(scriptJobId, scriptVersion) =>
                void submitVideo({ scriptJobId, scriptVersion })
              }
            />
          </div>
          {writable && (
            <section className="card" hidden={!manual}>
              <h2>Tạo video mới</h2>
              <form onSubmit={create}>
                <fieldset
                  disabled={!canGenerate}
                  style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
                >
                  <div className="field">
                    <label htmlFor="video-prompt">Mô tả video</label>
                    <textarea
                      id="video-prompt"
                      name="prompt"
                      rows={4}
                      required
                      maxLength={2000}
                      placeholder="Ví dụ: Quay ly cà phê tái sử dụng trên bàn gỗ, ánh sáng ban ngày, camera di chuyển chậm, không có chữ trong khung hình."
                    />
                  </div>
                  <div className="grid two">
                    <div className="field">
                      <label htmlFor="video-duration">Thời lượng (giây)</label>
                      <input
                        type="number"
                        required
                        min={options?.minDuration ?? 3}
                        max={options?.maxDuration ?? 30}
                        id="video-duration"
                        name="duration"
                        value={duration}
                        onChange={(event) =>
                          setSelectedDuration(event.target.value)
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="video-aspect">Tỷ lệ khung hình</label>
                      <select
                        id="video-aspect"
                        name="aspectRatio"
                        defaultValue="9:16"
                      >
                        <option value="16:9">16:9 — ngang</option>
                        <option value="9:16">9:16 — dọc</option>
                        <option value="1:1">1:1 — vuông</option>
                      </select>
                    </div>
                  </div>
                  <VideoEstimate options={options} seconds={seconds} />
                  <button disabled={!canCreate} className="btn full">
                    <Video size={18} aria-hidden />{" "}
                    {busy ? "Đang gửi yêu cầu…" : "Tạo video"}
                  </button>
                </fieldset>
              </form>
            </section>
          )}
        </div>
        <section className={`card ${styles.videoList}`} ref={results}>
          <div className="row between wrap mb">
            <h2>Danh sách video</h2>
            <button
              className="btn secondary"
              type="button"
              onClick={() => setRevision((x) => x + 1)}
            >
              <RefreshCw size={17} aria-hidden /> Tải lại
            </button>
          </div>
          {jobs === null ? (
            loadError ? (
              <Empty>Không tải được danh sách video. Hãy thử Tải lại.</Empty>
            ) : (
              <p>Đang tải danh sách video…</p>
            )
          ) : jobs.length === 0 ? (
            <Empty>Chưa có video.</Empty>
          ) : (
            <>
              {jobs.slice(0, limit).map((job) => {
                const schedule = schedules?.find(
                  (item) =>
                    item.videoJobId === job.jobId &&
                    item.status !== "CANCELLED",
                );
                return (
                  <article className={styles.job} key={job.jobId}>
                    <button
                      type="button"
                      className={styles.videoRow}
                      aria-expanded={expanded === job.jobId}
                      onClick={() =>
                        setExpanded(expanded === job.jobId ? "" : job.jobId)
                      }
                    >
                      <span className="row between wrap">
                        <span className="row wrap">
                          <VideoStatusBadge
                            status={
                              job.status === "PENDING" &&
                              (job.params.phase === "QUEUED" ||
                                job.params.phase === "STUDIO_QUEUED")
                                ? "QUEUED"
                                : job.status
                            }
                          />
                          {schedule ? (
                            <small>
                              {publicationStatusLabel[schedule.status] ||
                                "Chưa rõ trạng thái đăng"}
                            </small>
                          ) : (
                            job.result && (
                              <small>
                                {job.approval ? "Đã duyệt" : "Chờ duyệt"}
                              </small>
                            )
                          )}
                        </span>
                        <ChevronDown size={18} aria-hidden />
                      </span>
                      <strong>{job.prompt}</strong>
                      <small className="muted">
                        {providerLabel[job.provider] && `${providerLabel[job.provider]} · `}
                        {job.result?.duration ?? job.params.duration} giây ·{" "}
                        {job.params.aspectRatio} · {dateTime(job.createdAt)}
                      </small>
                    </button>
                    {expanded === job.jobId && (
                      <JobDetail
                        job={job}
                        schedule={schedule}
                        canApprove={canApprove}
                        canSchedule={writable}
                        canReconcile={user?.role === "ADMIN"}
                        busy={busy}
                        onApprove={() =>
                          void applyVideoAction(
                            `/video/jobs/${job.jobId}/approve`,
                            { expectedSha256: job.result?.sha256 },
                            "Đã duyệt bản video này.",
                          )
                        }
                        onSchedule={(date, caption, confirmFacebook) =>
                          void applyVideoAction(
                            "/video/schedules",
                            {
                              videoJobId: job.jobId,
                              scheduledAt: new Date(date).toISOString(),
                              expectedSha256: job.approval?.sha256,
                              caption,
                              confirmFacebook,
                            },
                            "Đã đặt lịch đăng Reel lên Facebook.",
                          )
                        }
                        onCancelSchedule={(id) =>
                          void applyVideoAction(
                            `/video/schedules/${id}/cancel`,
                            {},
                            "Đã hủy lịch đăng video.",
                          )
                        }
                        onReconcile={(id) =>
                          void applyVideoAction(
                            `/video/schedules/${id}/reconcile`,
                            {},
                            "Đã kiểm tra trạng thái trên Facebook.",
                          )
                        }
                      />
                    )}
                  </article>
                );
              })}
              {jobs.length > limit && (
                <button
                  type="button"
                  className="btn secondary full"
                  onClick={() => setLimit(limit + 5)}
                >
                  Xem thêm video
                </button>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}
