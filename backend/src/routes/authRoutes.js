import { Router } from "express";
import prisma from "../prisma.js";
import { authenticate, cookieToken } from "../middleware/auth.js";
import {
  hashPassword,
  newToken,
  tokenHash,
  verifyPassword,
} from "../lib/security.js";
import { HttpError, audit, text } from "../lib/errors.js";

const router = Router();
const userFields = { id: true, name: true, email: true, role: true };
const attempts = new Map();
const sessionLifetime = 24 * 60 * 60 * 1000;
const cookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.COOKIE_SECURE === "true",
  path: "/",
};

function limitAttempts(key, limit, message) {
  const now = Date.now();
  for (const [k, v] of attempts) if (now - v.at > 900000) attempts.delete(k);
  const attempt = attempts.get(key) || { count: 0, at: now };
  if (attempt.count >= limit) throw new HttpError(429, message);
  attempt.count++;
  attempts.set(key, attempt);
}

function allowFields(body, fields) {
  if (
    !body || typeof body !== "object" || Array.isArray(body) ||
    Object.keys(body).some((key) => !fields.includes(key))
  ) throw new HttpError(400, "Dữ liệu tài khoản không hợp lệ.");
}

// Unlike names and email addresses, passwords must round-trip verbatim.
function passwordInput(value, label, min = 1, max = 200) {
  if (
    typeof value !== "string" || !value.trim() ||
    value.length < min || value.length > max
  ) throw new HttpError(400, `${label} phải có ${min}–${max} ký tự.`);
  return value;
}

function emailInput(value) {
  const email = text(value, "Email", 200).toLowerCase();
  const parts = email.split("@");
  const local = parts[0];
  const domain = parts[1]?.split(".");
  if (
    parts.length !== 2 || local.length > 64 ||
    !/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) ||
    local.startsWith(".") || local.endsWith(".") || local.includes("..") ||
    domain.length < 2 ||
    domain.some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  ) throw new HttpError(400, "Địa chỉ email không hợp lệ.");
  return email;
}

async function verifyCurrentPassword(userId, input) {
  const password = passwordInput(input, "Mật khẩu hiện tại");
  const key = "change:" + userId;
  limitAttempts(key, 5, "Nhập sai mật khẩu quá nhiều lần. Hãy chờ 15 phút.");
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true },
  });
  if (!user || !(await verifyPassword(password, user.passwordHash)))
    throw new HttpError(403, "Mật khẩu hiện tại chưa đúng.");
  attempts.delete(key);
}

async function createSession(db, userId) {
  const token = newToken();
  await db.session.create({
    data: {
      tokenHash: tokenHash(token),
      userId,
      expiresAt: new Date(Date.now() + sessionLifetime),
    },
  });
  return token;
}

function sendUser(res, user, token) {
  if (token)
    res.cookie("comm_session", token, { ...cookieOptions, maxAge: sessionLifetime });
  res.json({ success: true, data: user });
}

router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.post("/login", async (req, res) => {
  const email = text(req.body?.email, "Email", 200).toLowerCase();
  const password = passwordInput(req.body?.password, "Mật khẩu");
  const key = "login:" + req.ip;
  limitAttempts(key, 20, "Đăng nhập sai quá nhiều lần. Hãy chờ 15 phút.");
  const account = await prisma.user.findUnique({
    where: { email },
    select: { id: true, passwordHash: true },
  });
  if (!account || !(await verifyPassword(password, account.passwordHash)))
    throw new HttpError(401, "Email hoặc mật khẩu chưa đúng.");

  // Never create a session from credentials superseded while scrypt was running.
  const { user, token } = await prisma.$transaction(async (db) => {
    const [user] = await db.$queryRaw`
      SELECT id, name, email, role::text FROM "User"
      WHERE id = ${account.id} AND email = ${email}
        AND "passwordHash" = ${account.passwordHash} FOR SHARE`;
    if (!user) throw new HttpError(401, "Email hoặc mật khẩu chưa đúng.");
    return { user, token: await createSession(db, user.id) };
  });
  attempts.delete(key);
  sendUser(res, user, token);
});

router.post("/logout", async (req, res) => {
  const token = cookieToken(req);
  if (token)
    await prisma.session.deleteMany({ where: { tokenHash: tokenHash(token) } });
  res.clearCookie("comm_session", cookieOptions).json({ success: true });
});

router.get("/me", authenticate, (req, res) => sendUser(res, req.user));

// Lock the account before the session so concurrent changes cannot each
// revoke the other's session or restore a session that was already revoked.
function withCurrentSession(req, run) {
  const userId = req.user.id;
  const hash = tokenHash(cookieToken(req));
  return prisma.$transaction(async (db) => {
    await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const [session] = await db.$queryRaw`
      SELECT "expiresAt" FROM "Session"
      WHERE "tokenHash" = ${hash} AND "userId" = ${userId} FOR UPDATE`;
    if (!session || session.expiresAt <= new Date())
      throw new HttpError(401, "Phiên đã hết hạn. Vui lòng đăng nhập lại.");
    return run(db, hash);
  });
}

async function updateAccount(req, res, data, action) {
  const { id, role } = req.user;
  const { user, token } = await withCurrentSession(req, async (db) => {
    const user = await db.user.update({
      where: { id },
      data,
      select: userFields,
    });
    let token;
    if (data.passwordHash || data.email) {
      await db.session.deleteMany({ where: { userId: id } });
      token = await createSession(db, id);
    }
    await audit(db, role, action, id);
    return { user, token };
  });
  sendUser(res, user, token);
}

router.patch("/me", authenticate, async (req, res) => {
  allowFields(req.body, ["name", "email", "currentPassword"]);
  const { name, email, currentPassword } = req.body;
  if (name === undefined && email === undefined)
    throw new HttpError(400, "Hãy nhập tên hoặc email cần cập nhật.");
  const data = {};
  if (name !== undefined) {
    const displayName = text(name, "Tên hiển thị", 80);
    if (/\p{Cc}/u.test(displayName))
      throw new HttpError(400, "Tên hiển thị chứa ký tự không hợp lệ.");
    if (displayName !== req.user.name) data.name = displayName;
  }
  if (email !== undefined) {
    const nextEmail = emailInput(email);
    if (nextEmail !== req.user.email) {
      await verifyCurrentPassword(req.user.id, currentPassword);
      data.email = nextEmail;
    }
  }
  if (!data.name && !data.email) return sendUser(res, req.user);
  try {
    await updateAccount(req, res, data, data.email ? "EMAIL_CHANGED" : "PROFILE_UPDATED");
  } catch (err) {
    if (err.code === "P2002" && err.meta?.target?.includes("email"))
      throw new HttpError(409, "Địa chỉ email này đã được sử dụng.");
    throw err;
  }
});

router.patch("/password", authenticate, async (req, res) => {
  allowFields(req.body, ["currentPassword", "newPassword"]);
  const { currentPassword, newPassword } = req.body;
  passwordInput(newPassword, "Mật khẩu mới", 12, 128);
  await verifyCurrentPassword(req.user.id, currentPassword);
  if (newPassword === currentPassword)
    throw new HttpError(400, "Mật khẩu mới phải khác mật khẩu hiện tại.");
  const passwordHash = await hashPassword(newPassword);
  await updateAccount(req, res, { passwordHash }, "PASSWORD_CHANGED");
});

function otherSessions(userId, hash) {
  return { userId, tokenHash: { not: hash }, expiresAt: { gt: new Date() } };
}

router.get("/sessions", authenticate, async (req, res) => {
  const hash = tokenHash(cookieToken(req));
  const [current, otherCount] = await prisma.$transaction([
    prisma.session.findUnique({
      where: { tokenHash: hash },
      select: { expiresAt: true },
    }),
    prisma.session.count({ where: otherSessions(req.user.id, hash) }),
  ]);
  if (!current || current.expiresAt <= new Date())
    throw new HttpError(401, "Phiên đã hết hạn. Vui lòng đăng nhập lại.");
  res.json({ success: true, data: { otherCount, expiresAt: current.expiresAt } });
});

router.post("/logout-others", authenticate, async (req, res) => {
  allowFields(req.body === undefined ? {} : req.body, []);
  const { id, role } = req.user;
  const revoked = await withCurrentSession(req, async (db, hash) => {
    const { count } = await db.session.deleteMany({
      where: otherSessions(id, hash),
    });
    if (count) await audit(db, role, "OTHER_SESSIONS_REVOKED", id);
    return count;
  });
  res.json({ success: true, data: { revoked } });
});

export default router;
