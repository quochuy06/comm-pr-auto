import { Router } from "express";
import prisma from "../prisma.js";
import { roles } from "../middleware/auth.js";
import { HttpError, choice } from "../lib/errors.js";
import { knowledgeScope } from "../services/knowledge.js";
import { createArtifact } from "../services/expansion.js";
import { createJob, dispatch } from "../services/workflows.js";
import { captureKnowledgeGaps, saveKnowledgeGapReport, knowledgeGapKind } from "../services/knowledgeGapReports.js";
import { captureVideoReport, saveVideoReport, videoReportKind } from "../services/videoReports.js";
import { specialtyReportCsv } from "../services/reportCsv.js";
import { metricSyncCandidates, syncFacebookMetrics } from "../services/facebookMetricSync.js";
import { reconciliationCandidates, inspectUncertainSend, confirmUncertainSend } from "../services/sendingReconciliation.js";

export const g3Internal = Router();
const router = Router();
const reportKinds = [knowledgeGapKind, "reply-effectiveness", videoReportKind];
const scope = pageId => ({ kind: { in: reportKinds }, input: { path: ["pageId"], equals: pageId } });
const id = req => {
  if (!/^[a-f0-9-]{36}$/i.test(req.body?.id || "")) throw new HttpError(400, "ID không hợp lệ.");
  return req.body.id;
};
g3Internal.get("/metric-sync/candidates", async (req, res) => {
  res.json({ candidates: await metricSyncCandidates(prisma, knowledgeScope()) });
});
g3Internal.post("/metric-sync/collect", async (req, res) => {
  res.json(await syncFacebookMetrics(prisma, id(req), knowledgeScope()));
});
g3Internal.get("/reconciliation/candidates", async (req, res) => {
  res.json({ candidates: await reconciliationCandidates(prisma, knowledgeScope()) });
});
g3Internal.post("/reconciliation/evidence", async (req, res) => {
  id(req);
  res.json(await inspectUncertainSend(prisma, knowledgeScope(), req.body));
});
g3Internal.post("/reconciliation/confirm", async (req, res) => {
  id(req);
  res.json(await confirmUncertainSend(prisma, knowledgeScope(), req.body));
});
g3Internal.post("/knowledge-gap-reports/callback", async (req, res) => {
  res.json({ success: true, ignored: !await saveKnowledgeGapReport(prisma, req.body) });
});
router.post("/knowledge-gap-reports", roles("ADMIN", "EDITOR"), async (req, res) => {
  const input = await captureKnowledgeGaps(prisma, knowledgeScope(req.query), req.body);
  const { artifact, job } = await prisma.$transaction(tx => createArtifact(tx, knowledgeGapKind, input));
  dispatch(job);
  res.status(201).json({ success: true, data: { id: artifact.id, status: artifact.status } });
});
g3Internal.post("/video-effectiveness-reports/callback", async (req, res) => {
  res.json({ success: true, ignored: !await saveVideoReport(prisma, knowledgeScope(), req.body ?? {}) });
});
router.post("/video-effectiveness-reports", roles("ADMIN", "EDITOR"), async (req, res) => {
  const input = await captureVideoReport(prisma, knowledgeScope(req.query), req.body);
  const { artifact, job } = await prisma.$transaction(tx => createArtifact(tx, videoReportKind, input));
  dispatch(job);
  res.status(201).json({ success: true, data: { id: artifact.id, status: artifact.status } });
});
router.get("/specialty-reports", async (req, res) => {
  const kind = choice(req.query.kind ?? "reply-effectiveness", reportKinds, "Loại báo cáo");
  const reports = await prisma.workflowArtifact.findMany({ where: { ...scope(knowledgeScope(req.query)), kind },
    orderBy: { createdAt: "desc" }, take: 30 });
  const jobs = await prisma.workflowJob.findMany({ where: { id: { in: reports.map(row => row.latestJobId).filter(Boolean) } }, select: { id: true, error: true } });
  res.json({ success: true, data: reports.map(row => ({ ...row,
    ...(row.kind === videoReportKind && { input: { period: row.input.period, capturedAt: row.input.capturedAt } }),
    job: jobs.find(job => job.id === row.latestJobId) })) });
});
router.get("/specialty-reports/:id/csv", async (req, res) => {
  const report = await prisma.workflowArtifact.findFirstOrThrow({ where: { id: req.params.id, ...scope(knowledgeScope(req.query)), status: "COMPLETED" } });
  res.type("text/csv").set("Content-Disposition", `attachment; filename="report-${report.id}.csv"`).send(specialtyReportCsv(report));
});
router.post("/specialty-reports/:id/retry", roles("ADMIN", "EDITOR"), async (req, res) => {
  const job = await prisma.$transaction(async tx => {
    const report = await tx.workflowArtifact.findFirst({ where: { id: req.params.id, ...scope(knowledgeScope(req.query)), status: "FAILED" } });
    if (!report) throw new HttpError(409, "Chỉ thử lại báo cáo thất bại của Page hiện tại.");
    const changed = await tx.workflowArtifact.updateMany({ where: { id: report.id, status: "FAILED" }, data: { status: "PROCESSING" } });
    if (!changed.count) throw new HttpError(409, "Báo cáo vừa được xử lý.");
    return createJob(tx, report.kind, report.id);
  });
  dispatch(job);
  res.json({ success: true, data: { id: job.entityId } });
});
router.get("/reconciliation", roles("ADMIN"), async (req, res) => {
  res.json({ success: true, data: await reconciliationCandidates(prisma, knowledgeScope()) });
});
router.post("/reconciliation/check", roles("ADMIN"), async (req, res) => {
  id(req);
  const evidence = await inspectUncertainSend(prisma, knowledgeScope(), req.body);
  const result = evidence.status === "MATCHED" ? await confirmUncertainSend(prisma, knowledgeScope(), evidence) : evidence;
  res.json({ success: true, data: result });
});
export default router;
