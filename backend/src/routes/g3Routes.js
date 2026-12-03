import { Router } from "express";
import prisma from "../prisma.js";
import { HttpError, choice } from "../lib/errors.js";
import { knowledgeScope } from "../services/knowledge.js";
import { metricSyncCandidates, syncFacebookMetrics } from "../services/facebookMetricSync.js";

export const g3Internal = Router();
const router = Router();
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
export default router;
