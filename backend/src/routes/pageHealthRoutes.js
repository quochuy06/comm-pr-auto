import { Router } from "express";
import prisma from "../prisma.js";
import { probePageConnection, readPageConnectionHealth, savePageConnectionHealth } from "../services/pageConnectionHealth.js";

export const pageHealthInternal = Router();
pageHealthInternal.get("/probe", async (req, res) => {
  res.json(await probePageConnection());
});
pageHealthInternal.post("/result", async (req, res) => {
  res.json({ success: true, ...await savePageConnectionHealth(prisma, req.body) });
});

const router = Router();
router.get("/", async (req, res) => {
  const status = await readPageConnectionHealth(prisma);
  res.json({ success: true, data: status?.result ?? null });
});
export default router;
