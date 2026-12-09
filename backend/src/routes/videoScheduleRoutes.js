import { Router } from "express";
import prisma from "../prisma.js";
import { HttpError } from "../lib/errors.js";
import { roles } from "../middleware/auth.js";
import { facebookConfig, FacebookError } from "../services/facebook.js";
import {
  publishScheduledVideo,
  uploadScheduledVideo,
  verifyScheduledVideo,
  videoPublishCandidates,
} from "../services/videoPublishing.js";
import {
  createVideoSchedule,
  cancelVideoSchedule,
  getSchedule,
  listVideoSchedules,
} from "../services/videoSchedules.js";

const router = Router();
export const videoPublishInternal = Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function scheduleId(id) {
  if (typeof id !== "string" || !UUID.test(id))
    throw new HttpError(400, "ID lịch không hợp lệ.");
  return id;
}

router.get("/video/schedules", async (req, res) => {
  res.json({
    success: true,
    data: await listVideoSchedules(prisma, {
      status: req.query.status ? String(req.query.status) : undefined,
    }),
  });
});

router.post("/video/schedules", roles("ADMIN", "EDITOR"), async (req, res) => {
  if (req.body?.confirmFacebook !== true)
    throw new HttpError(400, "Cần xác nhận đăng Reel công khai lên Facebook Page.");
  let pageId;
  try { pageId = facebookConfig().pageId; }
  catch (error) {
    if (!(error instanceof FacebookError)) throw error;
    throw new HttpError(400, error.message);
  }
  res.status(201).json({
    success: true,
    data: await createVideoSchedule(prisma, {
      videoJobId: req.body.videoJobId,
      scheduledAt: req.body.scheduledAt,
      target: req.body.target,
      pageId,
      caption: req.body.caption,
      expectedSha256: req.body.expectedSha256,
      createdBy: req.user.id,
    }),
  });
});

router.get("/video/schedules/:id", async (req, res) => {
  res.json({ success: true, data: await getSchedule(prisma, scheduleId(req.params.id)) });
});

router.post("/video/schedules/:id/cancel", roles("ADMIN", "EDITOR"), async (req, res) => {
  res.json({ success: true, data: await cancelVideoSchedule(prisma, scheduleId(req.params.id), { by: req.user.id }) });
});

router.post("/video/schedules/:id/reconcile", roles("ADMIN"), async (req, res) => {
  const id = scheduleId(req.params.id);
  const schedule = await getSchedule(prisma, id);
  if (!["UNCERTAIN", "PUBLISHING"].includes(schedule.status))
    throw new HttpError(409, "Chỉ đối soát lịch đang chờ xác minh.");
  await verifyScheduledVideo(prisma, id, { reviewedBy: req.user.id });
  res.json({ success: true, data: await getSchedule(prisma, id) });
});

videoPublishInternal.get("/candidates", async (_req, res) => {
  res.json({ candidates: await videoPublishCandidates(prisma) });
});
videoPublishInternal.post("/upload", async (req, res) => {
  res.json(await uploadScheduledVideo(prisma, scheduleId(req.body?.id)));
});
videoPublishInternal.post("/publish", async (req, res) => {
  res.json(await publishScheduledVideo(prisma, scheduleId(req.body?.id)));
});
videoPublishInternal.post("/verify", async (req, res) => {
  res.json(await verifyScheduledVideo(prisma, scheduleId(req.body?.id)));
});

export default router;
