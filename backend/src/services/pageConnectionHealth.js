import { HttpError, audit } from "../lib/errors.js";
import { createFacebookClient, FacebookError, facebookConfig } from "./facebook.js";
import { classifyPageHealth } from "./pageHealthStatus.js";

export const pageConnectionHealthKind = "page-connection-health";
const optionalStates = ["OK", "AUTH_REQUIRED", "PERMISSION_REQUIRED", "UNAVAILABLE"];
const identityStates = [...optionalStates, "WRONG_PAGE", "NOT_CONFIGURED"];
const messages = {
  OK: "Đã xác minh các quyền đọc được kiểm tra.",
  AUTH_REQUIRED: "Token Facebook hết hạn hoặc cần xác thực lại.",
  PERMISSION_REQUIRED: "Quyền đọc Page hoặc quyền Messenger chưa được cấp.",
  UNAVAILABLE: "Chưa hoàn thành kiểm tra vì Facebook hoặc kết nối tạm thời gặp lỗi.",
  WRONG_PAGE: "Token đang trỏ tới Page khác với Page được cấu hình.",
  NOT_CONFIGURED: "Chưa cấu hình đầy đủ kết nối Page.",
};
const dedupeKey = (pageId) => `${pageConnectionHealthKind}:${pageId ?? "unconfigured"}`;

function configuredPage() {
  try { return facebookConfig(); }
  catch (error) {
    if (!(error instanceof FacebookError)) throw error;
    return null;
  }
}

async function checkCapability(probe) {
  try {
    return await probe() === false ? "PERMISSION_REQUIRED" : "OK";
  } catch (error) {
    if (error instanceof FacebookError) {
      const { wrongPage, httpStatus, graphCode } = error.metadata ?? {};
      if (wrongPage) return "WRONG_PAGE";
      if ([102, 190].includes(graphCode) || httpStatus === 401) return "AUTH_REQUIRED";
      if ([3, 10].includes(graphCode) || (graphCode >= 200 && graphCode <= 299) || httpStatus === 403)
        return "PERMISSION_REQUIRED";
    }
    return "UNAVAILABLE";
  }
}

export async function probePageConnection({ config = configuredPage(), clientFactory = createFacebookClient, now = new Date() } = {}) {
  const checkedAt = now.toISOString();
  const checks = { identity: "NOT_CONFIGURED", readPosts: "NOT_CHECKED", messengerGrant: "NOT_CHECKED" };
  if (!config) return { pageId: null, checkedAt, checks };

  const client = clientFactory(config);
  checks.identity = await checkCapability(() => client.identity());
  if (checks.identity === "OK") {
    [checks.readPosts, checks.messengerGrant] = await Promise.all([
      checkCapability(() => client.checkPublishedPostsAccess()),
      config.userToken ? checkCapability(() => client.messagingAccess()) : "NOT_CHECKED",
    ]);
  }
  return { pageId: config.pageId, checkedAt, checks };
}

export function readPageConnectionHealth(db, pageId = configuredPage()?.pageId ?? null) {
  return db.workflowArtifact.findUnique({ where: { dedupeKey: dedupeKey(pageId) }, select: { result: true } });
}

export async function savePageConnectionHealth(db, input, { pageId = configuredPage()?.pageId ?? null, now = new Date() } = {}) {
  const { checkedAt, checks, status } = input ?? {};
  const timestamp = typeof checkedAt === "string" ? Date.parse(checkedAt) : NaN;
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== checkedAt ||
      timestamp > now.getTime() || now - timestamp > 15 * 60000 ||
      !checks || !identityStates.includes(checks.identity) ||
      (checks.identity === "OK"
        ? !optionalStates.includes(checks.readPosts) || ![...optionalStates, "NOT_CHECKED"].includes(checks.messengerGrant)
        : checks.readPosts !== "NOT_CHECKED" || checks.messengerGrant !== "NOT_CHECKED") ||
      (input.pageId === null) !== (checks.identity === "NOT_CONFIGURED") ||
      status !== classifyPageHealth(checks))
    throw new HttpError(400, "Kết quả kiểm tra Page không hợp lệ.");
  if (input.pageId !== pageId) throw new HttpError(409, "Page đã đổi trong lúc kiểm tra.");

  const key = dedupeKey(pageId);
  const result = {
    pageId, checkedAt, status, message: messages[status],
    checks: { identity: checks.identity, readPosts: checks.readPosts, messengerGrant: checks.messengerGrant },
  };
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text`;
    const previous = await readPageConnectionHealth(tx, pageId);
    if (previous?.result?.checkedAt >= checkedAt) return { applied: false };
    await tx.workflowArtifact.upsert({
      where: { dedupeKey: key },
      create: { dedupeKey: key, kind: pageConnectionHealthKind, input: { pageId }, result, status: "COMPLETED" },
      update: { result },
    });
    if (previous?.result?.status !== status) {
      if (status !== "OK") await audit(tx, "SYSTEM", "PAGE_CONNECTION_ALERT", key, status);
      else if (previous) await audit(tx, "SYSTEM", "PAGE_CONNECTION_RECOVERED", key, status);
    }
    return { applied: true };
  });
}
