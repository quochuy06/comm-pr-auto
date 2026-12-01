import { randomUUID } from "node:crypto";
import { Router } from "express";
import prisma from "../prisma.js";
import { HttpError, audit } from "../lib/errors.js";
import { roles } from "../middleware/auth.js";
import { knowledgeScope } from "../services/knowledge.js";
import {
  VIDEO_SCRIPT_KIND, getVideoScriptContext, getVideoScript, listVideoScriptPosts,
  listVideoScripts, prepareVideoScript, updateVideoScript,
} from "../services/videoScripts.js";
import { createContractJob, dispatchContractJob } from "../services/workflowRuntime.js";

const router = Router();
router.get("/posts", roles("ADMIN", "EDITOR"), async (req, res) => {
  res.json({ success: true, data: await listVideoScriptPosts(prisma) });
});
router.get("/", async (req, res) => {
  res.json({ success: true, data: await listVideoScripts(prisma, knowledgeScope()) });
});
router.get("/:id", async (req, res) => {
  res.json({ success: true, data: await getVideoScript(prisma, knowledgeScope(), req.params.id) });
});
router.post("/", roles("ADMIN", "EDITOR"), async (req, res) => {
  if (!process.env.N8N_CALLBACK_SECRET) throw new HttpError(503, "Thiếu xác thực n8n.");
  const pageId = knowledgeScope();
  const job = await prisma.$transaction(async (tx) => {
    const { context, contentVersion } = await prepareVideoScript(tx, req.body, pageId);
    const created = await createContractJob(tx, {
      contractVersion: 1, kind: VIDEO_SCRIPT_KIND, pageId, entityId: context.postId,
      correlationId: randomUUID(), versions: { input: 1, config: 1, content: contentVersion }, context,
    });
    await audit(tx, req.user.email, "VIDEO_SCRIPT_REQUEST", created.id);
    return created;
  });
  let dispatchError;
  try {
    await dispatchContractJob(prisma, job.id, "draft-video-script");
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 503) throw e;
    dispatchError = e.message;
  }
  const state = await getVideoScript(prisma, pageId, job.id);
  res.status(201).json({ success: true, data: { ...state, ...(dispatchError ? { error: dispatchError } : {}) } });
});
router.patch("/:id", roles("ADMIN", "EDITOR"), async (req, res) => {
  const data = await updateVideoScript(prisma, knowledgeScope(), req.params.id, "edit", req.body, req.user.email);
  res.json({ success: true, data });
});
router.post("/:id/accept", roles("ADMIN", "EDITOR", "REVIEWER"), async (req, res) => {
  const data = await updateVideoScript(prisma, knowledgeScope(), req.params.id, "accept", req.body, req.user.email);
  res.json({ success: true, data });
});

export const videoScriptInternal = Router();
videoScriptInternal.post("/context", async (req, res) => {
  res.json({ success: true, data: await getVideoScriptContext(prisma, req.body ?? {}) });
});
export default router;
