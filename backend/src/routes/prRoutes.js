import { Router } from "express";
import prisma from "../prisma.js";
import { HttpError } from "../lib/errors.js";
import { roles } from "../middleware/auth.js";
import { knowledgeScope } from "../services/knowledge.js";
import { FacebookError } from "../services/facebook.js";
import { confirmPrDelivery, listPrDeliveryCandidates, reconcilePrDelivery, sendPrDelivery } from "../services/prDelivery.js";
import {
  getPrConfig,
  updatePrConfig,
  createPrContent,
  editPrContent,
  approvePrContent,
  createPrOutbox,
} from "../services/pr.js";

// HUY-API02: cấu hình PR, nội dung PR có duyệt, outbox khóa theo publication.
const router = Router();
export const prInternal = Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (req) => {
  if (!UUID.test(req.params.id || ""))
    throw new HttpError(400, "ID không hợp lệ.");
  return req.params.id;
};

router.get("/pr/config", async (req, res) => {
  res.json({ success: true, data: await getPrConfig(prisma, knowledgeScope()) });
});

router.put("/pr/config", roles("ADMIN"), async (req, res) => {
  res.json({
    success: true,
    data: await updatePrConfig(prisma, {
      mode: req.body.mode,
      version: Number(req.body.version),
      pageId: knowledgeScope(),
    }),
  });
});

router.get("/pr/content", async (req, res) => {
  const pageId = knowledgeScope();
  const where = { pageId: { in: [pageId, "default"] } };
  if (req.query.status) where.status = String(req.query.status);
  res.json({
    success: true,
    data: await prisma.prContent.findMany({ where, orderBy: { createdAt: "desc" } }),
  });
});

router.post("/pr/content", roles("ADMIN", "EDITOR"), async (req, res) => {
  res.status(201).json({
    success: true,
    data: await createPrContent(prisma, { text: req.body.text, createdBy: req.user.id, pageId: knowledgeScope() }),
  });
});

router.post("/pr/content/:id/approve", roles("ADMIN", "REVIEWER"), async (req, res) => {
  res.json({
    success: true,
    data: await approvePrContent(prisma, idOf(req), { expectedVersion: req.body?.expectedVersion, reviewedBy: req.user.id, pageId: knowledgeScope() }),
  });
});

router.patch("/pr/content/:id", roles("ADMIN", "EDITOR"), async (req, res) => {
  res.json({
    success: true,
    data: await editPrContent(prisma, idOf(req), {
      expectedVersion: req.body?.expectedVersion,
      text: req.body?.text,
      editedBy: req.user.id,
      pageId: knowledgeScope(),
    }),
  });
});

router.get("/pr/outbox", async (req, res) => {
  res.json({
    success: true,
    data: await prisma.prOutbox.findMany({
      where: { pageId: { in: [knowledgeScope(), "default"] } }, orderBy: { createdAt: "desc" },
    }),
  });
});

router.post("/pr/outbox", roles("ADMIN", "EDITOR"), async (req, res) => {
  res.status(201).json({
    success: true,
    data: await createPrOutbox(prisma, {
      publicationKey: req.body.publicationKey,
      postId: req.body.postId,
      scheduleId: req.body.scheduleId,
      contentId: req.body.contentId,
      pageId: knowledgeScope(),
    }),
  });
});

router.post("/pr/outbox/:id/confirm", roles("ADMIN", "REVIEWER"), async (req, res) => {
  if (req.body?.confirmFacebook !== true) throw new HttpError(400, "Cần xác nhận gửi công khai comment PR.");
  await confirmPrDelivery(prisma, idOf(req), knowledgeScope(), { expectedVersion: req.body.expectedVersion, actor: req.user.id });
  res.json({ success: true });
});

router.post("/pr/outbox/:id/reconcile", roles("ADMIN"), async (req, res) => {
  try {
    await reconcilePrDelivery(prisma, idOf(req), knowledgeScope(), req.body?.externalId, req.user.id);
    res.json({ success: true });
  } catch (error) {
    if (error instanceof FacebookError) throw new HttpError(409, error.message);
    throw error;
  }
});

prInternal.get("/candidates", async (req, res) => {
  res.json({ candidates: await listPrDeliveryCandidates(prisma, knowledgeScope()) });
});
prInternal.post("/send", async (req, res) => {
  if (typeof req.body?.id !== "string" || !UUID.test(req.body.id)) throw new HttpError(400, "ID hàng gửi PR không hợp lệ.");
  res.json(await sendPrDelivery(prisma, req.body.id, knowledgeScope()));
});

export default router;
