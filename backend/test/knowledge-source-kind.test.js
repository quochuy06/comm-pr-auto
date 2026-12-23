import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createFaq, getDocument, listDocuments, transitionKnowledge } from "../src/services/knowledge.js";

test("invalid knowledge filters are rejected before querying documents", async () => {
  for (const kind of ["", "OTHER", ["FAQ", "UPLOAD"], { not: "FAQ" }])
    await assert.rejects(listDocuments(null, "page", { kind }), { status: 400 });
});

test("uploads and FAQs have distinct lists and edits, with shared file review", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async () => {
  const { default: db } = await import("../src/prisma.js");
  const pageId = randomUUID();
  const ids = [];
  try {
    const body = { title: "Mở cửa", question: "Mở cửa lúc nào?", answer: "Tám giờ." };
    const faq = await createFaq(db, pageId, body, "editor");
    ids.push(faq.id);
    const upload = await db.knowledgeDocument.create({ data: {
      pageId, kind: "UPLOAD", title: "demo.txt",
      sourceFile: { create: {
        filename: "demo.txt", filePath: "/private/path/demo.txt", mimeType: "text/plain",
        sizeBytes: 15, extractionStatus: "OK", sha256: "0".repeat(64),
      } },
      versions: { create: {
        version: 1, createdBy: "editor", extractionStatus: "OK",
        body: { source: "workflow-ingest", chunkCount: 2 },
        chunks: { create: [
          { ordinal: 1, text: "Second", locator: "B" },
          { ordinal: 0, text: "First", locator: "A" },
        ] },
      } },
    } });
    ids.push(upload.id);

    assert.equal((await listDocuments(db, pageId, {})).items.length, 2);
    for (const doc of [faq, upload]) {
      const { items, nextCursor } = await listDocuments(db, pageId, { kind: doc.kind, limit: "1" });
      assert.deepEqual(items.map(item => item.id), [doc.id]);
      assert.equal(nextCursor, null);
      assert.ok(!JSON.stringify(items).includes("filePath"));
    }
    await assert.rejects(listDocuments(db, pageId, { kind: "FAQ", cursor: upload.id }), { status: 400 });

    const edit = { expectedVersion: 1, ...body };
    await assert.rejects(transitionKnowledge(db, pageId, upload.id, "edit", edit, "editor"), { status: 400 });
    const doc = await getDocument(db, pageId, upload.id);
    assert.ok(!JSON.stringify(doc).includes("filePath"));
    assert.equal(doc.versions.length, 1);
    assert.deepEqual(doc.versions[0].chunks.map(chunk => chunk.text), ["First", "Second"]);
    const original = doc.versions[0].id;

    const change = (action, actor, extra) => transitionKnowledge(db, pageId, upload.id, action, { expectedVersion: 1, ...extra }, actor);
    await change("submit", "editor");
    const reviewed = await change("review", "reviewer", { decision: "APPROVE" });
    assert.equal(reviewed.title, "demo.txt");
    assert.equal(reviewed.activeVersionId, original);
    assert.equal((await change("archive", "reviewer")).activeVersionId, null);
    assert.equal((await change("restore", "reviewer")).activeVersionId, original);
    const revised = await transitionKnowledge(db, pageId, faq.id, "edit", edit, "editor");
    assert.equal(revised.versions[0].version, 2);
  } finally {
    await db.knowledgeDocument.deleteMany({ where: { pageId, id: { in: ids } } });
    await db.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await db.$disconnect();
  }
});
