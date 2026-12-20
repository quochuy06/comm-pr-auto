import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import prisma from "../src/prisma.js";
import { validateWorkflowCallback } from "../src/lib/workflowContract.js";
import { createContractJob, claimContractJob, finalizeContractJob } from "../src/services/workflowRuntime.js";
import { gateAdvice } from "../src/services/replyAdvice.js";
const fixturePath = name => new URL("./fixtures/hybrid-ai/" + name + ".json", import.meta.url);
const fixture = name => JSON.parse(readFileSync(fixturePath(name), "utf8"));
const { request, responses, policy } = fixture("HUY-AI03");

// Standalone Page fixture for the C01 callback, independent of other branches.
const citation = { documentId: "doc-hours", versionId: "hours-v2", version: 2,
  chunkId: "chunk-hours-v2-0", title: "Giờ mở cửa", locator: "FAQ",
  excerpt: "Hiên mở cửa từ 7h đến 21h mỗi ngày.", pageId: "demo-hien" };
// Each member branch is independently testable. Compare the real handoff files
// too when they are present in an integration build.
if (existsSync(fixturePath("HOANG-AI01"))) {
  test("HUY-AI03: C01 uses the same Page, chunk and excerpt as HOANG-AI01", () => {
    const source = fixture("HOANG-AI01");
    for (const key of ["pageId", "documentId", "versionId", "version", "chunkId", "locator", "excerpt"])
      assert.equal(source[key], citation[key], key);
  });
}
if (existsSync(fixturePath("PHUC-AI01-AI02"))) {
  test("HUY-AI03: C01 matches the labeled comment and review decision", () => {
    const row = fixture("PHUC-AI01-AI02").find(item => item.id === request.context.requestId);
    assert.ok(row);
    assert.equal(row.text, request.context.question);
    assert.equal(row.channel, request.context.channel);
    assert.equal(row.decision, responses.success.expectedDecision);
  });
}

test("HUY-AI03: C01 maps to HOANG-AI01 version ID, errors have no result or sources", () => {
  assert.equal(request.context.requestId, "C01");
  assert.equal(policy.timeoutMs, 15000);
  assert.deepEqual(Object.keys(responses).sort(), ["offline", "success", "timeout"]);
  assert.equal(request.pageId, citation.pageId);
  assert.equal(policy.mode, "SEMI_AUTO");
  assert.equal(policy.allowCloud, false);
  assert.equal(responses.timeout.telemetry.latencyMs, policy.timeoutMs);
  const ref = { id: citation.versionId, version: citation.version };
  for (const [name, response] of Object.entries(responses)) {
    const { callback, requestId, telemetry } = response;
    assert.equal(requestId, request.context.requestId);
    assert.ok(Number.isFinite(telemetry.latencyMs) && telemetry.latencyMs >= 0);
    validateWorkflowCallback({ ...request, ...callback });
    if (name === "success") {
      assert.equal(telemetry.model, "qwen3:4b-instruct");
      assert.equal(response.expectedDecision, "PENDING_APPROVAL");
      assert.deepEqual(callback.result.sourceVersions, [ref]);
      assert.deepEqual(callback.sources, [{ ...ref, pageId: request.pageId }]);
      assert.equal(callback.result.review.grounded, true);
      assert.ok(callback.result.reply.includes(citation.excerpt));
    } else {
      assert.equal(callback.error.code, name === "offline" ? "LOCAL_UNAVAILABLE" : "LOCAL_TIMEOUT");
      assert.equal(callback.status, "FAILED");
      assert.equal(telemetry.model, null);
      assert.equal(callback.result, undefined);
      assert.deepEqual(callback.sources, []);
      assert.equal(response.expectedDecision, "NEEDS_HUMAN");
    }
  }
  const foreign = structuredClone(responses.success.callback);
  foreign.sources[0].pageId = "another-page";
  assert.throws(() => validateWorkflowCallback({ ...request, ...foreign }), { status: 400 });
});

for (const scenario of ["success", "offline", "timeout", "stale"]) {
  test("Hybrid AI: workflow and approval gate / " + scenario, { skip: process.env.RUN_DB_TESTS !== "true" }, async () => {
    const rollback = new Error("discard hybrid fixtures");
    await assert.rejects(prisma.$transaction(async tx => {
      // Reuse the isolated outer transaction even for services that open their own.
      const db = { workflowJob: tx.workflowJob, $transaction: fn => fn(tx) };
      const { pageId, context, versions } = request;
      const { documentId, versionId, version, chunkId, title, excerpt, locator } = citation;
      await tx.knowledgeDocument.create({ data: { id: documentId, pageId, title,
        versions: { create: { id: versionId, version, status: "APPROVED", createdBy: "fixture",
          body: { question: context.question, answer: excerpt },
          chunks: { create: { id: chunkId, ordinal: 0, text: excerpt, locator } } } } } });
      await tx.knowledgeDocument.update({ where: { id: documentId }, data: { activeVersionId: versionId } });
      const job = await createContractJob(db, request);
      const { envelope } = await claimContractJob(db, job.id, "fixture");
      const sample = scenario === "stale" ? responses.success : responses[scenario];
      const payload = { ...envelope, ...sample.callback };
      if (scenario === "stale") {
        await tx.knowledgeDocument.update({ where: { id: documentId }, data: { activeVersionId: null } });
        await assert.rejects(finalizeContractJob(db, payload), { status: 409 });
      } else {
        const receipt = await finalizeContractJob(db, payload);
        assert.equal(receipt.status, sample.callback.status);
        assert.deepEqual(await finalizeContractJob(db, payload), receipt);
        const channel = context.channel;
        const mode = policy.mode;
        await tx.automationChannel.create({ data: { pageId, channel, mode, version: versions.config } });
        await tx.adviceInbound.create({ data: { id: request.entityId, pageId, channel, mode,
          remoteId: context.requestId, incomingAt: new Date(), text: context.question, configVersion: versions.config,
          stage: "REVIEW", route: { safe: true }, answerJobId: job.id } });
        const decision = await gateAdvice(db, request.entityId);
        assert.equal(decision.decision, sample.expectedDecision);
        assert.equal(decision.replyText, sample.callback.result?.reply ?? null);
        assert.equal(decision.sendStatus, null);
      }
      throw rollback;
    }), error => error === rollback);
  });
}
