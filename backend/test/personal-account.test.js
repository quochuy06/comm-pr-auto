import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { app } from "../src/app.js";
import prisma from "../src/prisma.js";
import { hashPassword, tokenHash } from "../src/lib/security.js";

function accountTest(title, run) {
  test(title, { skip: process.env.RUN_DB_TESTS !== "true" }, async () => {
    const ids = [];
    const password = randomUUID();
    const passwordHash = await hashPassword(password);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}/api/auth/`;

    async function createUser(role) {
      const user = await prisma.user.create({
        data: { email: `${randomUUID()}@test.invalid`, name: role, role, passwordHash },
        select: { id: true, email: true, name: true, role: true },
      });
      ids.push(user.id);
      return user;
    }

    async function request(method, path, cookie, body) {
      const res = await fetch(base + path, {
        method,
        headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      assert.equal(json.success, res.ok, `${method} ${path}`);
      const text = JSON.stringify(json);
      for (const secret of [passwordHash, password, body?.newPassword, body?.currentPassword]) {
        if (secret) assert.ok(!text.includes(secret), "API exposed a credential");
      }
      const issued = res.headers.get("set-cookie");
      if (issued) {
        assert.ok(issued.startsWith("comm_session=") && /HttpOnly/i.test(issued));
        assert.ok(/SameSite=Lax/i.test(issued));
      }
      return { status: res.status, data: json.data, cookie: issued?.split(";")[0] };
    }

    async function login(user, secret = password) {
      const result = await request("POST", "login", null, { email: user.email, password: secret });
      assert.equal(result.status, 200);
      assert.ok(result.cookie);
      return result.cookie;
    }

    try {
      await run({ createUser, password, login, request });
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
      // Session rows cascade on deletion of these test users.
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.$disconnect();
    }
  });
}

accountTest("Personal account: authenticate every endpoint and scope updates to the session owner", async ({
  request, createUser, login,
}) => {
  for (const [method, path] of [
    ["GET", "me"], ["PATCH", "me"], ["PATCH", "password"],
    ["GET", "sessions"], ["POST", "logout-others"],
  ]) {
    assert.equal((await request(method, path, null, method === "GET" ? undefined : {})).status, 401);
  }
  const me = await createUser("REVIEWER");
  const other = await createUser("EDITOR");
  const cookie = await login(me);
  const otherCookie = await login(other);
  for (const patch of [
    { name: " " }, { name: "a".repeat(81) }, { email: "invalid" },
    { name: "Test", role: "ADMIN" }, { name: "Test", id: other.id },
    { name: "Test", userId: other.id }, { passwordHash: "ignored" },
  ]) {
    assert.equal((await request("PATCH", "me", cookie, patch)).status, 400);
  }
  assert.deepEqual((await request("GET", "me", cookie)).data, me);
  const updated = await request("PATCH", "me", cookie, { name: "  Trần Minh  " });
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.data, { ...me, name: "Trần Minh" });
  assert.deepEqual((await request("GET", "me", cookie)).data, updated.data);
  assert.deepEqual((await request("GET", "me", otherCookie)).data, other);
});

accountTest("Personal account: changing email requires reauthentication, is unique and rotates sessions", async ({
  request, createUser, login, password,
}) => {
  const me = await createUser("ADMIN");
  const other = await createUser("EDITOR");
  const email = `${randomUUID()}@test.invalid`;
  const current = await login(me);
  const second = await login(me);
  const change = (patch) => request("PATCH", "me", current, patch);
  assert.equal((await change({ email })).status, 400);
  assert.equal((await change({ email, currentPassword: randomUUID() })).status, 403);
  assert.equal((await change({
    name: "Rollback", email: other.email.toUpperCase(), currentPassword: password,
  })).status, 409);
  assert.deepEqual((await request("GET", "me", second)).data, me);
  const updated = await change({
    email: `  ${email.toUpperCase()}  `, name: "Minh", currentPassword: password,
  });
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.data, { ...me, name: "Minh", email });
  assert.ok(updated.cookie && updated.cookie !== current);
  assert.deepEqual((await request("GET", "me", updated.cookie)).data, updated.data);
  for (const stale of [current, second]) {
    assert.equal((await request("GET", "me", stale)).status, 401);
  }
  assert.equal((await request("POST", "login", null, { email: me.email, password })).status, 401);
  await login(updated.data);
});

accountTest("Personal account: sessions exclude expired logins, revoke only other devices", async ({
  request, createUser, login,
}) => {
  const me = await createUser("EDITOR");
  const other = await createUser("ADMIN");
  const current = await login(me);
  const otherDevice = await login(me);
  const otherUser = await login(other);
  await prisma.session.create({
    data: { userId: me.id, tokenHash: tokenHash(randomUUID()), expiresAt: new Date(0) },
  });
  const sessions = await request("GET", "sessions", current);
  assert.equal(sessions.status, 200);
  assert.deepEqual(Object.keys(sessions.data).sort(), ["expiresAt", "otherCount"]);
  assert.equal(sessions.data.otherCount, 1);
  assert.ok(Date.parse(sessions.data.expiresAt) > Date.now());
  assert.deepEqual((await request("POST", "logout-others", current, {})).data, { revoked: 1 });
  assert.equal((await request("GET", "me", otherDevice)).status, 401);
  assert.deepEqual((await request("GET", "me", otherUser)).data, other);
  assert.equal((await request("GET", "sessions", current)).data.otherCount, 0);
  assert.deepEqual((await request("POST", "logout-others", current, {})).data, { revoked: 0 });
});

accountTest("Personal account: preserve password spaces, revoke old sessions and keep secrets out of audit", async ({
  request, createUser, login, password,
}) => {
  const me = await createUser("EDITOR");
  const current = await login(me);
  const second = await login(me);
  const next = `  ${randomUUID()}  `;
  const change = (newPassword, currentPassword = password) =>
    request("PATCH", "password", current, { currentPassword, newPassword });
  assert.equal((await change(next, randomUUID())).status, 403);
  for (const invalid of ["a".repeat(11), "a".repeat(129), password]) {
    assert.equal((await change(invalid)).status, 400);
  }
  const updated = await change(next);
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.data, me);
  assert.ok(updated.cookie && updated.cookie !== current);
  assert.deepEqual((await request("GET", "me", updated.cookie)).data, me);
  for (const stale of [current, second]) {
    assert.equal((await request("GET", "me", stale)).status, 401);
  }
  for (const invalid of [password, next.trim()]) {
    assert.equal((await request("POST", "login", null, { email: me.email, password: invalid })).status, 401);
  }
  await login(me, next);
  const logs = await prisma.auditLog.findMany({ where: { entityId: me.id } });
  assert.ok(logs.some(({ action }) => action === "PASSWORD_CHANGED"));
  const stored = await prisma.user.findUniqueOrThrow({ where: { id: me.id } });
  for (const secret of [password, next.trim(), stored.passwordHash, current.split("=")[1], updated.cookie.split("=")[1]]) {
    assert.ok(!JSON.stringify(logs).includes(secret), "Audit exposed a credential");
  }
});

accountTest("Personal account: only one concurrent password change can succeed", async ({
  request, createUser, login, password,
}) => {
  const me = await createUser("REVIEWER");
  const devices = [await login(me), await login(me)];
  const passwords = [randomUUID(), randomUUID()];
  const attempts = await Promise.all(devices.map((cookie, i) =>
    request("PATCH", "password", cookie, { currentPassword: password, newPassword: passwords[i] }),
  ));
  assert.equal(attempts.filter((r) => r.status === 200).length, 1);
  const winner = attempts.findIndex((r) => r.status === 200);
  assert.ok([401, 403, 409].includes(attempts[1 - winner].status));
  assert.equal((await request("GET", "sessions", attempts[winner].cookie)).data.otherCount, 0);
  await login(me, passwords[winner]);
});

accountTest("Personal account: reauthentication limits are shared across sessions and sensitive changes", async ({
  request, createUser, login, password,
}) => {
  const me = await createUser("EDITOR");
  const first = await login(me);
  const second = await login(me);
  const wrong = randomUUID();
  for (let i = 0; i < 5; i++) {
    const attempt = await request("PATCH", "password", first, {
      currentPassword: wrong, newPassword: randomUUID(),
    });
    assert.equal(attempt.status, 403);
  }
  const blocked = await request("PATCH", "me", second, {
    currentPassword: password, email: `${randomUUID()}@test.invalid`,
  });
  assert.equal(blocked.status, 429);
  assert.deepEqual((await request("GET", "me", second)).data, me);
});
