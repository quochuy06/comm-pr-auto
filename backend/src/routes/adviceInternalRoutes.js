import { Router } from "express";
import prisma from "../prisma.js";
import { HttpError } from "../lib/errors.js";
import { classifyAdvice } from "../services/adviceClassification.js";
import { adviceRuntimeEnabled } from "../services/automationMode.js";
import {
  adviceCandidates, adviceSendCandidates, escalateAdvice, gateAdvice, overdueAdviceCandidates,
  routeAdvice, sendAdvice,
} from "../services/replyAdvice.js";

const router = Router();

router.use((req, res, next) => {
  if (!adviceRuntimeEnabled()) {
    return res.json({ success: true, data: [] });
  }
  next();
});

function idOf(req) {
  const id = req.body?.id;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw new HttpError(400, "ID phản hồi không hợp lệ.");
  }
  if (req.body.requestId !== undefined && req.body.requestId !== id)
    throw new HttpError(409, "Mã yêu cầu không khớp phản hồi.");
  return id;
}

const list = (path, handler) => router.post(path, async (req, res) => {
  res.json({ success: true, data: await handler(prisma) });
});
const step = (path, handler) => router.post(path, async (req, res) => {
  res.json({ success: true, data: await handler(prisma, idOf(req), req.body) ?? null });
});

list("/comment/candidates", db => adviceCandidates(db, "COMMENT_TRIAGE", "COMMENT"));
step("/comment/triage", (db, id) => classifyAdvice(db, id, "COMMENT"));
list("/messenger/candidates", db => adviceCandidates(db, "CLASSIFY", "MESSENGER"));
step("/messenger/classification", (db, id) => classifyAdvice(db, id, "MESSENGER"));
list("/rules/candidates", db => adviceCandidates(db, "ROUTE"));
step("/rules/route", (db, id) => routeAdvice(db, id));
list("/review/candidates", db => adviceCandidates(db, "REVIEW"));
step("/review/gate", (db, id) => gateAdvice(db, id));
list("/send/candidates", db => adviceSendCandidates(db));
step("/send/deliver", (db, id) => sendAdvice(db, id));
list("/sla/candidates", db => overdueAdviceCandidates(db));
step("/sla/escalate", (db, id) => escalateAdvice(db, id));

export default router;
