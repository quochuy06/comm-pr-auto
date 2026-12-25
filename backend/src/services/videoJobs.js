import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { HttpError } from "../lib/errors.js";
import { mediaDir } from "./images.js";
import { getVideoProvider } from "./video/provider.js";
import { fitKieVideo } from "./video/kieMedia.js";
import { videoApproval } from "./videoApprovals.js";
import { acceptedVideoInput } from "./videoScripts.js";

const run = promisify(execFile);
export const videoDir = path.join(mediaDir, "videos");
const DEFAULT_DEADLINE_MS = 15 * 60 * 1000;
const MAX_BYTES = 50 * 1024 * 1024;
export const VIDEO_WORKFLOW_MODE = "VIDEO_WORKFLOW_V1";
const QUEUED = "video-queued";
const SUBMITTING = "video-submitting";
const POLLING = "video-polling";
const RATIOS = { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [720, 720] };

const deadlineMs = () => {
  const raw = Number(process.env.VIDEO_JOB_DEADLINE_MS);
  return Number.isSafeInteger(raw) && raw >= 60000 ? raw : DEFAULT_DEADLINE_MS;
};

export function validateVideoInput(input = {}, providerName = "fal") {
  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  if (!prompt || prompt.length > 2000)
    throw new HttpError(400, "Prompt video phải từ 1 đến 2000 ký tự.");
  const isKie = providerName === "kie";
  const duration = input.duration === undefined ? (isKie ? 15 : 5) : Number(input.duration);
  const minimum = isKie ? 6 : 3;
  const limit = providerName === "agnes" ? 15 : 30;
  if (!Number.isInteger(duration) || duration < minimum || duration > limit)
    throw new HttpError(400, `Thời lượng video phải từ ${minimum} đến ${limit} giây.`);
  const aspectRatio = input.aspectRatio ?? (isKie ? "9:16" : "16:9");
  const dims = RATIOS[aspectRatio];
  if (typeof aspectRatio !== "string" || !Object.hasOwn(RATIOS, aspectRatio)) throw new HttpError(400, "Tỷ lệ khung hình phải là 16:9, 9:16 hoặc 1:1.");
  return {
    prompt,
    duration,
    aspectRatio,
    width: dims[0],
    height: dims[1],
    scriptVersion:
      Number.isInteger(input.scriptVersion) && input.scriptVersion > 0
        ? input.scriptVersion
        : 1,
  };
}

export async function listVideoJobs(db, { limit = 50 } = {}) {
  const capped = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const assets = await db.videoAsset.findMany({
    orderBy: { createdAt: "desc" },
    take: capped,
    include: { job: { include: { attempts: true } } },
  });
  return Promise.all(assets.map((a) => getVideoState(db, a.jobId)));
}

export async function getVideoState(db, jobId) {
  const asset = await db.videoAsset.findUnique({
    where: { jobId },
    include: { job: { include: { attempts: true } } },
  });
  if (!asset) throw new HttpError(404, "Không tìm thấy tác vụ video.");
  return {
    jobId,
    assetId: asset.id,
    status: asset.status,
    provider: asset.provider,
    prompt: asset.prompt,
    params: asset.params,
    approval: videoApproval(asset),
    result:
      asset.status === "SUCCEEDED"
        ? {
            url: asset.filePath,
            sha256: asset.sha256,
            mimeType: asset.mimeType,
            duration: asset.duration,
            width: asset.width,
            height: asset.height,
            codec: asset.codec,
            verification: asset.verification,
          }
        : null,
    error: asset.error,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
  };
}

// Creates a generation job. The provider job ID is persisted BEFORE any poll:
// after a restart the job must be polled, never re-generated (HOANG-API04).
export async function createVideoJob(
  db,
  input,
  { provider = getVideoProvider(), pageId = "default", entityId, requestedBy = "system", enqueue = false } = {},
) {
  const { scriptJobId } = input;
  const params = validateVideoInput(scriptJobId === undefined ? input
    : await acceptedVideoInput(db, pageId, scriptJobId, input.scriptVersion), provider.name);
  const jobId = input.requestId ?? randomUUID();
  if (typeof jobId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(jobId))
    throw new HttpError(400, "Mã yêu cầu video không hợp lệ.");
  const attemptId = randomUUID();
  const assetId = randomUUID();
  const snapshot = {
    kind: "video.generate", pageId, params, requestedBy, provider: provider.name,
    ...(scriptJobId !== undefined && { scriptJobId }),
  };
  try {
    await db.$transaction(async (tx) => {
      await tx.workflowJob.create({
        data: {
          id: jobId,
          kind: "video.generate",
          mode: enqueue ? VIDEO_WORKFLOW_MODE : "VIDEO_V1",
          entityId: entityId || assetId,
          status: "RUNNING",
          contractSnapshot: snapshot,
        },
      });
      await tx.workflowAttempt.create({
        data: {
          id: attemptId,
          jobId,
          leaseOwner: enqueue ? QUEUED : "video-api",
          leaseUntil: new Date(enqueue ? Date.now() : Date.now() + deadlineMs()),
        },
      });
      await tx.videoAsset.create({
        data: {
          id: assetId,
          jobId,
          provider: provider.name,
          prompt: params.prompt,
          params: {
            duration: params.duration,
            aspectRatio: params.aspectRatio,
            width: params.width,
            height: params.height,
            scriptVersion: params.scriptVersion,
            ...(enqueue ? { phase: "STUDIO_QUEUED" } : provider.name === "fal" && { phase: "QUEUED" }),
          },
        },
      });
    });
  } catch (err) {
    if (err.code !== "P2002" || !input.requestId) throw err;
    const prior = await db.workflowJob.findUnique({ where: { id: jobId } });
    const snapshot = prior?.contractSnapshot;
    if (prior?.kind !== "video.generate" || snapshot?.requestedBy !== requestedBy || snapshot.provider !== provider.name ||
        snapshot.pageId !== pageId || snapshot.scriptJobId !== scriptJobId || snapshot.params.prompt !== params.prompt ||
        snapshot.params.duration !== params.duration || snapshot.params.aspectRatio !== params.aspectRatio ||
        snapshot.params.scriptVersion !== params.scriptVersion)
      throw new HttpError(409, "Mã yêu cầu đã dùng cho tác vụ khác.");
    return getVideoState(db, jobId);
  }
  if (enqueue) return getVideoState(db, jobId);
  return submitToProvider(db, { jobId, attemptId, provider, snapshot });
}

async function submitToProvider(db, { jobId, attemptId, provider, snapshot, queued = false }) {
  let providerJobId;
  try {
    if (snapshot.scriptJobId)
      await acceptedVideoInput(db, snapshot.pageId, snapshot.scriptJobId, snapshot.params.scriptVersion);
    ({ providerJobId } = await provider.createJob(snapshot.params));
    if (!providerJobId || typeof providerJobId !== "string")
      throw new HttpError(502, "Nhà cung cấp chưa xác nhận mã tác vụ.");
  } catch (err) {
    const asset = await db.videoAsset.findUniqueOrThrow({ where: { jobId }, include: { job: { include: { attempts: true } } } });
    const message = err instanceof HttpError ? err.message : "Chưa rõ kết quả gửi. Kiểm tra lịch sử nhà cung cấp trước khi tạo lại.";
    const result = await finalize(db, asset, "FAILED", { error: message, jobError: "SUBMIT_FAILED" });
    if (queued) return result;
    throw new HttpError(err instanceof HttpError ? err.status : 502, message);
  }
  await db.$transaction([
    db.workflowAttempt.update({
      where: { id: attemptId },
      data: { providerJobId, leaseUntil: new Date(), ...(queued && { leaseOwner: POLLING }) },
    }),
    ...(queued ? [db.videoAsset.update({
      where: { jobId },
      data: { params: {
        duration: snapshot.params.duration, aspectRatio: snapshot.params.aspectRatio,
        width: snapshot.params.width, height: snapshot.params.height,
        scriptVersion: snapshot.params.scriptVersion, phase: "QUEUED",
      } },
    })] : []),
    db.workflowJob.update({
      where: { id: jobId },
      data: { contractSnapshot: { ...snapshot, providerJobId } },
    }),
  ]);
  return getVideoState(db, jobId);
}

export async function videoGenerationCandidates(db, jobIds) {
  const due = await db.workflowAttempt.findMany({
    where: {
      ...(jobIds && { jobId: { in: jobIds } }),
      leaseOwner: { in: [QUEUED, SUBMITTING, POLLING] }, leaseUntil: { lte: new Date() },
      job: { mode: VIDEO_WORKFLOW_MODE, videoAsset: { status: "PENDING" } },
    },
    select: { jobId: true, leaseOwner: true },
    orderBy: [{ leaseUntil: "asc" }, { id: "asc" }],
    take: 5,
  });
  return due.map(({ jobId, leaseOwner }) => ({ jobId, action: leaseOwner === QUEUED ? "SUBMIT" : "POLL" }));
}

async function workflowAsset(db, jobId) {
  const asset = await db.videoAsset.findUnique({
    where: { jobId }, include: { job: { include: { attempts: true } } },
  });
  if (asset?.job.mode !== VIDEO_WORKFLOW_MODE)
    throw new HttpError(404, "Không tìm thấy tác vụ HOANG-WF07.");
  return asset;
}

export async function submitQueuedVideo(db, jobId, { provider } = {}) {
  const asset = await workflowAsset(db, jobId);
  const attempt = asset.job.attempts[0];
  if (asset.status !== "PENDING" || attempt.leaseOwner !== QUEUED) return getVideoState(db, jobId);
  const now = new Date();
  const claim = await db.workflowAttempt.updateMany({
    where: { id: attempt.id, leaseOwner: QUEUED, providerJobId: null, leaseUntil: { lte: now } },
    data: { leaseOwner: SUBMITTING, leaseUntil: new Date(now.getTime() + deadlineMs()) },
  });
  if (!claim.count) return getVideoState(db, jobId);
  if (now - asset.createdAt > deadlineMs())
    return finalize(db, asset, "FAILED", {
      error: "Tác vụ video đã quá thời gian chờ gửi (PROVIDER_TIMEOUT).",
      jobError: "PROVIDER_TIMEOUT",
    });
  return submitToProvider(db, {
    jobId, attemptId: attempt.id, provider: provider ?? getVideoProvider(asset.provider),
    snapshot: asset.job.contractSnapshot, queued: true,
  });
}

export async function pollQueuedVideo(db, jobId, { provider } = {}) {
  const asset = await workflowAsset(db, jobId);
  const attempt = asset.job.attempts[0];
  const now = new Date();
  if (asset.status !== "PENDING" || attempt.leaseOwner === QUEUED || attempt.leaseUntil > now)
    return getVideoState(db, jobId);
  const lockUntil = new Date(now.getTime() + 240_000);
  const claim = await db.workflowAttempt.updateMany({
    where: { id: attempt.id, leaseUntil: { lte: now }, leaseOwner: attempt.leaseOwner },
    data: { leaseUntil: lockUntil },
  });
  if (!claim.count) return getVideoState(db, jobId);
  try {
    return await syncVideoJob(db, jobId, { provider, workflow: true });
  } finally {
    await db.workflowAttempt.updateMany({
      where: { id: attempt.id, leaseUntil: lockUntil },
      data: { leaseUntil: new Date(Date.now() + 15_000) },
    });
  }
}

// Polls the EXISTING provider job once. Never calls provider.createJob: a
// timeout or unknown result is reconciled later, not silently re-generated.
export async function syncVideoJob(db, jobId, { provider, workflow = false } = {}) {
  const asset = await db.videoAsset.findUnique({
    where: { jobId },
    include: { job: { include: { attempts: true } } },
  });
  if (!asset) throw new HttpError(404, "Không tìm thấy tác vụ video.");
  if (asset.status !== "PENDING" || (asset.job.mode === VIDEO_WORKFLOW_MODE && !workflow))
    return getVideoState(db, jobId);
  const attempt = asset.job.attempts.find((a) => a.providerJobId) || asset.job.attempts[0];
  if (!workflow && !attempt?.providerJobId && attempt?.leaseUntil > new Date()) return getVideoState(db, jobId);
  if (!attempt?.providerJobId)
    return finalize(db, asset, "FAILED", {
      error: "Thiếu provider job ID; không tự sinh lại.",
      jobError: "PROVIDER_NO_JOB",
    });
  let state;
  const timedOut = () => Date.now() - asset.createdAt.getTime() > deadlineMs();
  const timeout = () => finalize(db, asset, "FAILED", {
    error: "Tác vụ video quá thời gian chờ (PROVIDER_TIMEOUT). Kiểm tra tác vụ cũ trước khi tạo lại.",
    jobError: "PROVIDER_TIMEOUT",
  });
  try {
    provider ??= getVideoProvider(asset.provider);
    state = await provider.getJob(attempt.providerJobId);
  } catch (e) {
    if (workflow && timedOut()) return timeout();
    // Transient provider error: keep PENDING and let the caller retry later.
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, "Không kiểm tra được tác vụ video phía nhà cung cấp.");
  }
  if (state.status === "RUNNING" || state.status === "QUEUED") {
    if (workflow && timedOut()) return timeout();
    if (asset.provider === "fal" || workflow) {
      if (state.status === "RUNNING" && asset.params.phase !== "RUNNING")
        await db.videoAsset.updateMany({ where: { id: asset.id, status: "PENDING" }, data: { params: { ...asset.params, phase: "RUNNING" } } });
      return getVideoState(db, jobId);
    }
    if (timedOut()) return timeout();
    return getVideoState(db, jobId);
  }
  if (state.status === "FAILED")
    return finalize(db, asset, "FAILED", {
      error: state.error || "Tác vụ video thất bại phía nhà cung cấp.",
      jobError: "PROVIDER_FAILED",
    });
  let fetched;
  try {
    fetched = await provider.fetchVideo(state.videoUrl, asset.params || {});
  } catch (e) {
    if (workflow && timedOut()) return timeout();
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, "Không tải được video kết quả.");
  }
  let probe;
  try {
    probe = await verifyVideo(fetched.bytes, { kieSource: asset.provider === "kie" });
    if (asset.provider === "fal" && probe.verification !== "FFPROBE")
      throw new Error("Cần ffprobe để xác minh MP4 Wan 3.");
    if (asset.provider === "kie") {
      const bytes = await fitKieVideo(fetched.bytes, probe, asset.params);
      if (bytes !== fetched.bytes) {
        probe = await verifyVideo(bytes);
        fetched = { ...fetched, bytes };
      }
      if (probe.verification !== "FFPROBE" || Math.abs(probe.duration - asset.params.duration) > 0.1 ||
          probe.width !== asset.params.width || probe.height !== asset.params.height)
        throw new Error("Video Grok Imagine trả về có thời lượng hoặc kích thước khác yêu cầu.");
    }
  } catch (e) {
    return finalize(db, asset, "FAILED", {
      error: e.message || "MP4 kết quả không hợp lệ.",
      jobError: "MP4_INVALID",
    });
  }
  await mkdir(videoDir, { recursive: true });
  const filename = `${randomUUID()}.mp4`;
  await writeFile(path.join(videoDir, filename), fetched.bytes);
  const filePath = `/media/videos/${filename}`;
  const result = await finalize(db, asset, "SUCCEEDED", {
    filePath,
    sha256: createHash("sha256").update(fetched.bytes).digest("hex"),
    mimeType: "video/mp4",
    ...probe,
  });
  if (result.result?.url !== filePath)
    await rm(path.join(videoDir, filename), { force: true });
  return result;
}

// Lease only existing provider requests. Busy queues rotate to the back of
// the batch, and a restarted worker can reclaim an expired lease.
export async function pollDueVideoJobs(db) {
  const now = new Date();
  const due = await db.workflowAttempt.findMany({
    where: {
      leaseOwner: "video-api", leaseUntil: { lte: now },
      job: { mode: "VIDEO_V1", videoAsset: { status: "PENDING" } },
    },
    select: { id: true, jobId: true, providerJobId: true },
    orderBy: { leaseUntil: "asc" }, take: 5,
  });
  for (const attempt of due) {
    if (attempt.providerJobId) {
      const claim = await db.workflowAttempt.updateMany({
        where: { id: attempt.id, leaseUntil: { lte: now } },
        data: { leaseUntil: new Date(Date.now() + 30_000) },
      });
      if (!claim.count) continue;
    }
    try {
      await syncVideoJob(db, attempt.jobId);
    } catch (err) {
      console.error("Video poll:", attempt.jobId, err.status || err.name);
    }
  }
}

// For local development without n8n, run just the two HOANG-WF07 steps.
// The same database leases protect both paths from a second submission.
export async function processLocalVideoQueue(db, jobIds) {
  for (const { jobId, action } of await videoGenerationCandidates(db, jobIds)) {
    try {
      if (action === "SUBMIT") await submitQueuedVideo(db, jobId);
      else await pollQueuedVideo(db, jobId);
    } catch (err) {
      console.error("Video queue:", jobId, err.status || err.name);
    }
  }
}

export function startVideoWorker(db) {
  let stopped = false;
  let timer;
  async function tick() {
    try {
      if (process.env.VIDEO_LOCAL_WORKER === "true" && process.env.NODE_ENV !== "production")
        await processLocalVideoQueue(db);
      await pollDueVideoJobs(db);
    }
    catch (err) { console.error("Video worker:", err.code || err.name); }
    if (!stopped) {
      timer = setTimeout(tick, 15_000);
      timer.unref();
    }
  }
  void tick();
  return () => { stopped = true; clearTimeout(timer); };
}

async function finalize(db, asset, status, fields = {}) {
  const { jobError, error, ...assetFields } = fields;
  await db.$transaction(async (tx) => {
    const updated = await tx.videoAsset.updateMany({
      where: { id: asset.id, status: "PENDING" },
      data: { status, error: error || null, ...assetFields },
    });
    if (!updated.count) return;
    await tx.workflowJob.update({
      where: { id: asset.jobId },
      data: { status, error: jobError || null },
    });
    const attempt = asset.job.attempts.find((a) => a.providerJobId) || asset.job.attempts[0];
    if (attempt)
      await tx.workflowAttempt.update({
        where: { id: attempt.id },
        data: { receipt: { jobId: asset.jobId, attemptId: attempt.id, status } },
      });
  });
  return getVideoState(db, asset.jobId);
}

// ffprobe check of container/codec/duration/dimensions (G4 profile). Falls back
// to CONTAINER_ONLY when ffprobe is unavailable — recorded in the asset.
export async function verifyVideo(bytes, { forFacebook = false, kieSource = false } = {}) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 32)
    throw new Error("Video kết quả quá nhỏ hoặc rỗng.");
  if (bytes.length > MAX_BYTES)
    throw new Error("Video vượt quá giới hạn 50 MB.");
  if (bytes.slice(4, 8).toString("ascii") !== "ftyp")
    throw new Error("Tệp không phải MP4 (thiếu hộp ftyp).");
  const dir = await mkdtemp(path.join(os.tmpdir(), "video-probe-"));
  const file = path.join(dir, "probe.mp4");
  try {
    await writeFile(file, bytes);
    let raw;
    try {
      ({ stdout: raw } = await run(
        "ffprobe",
        ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file],
        { maxBuffer: 1 << 20, timeout: 10_000 },
      ));
    } catch (e) {
      if (e.code === "ENOENT")
        return { verification: "CONTAINER_ONLY", duration: null, width: null, height: null, codec: null };
      throw new Error("ffprobe không đọc được video kết quả.");
    }
    let info;
    try {
      info = JSON.parse(raw);
    } catch {
      throw new Error("ffprobe trả về dữ liệu không hợp lệ.");
    }
    const formatName = String(info.format?.format_name || "");
    if (!/(mp4|mov)/.test(formatName))
      throw new Error("Video không phải container MP4/MOV.");
    const stream = (info.streams || []).find((s) => s.codec_type === "video");
    if (!stream) throw new Error("Video không có luồng hình ảnh.");
    const duration = Number(info.format?.duration ?? stream.duration);
    const width = Number(stream.width);
    const height = Number(stream.height);
    if (!(duration > 0) || duration > (kieSource ? 30.1 : 30))
      throw new Error("Thời lượng video không hợp lệ (phải trong khoảng 0–30 giây).");
    if (!(width > 0 && height > 0) || width > 1920 || height > 1920)
      throw new Error("Kích thước video vượt giới hạn 1920px.");
    if (forFacebook) {
      const [frames, seconds] = String(stream.avg_frame_rate || "").split("/").map(Number);
      const fps = frames / seconds;
      if (duration < 3 || width < 540 || height < 960 || width * 16 !== height * 9 || !(fps >= 24 && fps <= 60))
        throw new Error("Facebook Reels yêu cầu video dọc 9:16, từ 540 × 960, dài ít nhất 3 giây và 24–60 fps.");
    }
    return { verification: "FFPROBE", duration, width, height, codec: stream.codec_name || null };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
