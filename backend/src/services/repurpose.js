import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { HttpError } from "../lib/errors.js";
import { contentSources, verifyContentSources } from "./contentKnowledgeReview.js";
import { knowledgeScope } from "./knowledge.js";
import { getBrandVoice, citedExcerpt } from "./retrieval.js";
import { publicationHash } from "./expansion.js";

const stale = () => new HttpError(409, "Bài gốc, nguồn tri thức hoặc giọng thương hiệu đã thay đổi. Hãy chuyển thể lại.");

// Only store references in the artifact. Resolve excerpts for the current
// dispatch, so an archived document cannot be replayed on retry.
export async function repurposeInput(db, postId) {
  await db.$queryRaw`SELECT id FROM "Post" WHERE id = ${postId} FOR SHARE`;
  const post = await db.post.findUniqueOrThrow({ where: { id: postId } });
  if (!["APPROVED", "PUBLISHED"].includes(post.status) || !post.headline || !post.content)
    throw new HttpError(409, "Cần bài gốc đã duyệt, có đủ nội dung.");
  const pageId = knowledgeScope();
  await db.$queryRaw`SELECT id FROM "BrandVoice" WHERE id = 'default' FOR SHARE`;
  const voice = await getBrandVoice(db, pageId);
  if (voice.pageId !== "default" && voice.pageId !== pageId) throw stale();
  const { knowledgeStatus, groundedSources } = contentSources(post.contentReview ?? {});
  if (knowledgeStatus === "CONFLICT") throw stale();
  if (groundedSources.length) {
    const verified = await verifyContentSources(db, { grounded: true, knowledgeStatus, groundedSources });
    if (!verified.grounded) throw stale();
  }
  return {
    source: { headline: post.headline, content: post.content, platform: post.platform },
    sourceRevision: publicationHash(post), platforms: ["Facebook", "LinkedIn", "X"],
    pageId, groundedSources, voiceVersion: voice.version, tone: voice.tone,
    // Fallback and first persisted voice both use version 1. Bind the rules
    // without copying their full text into the public artifact.
    ...((voice.style || voice.forbidden) && {
      voiceRulesHash: createHash("sha256").update(JSON.stringify([voice.style, voice.forbidden])).digest("hex"),
    }),
    campaignId: post.campaignId,
  };
}

export async function assertCurrentRepurpose(db, artifact) {
  if (artifact.kind !== "repurpose") return;
  if (!artifact.sourcePostId) throw stale();
  const current = await repurposeInput(db, artifact.sourcePostId);
  const saved = artifact.input;
  // Legacy drafts have only the source revision. Never attach new citations to them.
  if (current.sourceRevision !== saved.sourceRevision ||
      (saved.pageId ? !isDeepStrictEqual(current, saved) : current.groundedSources.length > 0)) throw stale();
}

export async function repurposeContext(db, artifact) {
  await assertCurrentRepurpose(db, artifact);
  const input = artifact.input;
  const { tone, style, forbidden } = await getBrandVoice(db, knowledgeScope());
  const sources = await db.knowledgeVersion.findMany({
    where: { id: { in: (input.groundedSources ?? []).map(s => s.id) } },
    select: { id: true, version: true, document: { select: { title: true } },
      chunks: { orderBy: { ordinal: "asc" }, select: { text: true } } },
  });
  return {
    source: input.source, platforms: input.platforms, brandVoice: { tone, style, forbidden },
    sources: sources.map(s => ({ id: s.id, version: s.version, title: s.document.title,
      excerpt: citedExcerpt(s.chunks, input.source.headline + " " + input.source.content) })),
  };
}
