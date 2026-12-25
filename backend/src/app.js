import "dotenv/config";
import express from "express";
import cors from "cors";
import prisma from "./prisma.js";
import workflowContractRoutes from "./routes/workflowContractRoutes.js";
import { finalizeContractJob } from "./services/workflowRuntime.js";
import { wakeAdviceWorker } from "./services/adviceWorker.js";
import authRoutes from "./routes/authRoutes.js";
import coreRoutes from "./routes/coreRoutes.js";
import automationModeRoutes from "./routes/automationModeRoutes.js";
import knowledgeRoutes from "./routes/knowledgeRoutes.js";
import { aiRoutes, aiInternal } from "./routes/hybridAIRoutes.js";
import postRoutes from "./routes/postRoutes.js";
import approvalRoutes from "./routes/approvalRoutes.js";
import communityRoutes from "./routes/communityRoutes.js";
import { authenticate, internalOnly } from "./middleware/auth.js";
import { prepareImage } from "./controllers/imageController.js";
import { handleN8nCallback } from "./controllers/approvalController.js";
import { handleTextCallback } from "./controllers/textWorkflowController.js";
import insightRoutes, { insightInternal } from "./routes/insightRoutes.js";
import videoRoutes, { videoGenerationInternal } from "./routes/videoRoutes.js";
import keywordRoutes from "./routes/keywordRoutes.js";
import documentRoutes from "./routes/documentRoutes.js";
import retrievalRoutes from "./routes/retrievalRoutes.js";
import replyDecisionRoutes from "./routes/replyDecisionRoutes.js";
import videoScheduleRoutes, { videoPublishInternal } from "./routes/videoScheduleRoutes.js";
import prRoutes, { prInternal } from "./routes/prRoutes.js";
import expansionRoutes, { expansionInternal } from "./routes/expansionRoutes.js";
import adviceInternal from "./routes/adviceInternalRoutes.js";
import knowledgeInternal from "./routes/knowledgeInternalRoutes.js";
import { videoScriptInternal } from "./routes/videoScriptRoutes.js";
import pageHealthRoutes, { pageHealthInternal } from "./routes/pageHealthRoutes.js";
import { mediaDir } from "./services/images.js";
import facebookRoutes, { facebookWebhook } from "./routes/facebookRoutes.js";
import g3Routes, { g3Internal } from "./routes/g3Routes.js";
export const app = express();
app.disable("x-powered-by");
const origins = (
  process.env.FRONTEND_ORIGIN || "http://localhost:3000,http://127.0.0.1:3000"
).split(",");
app.use(cors({ origin: origins, credentials: true }));
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  if (
    !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
    req.get("origin") &&
    !origins.includes(req.get("origin"))
  )
    return res
      .status(403)
      .json({ success: false, message: "Nguồn yêu cầu không được cho phép." });
  next();
});
app.get("/api/facebook/webhook", facebookWebhook);
app.post("/api/facebook/webhook", express.raw({ type: "application/json", limit: "256kb" }), facebookWebhook);
app.use(express.json({ limit: "128kb" }));
app.get("/health", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "OK", database: "OK" });
  } catch {
    res.status(503).json({ status: "DEGRADED", database: "UNAVAILABLE" });
  }
});
app.use("/media", express.static(mediaDir, { dotfiles: "deny" }));
app.use("/api/auth", authRoutes);
app.post("/api/webhooks/prepare-image", internalOnly, prepareImage);
app.post("/api/webhooks/content-text", internalOnly, handleTextCallback);
app.use("/api/workflow-internal", internalOnly, expansionInternal, insightInternal, g3Internal);
app.use("/api/workflow-internal/ai", internalOnly, aiInternal);
app.use("/api/workflow-internal/knowledge", internalOnly, knowledgeInternal);
app.use("/api/workflow-internal/video-script", internalOnly, videoScriptInternal);
app.use("/api/workflow-internal/video-generation", internalOnly, videoGenerationInternal);
app.use("/api/workflow-internal/page-health", internalOnly, pageHealthInternal);
app.use("/api/workflow-internal/pr-delivery", internalOnly, prInternal);
app.use("/api/workflow-internal/video-publishing", internalOnly, videoPublishInternal);
app.use("/api/workflow-internal/advice", internalOnly, adviceInternal);
app.post("/api/webhooks/contract-v1", internalOnly, async (req,res) => {
  const data = await finalizeContractJob(prisma, req.body);
  if (req.body.kind === "knowledge.answer") wakeAdviceWorker(prisma);
  res.json({ success: true, data });
});
app.post("/api/webhooks/:kind", internalOnly, handleN8nCallback);
app.use("/api", authenticate);
app.use("/api/ai", aiRoutes);
app.use("/api/facebook/connection/status", pageHealthRoutes);
app.use("/api/workflows", workflowContractRoutes);
app.use("/api/automation", automationModeRoutes);
app.use("/api/knowledge", knowledgeRoutes);
app.use("/api", coreRoutes, approvalRoutes, communityRoutes, expansionRoutes, insightRoutes, facebookRoutes, g3Routes);
app.use("/api/posts", postRoutes);
app.use("/api/video", videoRoutes);
app.use("/api/keyword-rules", keywordRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api", prRoutes);
app.use("/api", retrievalRoutes);
app.use("/api", replyDecisionRoutes);
app.use("/api", videoScheduleRoutes);
app.use((req, res) =>
  res.status(404).json({ success: false, message: "Không tìm thấy API." }),
);
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status =
    err.status || { P2025: 404, P2003: 400, P2002: 409 }[err.code] || 500;
  const message = err.status
    ? err.message
    : err.code === "P2025"
      ? "Không tìm thấy dữ liệu."
      : err.code === "P2003"
        ? "Dữ liệu liên kết không tồn tại."
        : err.code === "P2002"
          ? "Dữ liệu đã tồn tại."
          : "Không thể xử lý yêu cầu. Hãy thử lại.";
  if (status === 500) console.error("API error:", err.code || err.name);
  res.status(status).json({ success: false, message });
});
