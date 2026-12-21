import { Router } from "express";
import prisma from "../prisma.js";
import { HttpError, text } from "../lib/errors.js";
import { roles } from "../middleware/auth.js";
import { retrieveAnswer, getBrandVoice, updateBrandVoice } from "../services/retrieval.js";
import { knowledgeScope } from "../services/knowledge.js";

// HOANG-API03: hợp đồng truy xuất/trả lời có nguồn + cấu hình giọng thương hiệu.
// Không gửi, không sinh nội dung bịa — chỉ trả nguồn và trạng thái đủ/thiếu.
const router = Router();

router.post("/retrieval/answer", async (req, res) => {
  const pageId = knowledgeScope(req.query);
  if (req.body?.pageId !== undefined && req.body.pageId !== pageId)
    throw new HttpError(404, "Không tìm thấy kho tri thức.");
  res.json({
    success: true,
    data: await retrieveAnswer(prisma, {
      question: text(req.body?.question, "Câu hỏi", 1000), pageId,
      documentId: req.body.documentId === undefined ? undefined : text(req.body.documentId, "Tài liệu", 128),
    }),
  });
});

router.get("/retrieval/brand-voice", async (req, res) => {
  res.json({ success: true, data: await getBrandVoice(prisma) });
});

router.put("/retrieval/brand-voice", roles("ADMIN"), async (req, res) => {
  res.json({
    success: true,
    data: await updateBrandVoice(prisma, {
      tone: req.body.tone,
      style: req.body.style,
      forbidden: req.body.forbidden,
      version: req.body.version === undefined ? undefined : Number(req.body.version),
    }),
  });
});

export default router;
