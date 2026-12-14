import { Router } from "express";
import prisma from "../prisma.js";
import { HttpError } from "../lib/errors.js";
import { roles } from "../middleware/auth.js";
import { videoGenerationOptions } from "../services/video/provider.js";
import { knowledgeScope } from "../services/knowledge.js";
import videoScriptRoutes from "./videoScriptRoutes.js";
import {
  createVideoJob, syncVideoJob, getVideoState, listVideoJobs,
  videoGenerationCandidates, submitQueuedVideo, pollQueuedVideo,
} from "../services/videoJobs.js";
import { approveVideo } from "../services/videoApprovals.js";

// Demo API for AI video generation (HOANG-API04). Generating is a provider
// read/poll afterwards — GET syncs only while the job is PENDING and never
// submits a new generation. Publishing is out of scope here (HUY-WF03).
const router = Router();
router.use("/scripts", videoScriptRoutes);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (req) => {
  if (!UUID.test(req.params.id || ""))
    throw new HttpError(400, "ID tác vụ video không hợp lệ.");
  return req.params.id;
};

router.get("/options", (_req, res) => res.json({ success: true, data: videoGenerationOptions() }));

router.get("/jobs", async (req, res) => {
  res.json({ success: true, data: await listVideoJobs(prisma, { limit: req.query.limit }) });
});

router.post("/jobs", roles("ADMIN", "EDITOR"), async (req, res) => {
  if (!videoGenerationOptions().enabled)
    throw new HttpError(503, "API Wan 3 tính phí đang tắt. Hãy kiểm tra lượt miễn phí trong fal Sandbox.");
  res.status(201).json({
    success: true,
    data: await createVideoJob(prisma, req.body ?? {}, { requestedBy: req.user.id, pageId: knowledgeScope(), enqueue: true }),
  });
});

router.get("/jobs/:id", async (req, res) => {
  const id = idOf(req);
  let state = await getVideoState(prisma, id);
  if (state.status === "PENDING") state = await syncVideoJob(prisma, id);
  res.json({ success: true, data: state });
});

router.post("/jobs/:id/sync", async (req, res) => {
  res.json({ success: true, data: await syncVideoJob(prisma, idOf(req)) });
});

router.post("/jobs/:id/approve", roles("ADMIN", "REVIEWER"), async (req, res) => {
  const id = idOf(req);
  await approveVideo(prisma, id, {
    expectedSha256: req.body?.expectedSha256,
    reviewedBy: req.user.id,
  });
  res.json({ success: true, data: await getVideoState(prisma, id) });
});

export default router;

export const videoGenerationInternal = Router();
videoGenerationInternal.get("/candidates", async (_req, res) => {
  res.json({ candidates: await videoGenerationCandidates(prisma) });
});
for (const [path, step] of [["submit", submitQueuedVideo], ["poll", pollQueuedVideo]]) {
  videoGenerationInternal.post(`/${path}`, async (req, res) => {
    const id = req.body?.jobId;
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(400, "ID tác vụ video không hợp lệ.");
    const job = await step(prisma, id);
    res.json({ jobId: job.jobId, status: job.status, verified: Boolean(job.result?.verification) });
  });
}
