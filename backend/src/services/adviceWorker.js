import { adviceRuntimeEnabled } from "./automationMode.js";
import { knowledgePage } from "./knowledge.js";
import { classifyAdvice } from "./adviceClassification.js";
import { gateAdvice, routeAdvice, sendAdvice } from "./replyAdvice.js";

// n8n still owns recovery, older requests, manual review and SLA escalation.
// Only accelerate the same verified transitions for recent, current AUTO jobs.
const freshMs = 5 * 60_000;
const services = { classifyAdvice, routeAdvice, gateAdvice, sendAdvice };
const wakeups = new WeakMap();

// Notify only the worker using the same database client. The regular timer
// remains responsible for polling and asynchronous n8n callbacks.
export function wakeAdviceWorker(db) {
  wakeups.get(db)?.();
}

async function nextStep(db, pageId, now) {
  const channels = await db.automationChannel.findMany({
    where: { pageId, mode: "AUTO", channel: { in: ["COMMENT", "MESSENGER"] } },
    select: { channel: true, version: true, updatedAt: true },
  });
  if (!channels.length) return;
  const scope = {
    pageId, mode: "AUTO",
    OR: channels.map(({ channel, version, updatedAt }) => ({
      channel, configVersion: version,
      incomingAt: { gte: new Date(Math.max(+updatedAt, now - freshMs)), lte: new Date(now) },
    })),
  };
  const pending = await db.replyDecision.findFirst({
    where: {
      pageId, mode: "AUTO", decision: "READY_TO_SEND", sendStatus: "PENDING",
      status: "APPROVED", advice: { is: { ...scope, stage: "COMPLETE" } },
    },
    orderBy: { createdAt: "asc" }, select: { id: true },
  });
  if (pending) return { action: "sendAdvice", id: pending.id };

  const fields = { id: true, stage: true, channel: true, commentId: true, answerJobId: true, route: true, updatedAt: true };
  const rows = await db.adviceInbound.findMany({
    where: { ...scope, stage: { in: ["REVIEW", "ROUTE", "CLASSIFY", "COMMENT_TRIAGE"] } },
    select: fields,
    orderBy: { updatedAt: "asc" }, take: 20,
  });
  if (!rows.length) return;
  // A burst of comments awaiting moderation shouldn't hide a Messenger
  // request or a completed answer behind the first page of the queue.
  if (rows.length === 20 && rows.every(row => row.stage === "COMMENT_TRIAGE")) {
    const other = await db.adviceInbound.findFirst({
      where: { ...scope, stage: { in: ["REVIEW", "ROUTE", "CLASSIFY"] } },
      orderBy: { updatedAt: "asc" }, select: fields,
    });
    if (other) rows.push(other);
  }
  const reviews = rows.filter(row => row.stage === "REVIEW");
  const ids = reviews.map(row => row.answerJobId).filter(Boolean);
  const running = ids.length ? await db.workflowJob.findMany({
    where: { id: { in: ids }, status: { in: ["QUEUED", "RUNNING"] } },
    select: { id: true, createdAt: true },
  }) : [];
  const ready = reviews.find(row => !running.some(job => job.id === row.answerJobId));
  if (ready) return { action: "gateAdvice", id: ready.id };

  // Allow the current answer callback to finish before starting another
  // inference on the serial local model. n8n reconciles abandoned claims.
  if (running.some(job => now - job.createdAt < 30_000) ||
      rows.some(row => row.route?.classificationPending && now - row.updatedAt < 60_000)) return;
  const routed = rows.find(row => row.stage === "ROUTE");
  if (routed) return { action: "routeAdvice", id: routed.id };
  const commentIds = rows.filter(row => row.stage === "COMMENT_TRIAGE").map(row => row.commentId).filter(Boolean);
  const analyzed = commentIds.length ? await db.comment.findMany({
    where: { id: { in: commentIds }, pageId, analysisStatus: "DONE" }, select: { id: true },
  }) : [];
  for (const row of rows) {
    if (row.route?.classificationPending) continue;
    if (row.stage === "COMMENT_TRIAGE" && row.channel === "COMMENT" && row.commentId) {
      if (!analyzed.some(comment => comment.id === row.commentId)) continue;
    } else if (row.stage !== "CLASSIFY" || row.channel !== "MESSENGER") continue;
    return { action: "classifyAdvice", id: row.id, channel: row.channel };
  }
}

// A scan is only a hint. The normal service still claims the row, checks
// versions and revalidates the source before sending, even if n8n raced us.
export function startAdviceWorker(db, { handlers = services, schedule = setInterval, resolvePage = knowledgePage } = {}) {
  let stopped = false;
  let rescan = false;
  let active;
  async function run() {
    if (process.env.BACKGROUND_JOBS_ENABLED === "false" || !adviceRuntimeEnabled()) return;
    let pageId;
    try { pageId = resolvePage(); } catch { return; }
    // Follow ready transitions without a one-second wait between each. Always
    // read the new state before proceeding, and never spin on an unclaimed row.
    const visited = new Set();
    while (!stopped && visited.size < 4) {
      const step = await nextStep(db, pageId, Date.now());
      if (!step || stopped || !adviceRuntimeEnabled() || process.env.BACKGROUND_JOBS_ENABLED === "false") return;
      const key = step.action + ":" + step.id;
      if (visited.has(key)) return;
      visited.add(key);
      if (step.action === "classifyAdvice") await handlers.classifyAdvice(db, step.id, step.channel);
      else await handlers[step.action](db, step.id);
    }
  }
  const tick = () => {
    if (!active && !stopped) {
      active = run().catch(err => console.error("Advice worker:", err.code || err.name))
        .finally(() => {
          active = undefined;
          if (rescan && !stopped) {
            rescan = false;
            void tick();
          }
        });
    }
    return active;
  };
  const wake = () => {
    if (active) rescan = true;
    else void tick();
  };
  wakeups.set(db, wake);
  const timer = schedule(tick, 1000);
  timer.unref();
  void tick();
  return () => {
    stopped = true;
    if (wakeups.get(db) === wake) wakeups.delete(db);
    clearInterval(timer);
    return active;
  };
}
