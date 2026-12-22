import { corpus } from "./score-hybrid-answers.mjs";

// Keep the lexical baseline and the live run on identical Page boundaries.
// Register each document before activation so the caller can clean up on error.
export async function seedCorpus(db, prefix, docs) {
  const { sources, sets } = corpus;
  for (const [set, keys] of Object.entries(sets)) {
    for (const key of keys) {
      const source = sources[key];
      if (source.state === "REPLACED") continue;
      const versions = [source, ...keys.map(k => sources[k]).filter(v => v.replacedBy === key)];
      const document = await db.knowledgeDocument.create({ data: {
        pageId: [prefix, set, source.page].join("-"), title: key,
        archivedAt: source.state === "ARCHIVED" ? new Date() : null,
        versions: { create: versions.map(v => ({
          version: v.version, status: v.state === "DRAFT" ? "DRAFT" : "APPROVED",
          body: { question: v.question, answer: v.answer }, createdBy: "fixture",
          ...(v.state !== "DRAFT" && { reviewedBy: "fixture", reviewedAt: new Date() }),
          chunks: { create: { ordinal: 0, text: v.question + "\n" + v.answer, locator: "FAQ" } },
        })) },
      }, include: { versions: true } });
      docs.set(set + "-" + key, document.id);
      if (source.state === "APPROVED") {
        const active = document.versions.find(v => v.version === source.version);
        await db.knowledgeDocument.update({ where: { id: document.id }, data: { activeVersionId: active.id } });
      }
    }
  }
}
