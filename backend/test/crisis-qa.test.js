import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import axios from "axios";
import { app } from "../src/app.js";
import db from "../src/prisma.js";
import { tokenHash } from "../src/lib/security.js";
import { classifyInbound } from "../src/services/classificationModel.js";
import { evaluateCrisis } from "../src/services/crisis.js";

const skip = process.env.RUN_DB_TESTS !== "true";

test("Crisis detection filters evidence, deduplicates concurrent reports and requires a reviewer in AUTO", { skip }, async ({ mock }) => {
  const pageId = `crisis-qa-${randomUUID()}`;
  const now = Date.now();
  const callbackSecret = randomUUID();
  const priorSecret = process.env.N8N_CALLBACK_SECRET;
  const postIds = [];
  const userIds = [];
  const communityJobs = [];
  const observed = new Map();
  const completed = new EventEmitter();
  let server;
  let base;
  let invalidEvidence = true;

  const request = async (path, method, body, headers) => {
    const response = await fetch(`${base}${path}`, {
      method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const createPost = async topic => {
    const post = await db.post.create({ data: { topic, status: "PUBLISHED" } });
    postIds.push(post.id);
    return post.id;
  };
  const comment = (postId, fields = {}) => db.comment.create({ data: {
    postId, pageId, author: "Khách QA", text: "Tôi chưa hài lòng.",
    sentiment: "NEGATIVE", risk: "MEDIUM", createdAt: new Date(now), ...fields,
  } });
  const classifiedComment = async (postId, labels) => {
    const item = await comment(postId, { sentiment: "NEUTRAL", risk: "UNKNOWN" });
    const job = await db.workflowJob.create({ data: { kind: "community", mode: "V2", entityId: item.id } });
    communityJobs.push(job);
    await db.comment.update({ where: { id: item.id }, data: { latestJobId: job.id } });
    const { assessment } = await classifyInbound({ channel: "COMMENT", text: item.text, requestId: job.id },
      async () => ({ result: labels, needsHuman: false }));
    const callback = await request("/api/webhooks/community", "POST", {
      jobId: job.id, entityId: item.id, ok: true, result: {
        ...assessment, reply: "Cần kiểm tra thêm.", reason: "QA",
        review: { safe: true, grounded: true, risk: "LOW", reason: "QA" },
      },
    }, { "x-comm-token": callbackSecret });
    assert.equal(callback.status, 200);
    const saved = await db.comment.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal(saved.analysisMeta.intent, labels.intent);
    assert.equal(saved.autoReplyEligible, false);
    assert.equal(saved.replyStatus, "PENDING");
    return saved;
  };
  const session = async role => {
    const user = await db.user.create({ data: {
      email: `${role}.${pageId}@test.invalid`, name: role, role, passwordHash: "unused-in-session-test",
    } });
    userIds.push(user.id);
    const token = randomUUID();
    await db.session.create({ data: { tokenHash: tokenHash(token), userId: user.id, expiresAt: new Date(now + 600000) } });
    return { Cookie: `comm_session=${token}` };
  };

  try {
    process.env.N8N_CALLBACK_SECRET = callbackSecret;
    await db.automationChannel.create({ data: { pageId, channel: "COMMENT", mode: "AUTO" } });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${server.address().port}`;

    mock.method(axios, "post", async (url, payload, options) => {
      const { jobId, entityId, context } = payload;
      try {
        assert.ok(url.endsWith("/webhook/handle-crisis"));
        assert.equal(options.headers["x-comm-token"], callbackSecret);
        const evidenceIds = invalidEvidence ? [randomUUID()] : context.evidence.map(item => item.id);
        const result = await request("/api/webhooks/crisis", "POST", {
          jobId, entityId, ok: true,
          result: {
            evidenceIds, verificationSteps: ["Đối chiếu phản ánh"], summary: "Cần xác minh",
            statement: "Chúng tôi đang tiếp nhận phản ánh.", actions: ["Liên hệ xác minh"],
            review: { safe: true, grounded: true, risk: "LOW", reason: "Kết quả AI giả lập" },
          },
        }, { "x-comm-token": callbackSecret });
        observed.set(jobId, result);
        return {};
      } catch (error) {
        observed.set(jobId, { error });
        throw error;
      } finally {
        completed.emit(jobId);
      }
    });
    const callbackStatus = async jobId => {
      if (!observed.has(jobId)) await once(completed, jobId, { signal: AbortSignal.timeout(5000) });
      const result = observed.get(jobId);
      if (result.error) throw result.error;
      return result.status;
    };

    const severePostId = await createPost("Rủi ro đơn lẻ");
    const severe = await comment(severePostId, {
      text: "Tôi phải nhập viện, cần xác minh nguyên nhân.", sentiment: "NEUTRAL", risk: "UNKNOWN",
    });
    await Promise.all([evaluateCrisis(severe.id), evaluateCrisis(severe.id)]);
    assert.equal(await db.alert.count({ where: { postId: severePostId } }), 1);
    const singleAlert = await db.alert.findFirstOrThrow({ where: { postId: severePostId } });
    assert.match(singleAlert.trigger, /nghiêm trọng/);
    assert.deepEqual(singleAlert.evidence.map(item => item.id), [severe.id]);
    assert.equal(await callbackStatus(singleAlert.latestJobId), 400);
    assert.equal((await db.workflowJob.findUniqueOrThrow({ where: { id: singleAlert.latestJobId } })).status, "FAILED");
    const open = await db.alert.findUniqueOrThrow({ where: { id: singleAlert.id } });
    assert.equal(open.status, "OPEN");
    assert.equal(open.statement, null);
    assert.equal(open.publishedAt, null);

    invalidEvidence = false;
    const safetyPost = await createPost("Tín hiệu an toàn do model phát hiện");
    const safety = await classifiedComment(safetyPost, {
      sentiment: "NEUTRAL", intent: "INFORMATION", risk: "LOW", sensitive: false, issueType: "SAFETY",
    });
    assert.equal(safety.risk, "HIGH");
    const immediate = await db.alert.findFirstOrThrow({ where: { postId: safetyPost } });
    assert.deepEqual(immediate.evidence.map(e => e.id), [safety.id]);
    assert.equal(await callbackStatus(immediate.latestJobId), 200);

    const postId = await createPost("Nhiều phản ánh");
    const { negativeThreshold, windowMinutes } = await db.settings.findUniqueOrThrow({ where: { id: "default" } });
    const deleted = await comment(postId, { remoteDeleted: true, risk: "HIGH" });
    const stale = await comment(postId, { createdAt: new Date(now - (windowMinutes + 1) * 60000) });
    await comment(postId, { pageId: "other-" + pageId });
    const samePage = await comment(postId, { source: "FACEBOOK" });
    await comment(postId, { createdAt: new Date(now + 600000) });
    const recent = await Promise.all(Array.from({ length: negativeThreshold - 1 }, () => comment(postId)));
    await Promise.all([evaluateCrisis(deleted.id), ...recent.slice(0, 2).map(item => evaluateCrisis(item.id))]);
    assert.equal(await db.alert.count({ where: { postId } }), 0);

    const thresholdComment = await classifiedComment(postId, {
      sentiment: "NEGATIVE", intent: "COMPLAINT", risk: "LOW", sensitive: false, issueType: "OTHER",
    });
    assert.equal(thresholdComment.risk, "MEDIUM");
    await Promise.all([evaluateCrisis(thresholdComment.id), evaluateCrisis(thresholdComment.id)]);
    const alerts = await db.alert.findMany({ where: { postId } });
    assert.equal(alerts.length, 1);
    const [alert] = alerts;
    assert.equal(alert.trigger, `Có ${negativeThreshold} bình luận tiêu cực trong cửa sổ theo dõi.`);
    const evidenceIds = alert.evidence.map(item => item.id);
    assert.equal(evidenceIds.length, Math.min(negativeThreshold, 20));
    assert.ok(evidenceIds.includes(thresholdComment.id));
    assert.ok(!evidenceIds.includes(deleted.id) && !evidenceIds.includes(stale.id));
    assert.equal(await callbackStatus(alert.latestJobId), 200);
    const draft = await db.alert.findUniqueOrThrow({ where: { id: alert.id } });
    assert.equal(draft.status, "PENDING_APPROVAL");
    assert.equal(draft.publishedAt, null);
    assert.deepEqual(draft.analysisMeta.evidenceIds, evidenceIds);
    assert.equal(await db.workflowJob.count({ where: { kind: "crisis", entityId: alert.id } }), 1);

    // An existing simulator alert cannot block a Facebook incident. A
    // neutral callback can discover a cluster without itself being evidence.
    const other = await comment(postId, { pageId: "separate-" + pageId, source: "FACEBOOK", risk: "HIGH" });
    await evaluateCrisis(other.id);
    const isolated = await db.alert.findFirstOrThrow({ where: { postId, id: { not: alert.id } } });
    assert.deepEqual(isolated.evidence.map(item => item.id), [other.id]);
    assert.equal(await callbackStatus(isolated.latestJobId), 200);
    const facebook = { source: "FACEBOOK" };
    const grouped = await Promise.all(Array.from({ length: negativeThreshold }, () => comment(postId, facebook)));
    const neutral = await comment(postId, { ...facebook, sentiment: "NEUTRAL", risk: "LOW" });
    await Promise.all([evaluateCrisis(neutral.id), evaluateCrisis(neutral.id)]);
    const [cluster] = await db.alert.findMany({ where: { postId, id: { notIn: [alert.id, isolated.id] } } });
    assert.equal(await db.alert.count({ where: { postId } }), 3);
    assert.ok(cluster.evidence.every(e => grouped.some(item => item.id === e.id) || e.id === samePage.id));
    assert.equal(await callbackStatus(cluster.latestJobId), 200);

    const approval = `/api/alerts/${alert.id}/approve`;
    const statement = "Thông cáo đã được người duyệt đối chiếu.";
    const editor = await session("EDITOR");
    const reviewer = await session("REVIEWER");
    assert.equal((await request(approval, "PATCH", { statement }, editor)).status, 403);
    assert.equal((await db.alert.findUniqueOrThrow({ where: { id: alert.id } })).status, "PENDING_APPROVAL");
    assert.equal((await request(approval, "PATCH", { statement }, reviewer)).status, 200);
    const approved = await db.alert.findUniqueOrThrow({ where: { id: alert.id } });
    assert.equal(approved.status, "APPROVED");
    assert.equal(approved.statement, statement);
    assert.ok(approved.publishedAt);
  } finally {
    if (priorSecret === undefined) delete process.env.N8N_CALLBACK_SECRET;
    else process.env.N8N_CALLBACK_SECRET = priorSecret;
    if (server) await new Promise(resolve => server.close(resolve));
    const alerts = await db.alert.findMany({ where: { postId: { in: postIds } }, select: { id: true } });
    const alertIds = alerts.map(alert => alert.id);
    await db.auditLog.deleteMany({ where: { entityId: { in: alertIds } } });
    await db.workflowJob.deleteMany({ where: { entityId: { in: alertIds } } });
    await db.workflowJob.deleteMany({ where: { id: { in: communityJobs.map(job => job.id) } } });
    await db.auditLog.deleteMany({ where: { entityId: { in: communityJobs.map(job => job.entityId) } } });
    await db.post.deleteMany({ where: { id: { in: postIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.automationChannel.deleteMany({ where: { pageId } });
    await db.$disconnect();
  }
});
