import { HttpError } from "../lib/errors.js";

export function previewAutomationMode(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new HttpError(400, "Dữ liệu mô phỏng không hợp lệ.");
  const { channel, mode = "OFF" } = input;
  if (!["COMMENT", "MESSENGER"].includes(channel) || !["OFF", "SEMI_AUTO", "AUTO"].includes(mode))
    throw new HttpError(400, "Kênh hoặc chế độ không hợp lệ.");
  const checks = ["sourceVerified", "sourcesApproved", "versionsCurrent", "aiPassed", "lowRisk", "sensitive", "crisis", "inboundVerified", "windowOpen"];
  const allowed = new Set(["channel", "mode", ...checks]);
  if (Object.keys(input).some((key) => !allowed.has(key)) ||
      checks.some((key) => input[key] !== undefined && typeof input[key] !== "boolean"))
    throw new HttpError(400, "Điều kiện mô phỏng phải là boolean và thuộc danh sách cho phép.");
  const outcome = (decision, reasons) => ({ channel, mode, simulation: true, sent: false, decision, reasons });
  if (mode === "OFF") return outcome("SKIPPED", ["MODE_OFF"]);
  const reasons = [];
  if (input.sourceVerified !== true) reasons.push("UNVERIFIED_EVENT");
  if (input.versionsCurrent !== true) reasons.push("STALE_OR_MISSING_VERSION");
  if (input.sourcesApproved !== true) reasons.push("MISSING_APPROVED_SOURCES");
  if (input.aiPassed !== true) reasons.push("AI_NOT_PASSED");
  if (input.lowRisk !== true || input.sensitive !== false || input.crisis !== false) reasons.push("HUMAN_REVIEW_REQUIRED");
  if (channel === "MESSENGER") {
    if (input.inboundVerified !== true) reasons.push("UNVERIFIED_INBOUND");
    if (input.windowOpen !== true) reasons.push("MESSENGER_WINDOW_NOT_OPEN");
  }
  if (reasons.length) return outcome("HUMAN_REQUIRED", reasons);
  return mode === "SEMI_AUTO"
    ? outcome("PENDING_APPROVAL", ["MODE_REQUIRES_REVIEW"])
    : outcome("ELIGIBLE_FOR_AUTO_REPLY", ["SIMULATION_CHECKS_PASSED"]);
}

export const adviceRuntimeEnabled = () => process.env.REPLY_ADVICE_ENABLED === "true";

export async function channelModes(db, pageId) {
  const saved = await db.automationChannel.findMany({ where: { pageId } });
  return { pageId, channels: channels.map(channel =>
    saved.find(row => row.channel === channel) || { channel, mode: "OFF", version: 0 }),
    // Advice activation never changes the independent fixed greeting worker.
    adviceRuntimeEnabled: adviceRuntimeEnabled() };
}

const channels = ["COMMENT", "MESSENGER"];
const validVersion = value => Number.isSafeInteger(value) && value >= 0;

export async function updateChannelMode(db, pageId, channel, input, actor) {
  if (!channels.includes(channel) || !input ||
      Object.keys(input).some(k => !["mode", "expectedVersion"].includes(k)) ||
      !validVersion(input.expectedVersion))
    throw new HttpError(400, "Cấu hình kênh không hợp lệ.");
  const [row] = await saveModes(db, pageId, input.mode, [[channel, input.expectedVersion]], actor);
  return row;
}

export async function updateBothChannelModes(db, pageId, input, actor) {
  const versions = input?.expectedVersions;
  if (!versions || Object.keys(input).some(k => !["mode", "expectedVersions"].includes(k)) ||
      Object.keys(versions).length !== channels.length ||
      !channels.every(channel => validVersion(versions[channel])))
    throw new HttpError(400, "Cần phiên bản của cả hai kênh.");
  return saveModes(db, pageId, input.mode, channels.map(c => [c, versions[c]]), actor);
}

async function saveModes(db, pageId, mode, entries, actor) {
  if (!["OFF", "SEMI_AUTO", "AUTO"].includes(mode))
    throw new HttpError(400, "Chế độ không hợp lệ.");
  try {
    return await db.$transaction(async tx => {
      const rows = [];
      for (const [channel, expectedVersion] of entries) {
        let row;
        if (expectedVersion === 0) {
          row = await tx.automationChannel.create({ data: { pageId, channel, mode } });
        } else {
          const updated = await tx.automationChannel.updateMany({
            where: { pageId, channel, version: expectedVersion },
            data: { mode, version: { increment: 1 } },
          });
          if (!updated.count) throw new HttpError(409, "Cấu hình đã đổi. Hãy tải lại.");
          row = await tx.automationChannel.findUnique({ where: { pageId_channel: { pageId, channel } } });
        }
        await tx.auditLog.create({ data: { actor, action: "AUTOMATION_CHANNEL_UPDATED", entityId: row.id,
          detail: JSON.stringify({ pageId, channel, mode: row.mode, version: row.version }) } });
        rows.push(row);
      }
      return rows;
    });
  } catch (e) {
    if (e.code === "P2002") throw new HttpError(409, "Cấu hình đã đổi. Hãy tải lại.");
    throw e;
  }
}

// Every future advice claim must call this guard inside its transaction.
export async function currentAdviceConfig(db, snapshot) {
  const row = await db.automationChannel.findUnique({ where: { pageId_channel: {
    pageId: snapshot.pageId, channel: snapshot.channel,
  } } });
  if (!row || row.mode === "OFF" || row.version !== snapshot.configVersion || row.mode !== snapshot.mode)
    throw new HttpError(409, "Chế độ hoặc phiên bản cấu hình không còn hợp lệ.");
  return row;
}
