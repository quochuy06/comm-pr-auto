import { hybridUsage } from "../services/hybridUsage.js";
import { Router } from "express";
import prisma from "../prisma.js";
import { choice, HttpError, text } from "../lib/errors.js";
import { modelStatus } from "../services/hybridAI.js";
import { classifyInbound } from "../services/classificationModel.js";
import { knowledgeScope } from "../services/knowledge.js";
import { channelModes } from "../services/automationMode.js";

export const aiInternal = Router();
export const aiRoutes = Router();

aiRoutes.get("/usage", async (req, res) => {
  const data = await hybridUsage(prisma, req.query.days);
  res.set("Cache-Control", "no-store").json({ success: true, data });
});

aiRoutes.get("/status", async (req, res) => {
  res.set("Cache-Control", "no-store").json({ success: true, data: await modelStatus() });
});

// Internal classification only. No callback, state transition or side effect.
aiInternal.post("/classify", async (req, res) => {
  const { channel, requestId, text: input } = req.body || {};
  choice(channel, ["COMMENT", "MESSENGER"], "Kênh");
  if (typeof requestId !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(requestId))
    throw new HttpError(400, "Mã yêu cầu không hợp lệ.");
  const pageId = knowledgeScope({ pageId: req.body.pageId });
  const { channels } = await channelModes(prisma, pageId);
  const { mode } = channels.find(row => row.channel === channel);
  const result = mode === "OFF" ? { skipped: true, errorCode: "MODE_OFF", needsHuman: true } :
    await classifyInbound({ requestId, channel, mode, text: text(input, "Nội dung", channel === "COMMENT" ? 3000 : 5000) });
  res.set("Cache-Control", "no-store").json({ success: true, data: { requestId, ...result } });
});
