import { repurposeInput, assertCurrentRepurpose } from "../services/repurpose.js";
import { Router } from "express";
import prisma from "../prisma.js";
import { roles } from "../middleware/auth.js";
import { HttpError, audit } from "../lib/errors.js";
import { createArtifact } from "../services/expansion.js";
import { reportInput, sourceRevision, reportCsv } from "../services/insights.js";
import { recoverCampaignReport } from "../services/reportSnapshot.js";
import { createJob, dispatch } from "../services/workflows.js";
import { knowledgeScope } from "../services/knowledge.js";
import { captureReplyEffectiveness, replyEffectivenessKind, saveReplyEffectiveness } from "../services/replyEffectiveness.js";
import { captureWorkDigest, latestWorkDigest, saveWorkDigest } from "../services/workDigest.js";
const router=Router();
export const insightInternal = Router();
router.get("/dashboard/work-digest", async (req, res) => {
  const digest = await latestWorkDigest(prisma, knowledgeScope(req.query));
  res.json({ success: true, data: digest });
});
insightInternal.post("/work-digest/capture", async (req, res) => {
  const capture = await captureWorkDigest(prisma, knowledgeScope());
  res.json({ success: true, data: capture });
});
insightInternal.post("/work-digest/callback", async (req, res) => {
  const result = await saveWorkDigest(prisma, knowledgeScope(), req.body);
  res.json({ success: true, data: result });
});
const replyReportPath = "/reply-effectiveness-reports";
const canRunReport = roles("ADMIN", "EDITOR");
const replyReportScope = pageId => ({ kind: replyEffectivenessKind, input: { path: ["pageId"], equals: pageId } });

router.post(replyReportPath, canRunReport, async (req, res) => {
  const input = await captureReplyEffectiveness(prisma, knowledgeScope(req.query), req.body);
  const { artifact, job } = await prisma.$transaction(db => createArtifact(db, replyEffectivenessKind, input));
  dispatch(job);
  res.status(201).json({ success: true, data: { id: artifact.id, status: artifact.status, jobId: job.id } });
});
router.get(replyReportPath, async (req, res) => {
  const reports = await prisma.workflowArtifact.findMany({
    where: replyReportScope(knowledgeScope(req.query)), take: 50, orderBy: { createdAt: "desc" },
    select: { id: true, status: true, input: true, createdAt: true },
  });
  const data = reports.map(({ input, ...report }) => ({ ...report, period: input.period, channel: input.channel }));
  res.json({ success: true, data });
});
router.get(`${replyReportPath}/:id`, async (req, res) => {
  const report = await prisma.workflowArtifact.findFirstOrThrow({
    where: { id: req.params.id, ...replyReportScope(knowledgeScope(req.query)) },
  });
  const job = await prisma.workflowJob.findUnique({
    where: { id: report.latestJobId }, select: { id: true, status: true, error: true },
  });
  res.json({ success: true, data: {
    id: report.id, status: report.status, period: report.input.period, channel: report.input.channel,
    createdAt: report.createdAt, result: report.result, job,
  } });
});
router.post(`${replyReportPath}/:id/retry`, canRunReport, async (req, res) => {
  const scope = replyReportScope(knowledgeScope(req.query));
  const job = await prisma.$transaction(async db => {
    const changed = await db.workflowArtifact.updateMany({
      where: { id: req.params.id, ...scope, status: "FAILED" }, data: { status: "PROCESSING" },
    });
    if (!changed.count) throw new HttpError(409, "Chỉ thử lại báo cáo đã thất bại của Page hiện tại.");
    return createJob(db, replyEffectivenessKind, req.params.id);
  });
  dispatch(job);
  res.json({ success: true, data: { id: job.entityId, jobId: job.id } });
});
insightInternal.post(`${replyReportPath}/callback`, async (req, res) => {
  const applied = await saveReplyEffectiveness(prisma, req.body);
  res.json({ success: true, ignored: !applied });
});
router.post('/posts/:id/repurpose', roles('ADMIN','EDITOR'), async(req,res)=>{
  const { artifact, job } = await prisma.$transaction(async db => {
    const input = await repurposeInput(db, req.params.id);
    return createArtifact(db, 'repurpose', input, { campaignId: input.campaignId, sourcePostId: req.params.id });
  });
  dispatch(job);res.status(201).json({success:true,data:artifact});
});
router.post('/campaigns/:id/report',roles('ADMIN','EDITOR'),async(req,res)=>{
  const input=await reportInput(req.params.id,req.body.from,req.body.to);
  const {artifact,job}=await prisma.$transaction(db=>createArtifact(db,'report',input,{campaignId:req.params.id}));
  dispatch(job);res.status(201).json({success:true,data:artifact});
});
router.post("/artifacts/:id/recover-report", roles("ADMIN", "EDITOR"), async (req, res) => {
  const data = await prisma.$transaction(db => recoverCampaignReport(db, req.params.id, req.user.email, knowledgeScope()));
  res.json({ success: true, data });
});
router.get('/artifacts/:id/csv',async(req,res)=>{
  const a=await prisma.workflowArtifact.findUniqueOrThrow({where:{id:req.params.id}});
  if(a.kind!=='report')throw new HttpError(400,'Chỉ xuất CSV cho báo cáo.');
  res.set('Content-Type','text/csv; charset=utf-8').set('Content-Disposition',`attachment; filename="campaign-report-${a.id}.csv"`).send(reportCsv(a));
});
router.post('/artifacts/:id/variants/:index',roles('ADMIN','EDITOR'),async(req,res)=>{
  const index=Number(req.params.index);if(!Number.isInteger(index)||index<0||index>2)throw new HttpError(400,'Phiên bản không hợp lệ.');
  const p=await prisma.$transaction(async db=>{
    await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${req.params.id}))::text`;
    const a=await db.workflowArtifact.findUniqueOrThrow({where:{id:req.params.id}});
    if(a.kind!=='repurpose'||a.status!=='APPROVED')throw new HttpError(409,'Bản chuyển thể cần được duyệt trước.');
    if(a.createdPosts?.[index])return db.post.findUniqueOrThrow({where:{id:a.createdPosts[index]}});
    await assertCurrentRepurpose(db, a);
    const source=a.sourcePostId&&await db.post.findUnique({where:{id:a.sourcePostId}});
    if(!source||!['APPROVED','PUBLISHED'].includes(source.status)||sourceRevision(source)!==a.input.sourceRevision)throw new HttpError(409,'Bài gốc đã thay đổi; hãy chuyển thể lại.');
    const v=a.result?.variants?.[index];if(!v)throw new HttpError(404,'Không có phiên bản.');
    const post=await db.post.create({data:{campaignId:a.campaignId,topic:source.topic,headline:v.headline,content:v.content,platform:v.platform,bannerUrl:source.bannerUrl,imagePrompt:source.imagePrompt,imageStatus:source.imageStatus,status:'PENDING_APPROVAL',risk:'UNKNOWN',
      ...(a.input.groundedSources?.length && { contentReview: {
        groundedSources: a.input.groundedSources, knowledgeStatus: "SUFFICIENT",
        safe: false, grounded: false, risk: "HIGH",
        reason: "Bản chuyển thể có nguồn tham chiếu nhưng cần người duyệt kiểm tra nội dung.",
      } }),
      reviewReason:'Bản chuyển thể cần kiểm tra văn bản và ảnh trước khi đăng.'}});
    await db.workflowArtifact.update({where:{id:a.id},data:{createdPosts:{...(a.createdPosts||{}),[index]:post.id}}});
    await audit(db,req.user.email,'VARIANT_CREATED',post.id,a.id);return post;
  });res.json({success:true,data:p});
});
export default router;
