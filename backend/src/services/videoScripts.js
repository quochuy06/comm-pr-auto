import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { HttpError, audit } from "../lib/errors.js";
import { knowledgeScope } from "./knowledge.js";
import { validVideoScript } from "./videoScriptShape.js";

export const VIDEO_SCRIPT_KIND = "video.script";
const articleStatuses = ["APPROVED", "PUBLISHED"];
const ratios = ["9:16", "16:9", "1:1"];
const identifier = (value) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
function articleReferences(post) {
  const references = post.contentReview?.groundedSources;
  return Array.isArray(references)
    ? references.map((source) => ({ id: source?.id, version: source?.version }))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    : [];
}

const hashArticle = (post) => createHash("sha256")
  .update(JSON.stringify([post.headline || post.topic, post.content, post.approvedBy, articleReferences(post)]))
  .digest("hex");
const articleReady = (post) => post && articleStatuses.includes(post.status) && !!post.content?.trim();
const sourceIds = (context) => [context.postId, ...context.references.map((ref) => ref.id)];

export function checkVideoScriptContext(context) {
  if (Object.keys(context).some((key) => !["postId", "articleHash", "duration", "aspectRatio", "references"].includes(key)) ||
      !identifier(context.postId) || !/^[a-f0-9]{64}$/.test(context.articleHash) ||
      !Number.isInteger(context.duration) || context.duration < 3 || context.duration > 30 ||
      !ratios.includes(context.aspectRatio) ||
      !Array.isArray(context.references) || context.references.length > 5 ||
      !context.references.every((ref) => ref && Object.keys(ref).length === 2 &&
        identifier(ref.id) && Number.isSafeInteger(ref.version) && ref.version > 0) ||
      new Set(sourceIds(context)).size !== context.references.length + 1)
    throw new HttpError(400, "Đầu vào kịch bản video không hợp lệ.");
}

export function checkVideoScriptResult(result, context) {
  if (!result || Object.keys(result).length !== 2 || !validVideoScript(result.draft, context.duration, sourceIds(context)) ||
      result.review?.grounded !== true || typeof result.review.reason !== "string" ||
      !result.review.reason.trim() || result.review.reason.length > 1000 || Object.keys(result.review).length !== 2)
    throw new HttpError(400, "Kịch bản video hoặc kiểm tra nguồn không hợp lệ.");
}

function staleSource() {
  return new HttpError(409, "Bài viết hoặc nguồn đã duyệt vừa thay đổi. Hãy tạo kịch bản mới.");
}

async function lockedArticle(db, postId) {
  await db.$queryRaw`SELECT id FROM "Post" WHERE id = ${postId} FOR SHARE`;
  return db.post.findUnique({ where: { id: postId } });
}

async function approvedKnowledge(db, pageId, references) {
  if (!references.length) return [];
  const rows = await db.$queryRaw`
    SELECT version.id, version.version, doc.title
    FROM "KnowledgeDocument" AS doc
    JOIN "KnowledgeVersion" AS version
      ON version.id = doc."activeVersionId" AND version."documentId" = doc.id
    WHERE doc."pageId" = ${pageId}
      AND doc."archivedAt" IS NULL AND doc."deletedAt" IS NULL
      AND version.status = 'APPROVED'
      AND version.id IN (${Prisma.join(references.map(({ id }) => id))})
    ORDER BY doc.id FOR SHARE OF doc
  `;
  if (references.some(({ id, version }) => !rows.some((row) => row.id === id && row.version === version)))
    throw staleSource();
  return rows;
}

export async function listVideoScriptPosts(db) {
  return db.post.findMany({
    where: { status: { in: articleStatuses }, content: { not: null } },
    select: { id: true, topic: true, headline: true },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 100,
  });
}

export async function prepareVideoScript(db, input, pageId) {
  const postId = input?.postId;
  if (!identifier(postId)) throw new HttpError(400, "Chọn bài viết đã duyệt.");
  const article = await lockedArticle(db, postId);
  if (!article) throw new HttpError(404, "Không tìm thấy bài viết.");
  if (!articleReady(article)) throw new HttpError(409, "Chỉ tạo kịch bản từ bài viết đã duyệt có nội dung.");
  const references = articleReferences(article);
  const context = { postId, articleHash: hashArticle(article), duration: input.duration, aspectRatio: input.aspectRatio, references };
  checkVideoScriptContext(context);
  await approvedKnowledge(db, pageId, references);
  return { context, contentVersion: article.updatedAt.getTime() };
}

async function currentSources(db, envelope) {
  const { context, pageId } = envelope;
  if (pageId !== knowledgeScope()) throw staleSource();
  const article = await lockedArticle(db, context.postId);
  if (!articleReady(article) || context.articleHash !== hashArticle(article)) throw staleSource();
  return { article, knowledge: await approvedKnowledge(db, pageId, context.references) };
}

export async function getVideoScriptContext(db, { jobId, attemptId }) {
  if (!identifier(jobId) || !identifier(attemptId)) throw new HttpError(400, "ID tác vụ không hợp lệ.");
  return db.$transaction(async (tx) => {
    const job = await tx.workflowJob.findFirst({
      where: { id: jobId, kind: VIDEO_SCRIPT_KIND, currentAttemptId: attemptId, status: "RUNNING",
        attempts: { some: { id: attemptId, leaseUntil: { gt: new Date() } } } },
    });
    if (!job) throw new HttpError(404, "Không tìm thấy tác vụ kịch bản đang chạy.");
    const { article, knowledge } = await currentSources(tx, job.contractSnapshot);
    const refs = await Promise.all(knowledge.map(async (source) => ({
      ...source,
      excerpts: (await tx.knowledgeChunk.findMany({
        where: { versionId: source.id }, orderBy: { ordinal: "asc" }, take: 3,
        select: { text: true },
      })).map(({ text }) => text.slice(0, 650)),
    })));
    return {
      article: { id: article.id, title: article.headline || article.topic, content: article.content.slice(0, 10000) },
      sources: refs,
      duration: job.contractSnapshot.context.duration,
      aspectRatio: job.contractSnapshot.context.aspectRatio,
    };
  });
}

export async function persistVideoScript(db, job, payload) {
  const context = job.contractSnapshot.context;
  const submitted = payload.result.draft;
  const cited = new Set(submitted.scenes.flatMap((scene) => scene.sourceIds));
  const expected = context.references.filter((ref) => cited.has(ref.id));
  if (expected.length !== payload.sources.length ||
      !expected.every((ref) => payload.sources.some((source) => source.id === ref.id && source.version === ref.version)))
    throw new HttpError(400, "Nguồn callback không khớp với nội dung kịch bản.");
  await currentSources(db, job.contractSnapshot);
  await db.videoScript.create({ data: { jobId: job.id, draft: submitted, review: payload.result.review } });
}

function view(job) {
  const { id, entityId, status, error, createdAt, contractSnapshot, videoScript } = job;
  const { aspectRatio, duration, references } = contractSnapshot.context;
  return {
    jobId: id, postId: entityId, status, error, createdAt, aspectRatio, duration, references,
    script: videoScript ? {
      version: videoScript.version, draft: videoScript.draft, review: videoScript.review,
      acceptedAt: videoScript.acceptedAt, acceptedBy: videoScript.acceptedBy,
    } : null,
  };
}

const scoped = (pageId) => ({
  kind: VIDEO_SCRIPT_KIND,
  contractSnapshot: { path: ["pageId"], equals: pageId },
});

async function markExpired(db, where) {
  const now = new Date();
  await db.workflowJob.updateMany({
    where: { ...where, OR: [
      { status: "QUEUED", createdAt: { lte: new Date(now.getTime() - 300000) } },
      { status: "RUNNING", attempts: { none: { leaseUntil: { gt: now } } } },
    ] },
    data: { status: "FAILED", error: "VIDEO_SCRIPT_TIMEOUT" },
  });
}

export async function listVideoScripts(db, pageId) {
  const where = scoped(pageId);
  await markExpired(db, where);
  const jobs = await db.workflowJob.findMany({
    where, include: { videoScript: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
  });
  return jobs.map(view);
}

export async function getVideoScript(db, pageId, jobId) {
  const where = { id: jobId, ...scoped(pageId) };
  await markExpired(db, where);
  const job = await db.workflowJob.findFirst({ where, include: { videoScript: true } });
  if (!job) throw new HttpError(404, "Không tìm thấy kịch bản video.");
  return view(job);
}

export async function acceptedVideoInput(db, pageId, scriptJobId, version) {
  if (!identifier(scriptJobId) || !Number.isSafeInteger(version) || version < 1)
    throw new HttpError(400, "Mã hoặc phiên bản kịch bản video không hợp lệ.");
  return db.$transaction(async (tx) => {
    const job = await tx.workflowJob.findFirst({
      where: { id: scriptJobId, status: "SUCCEEDED", ...scoped(pageId) },
      include: { videoScript: true },
    });
    const script = job?.videoScript;
    if (!script?.acceptedAt || script.version !== version)
      throw new HttpError(409, "Hãy chọn đúng phiên bản kịch bản đã chấp nhận.");
    await currentSources(tx, job.contractSnapshot);
    const { duration, aspectRatio } = job.contractSnapshot.context;
    return { prompt: script.draft.prompt, duration, aspectRatio, scriptVersion: version };
  });
}

export async function updateVideoScript(db, pageId, jobId, action, input, actor) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "jobId" FROM "VideoScript" WHERE "jobId" = ${jobId} FOR UPDATE`;
    const job = await tx.workflowJob.findFirst({ where: { id: jobId, ...scoped(pageId) }, include: { videoScript: true } });
    if (!job?.videoScript) throw new HttpError(404, "Không tìm thấy bản nháp kịch bản video.");
    const script = job.videoScript;
    if (script.version !== input?.expectedVersion)
      throw new HttpError(409, "Kịch bản vừa thay đổi. Hãy tải lại trước khi lưu.");
    if (script.acceptedAt) throw new HttpError(409, "Kịch bản này đã được chấp nhận.");
    await currentSources(tx, job.contractSnapshot);
    if (action === "edit") {
      const { context } = job.contractSnapshot;
      if (!validVideoScript(input.draft, context.duration, sourceIds(context)))
        throw new HttpError(400, "Kịch bản, trích dẫn hoặc tổng thời lượng phân cảnh không hợp lệ.");
    }
    const next = await tx.videoScript.update({
      where: { jobId }, data: {
        version: { increment: 1 },
        ...(action === "edit"
          ? { draft: input.draft, review: Prisma.DbNull }
          : { acceptedAt: new Date(), acceptedBy: actor }),
      },
    });
    await audit(tx, actor, action === "edit" ? "VIDEO_SCRIPT_EDIT" : "VIDEO_SCRIPT_ACCEPT", jobId, String(next.version));
    return view({ ...job, videoScript: next });
  });
}
