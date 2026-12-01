// The generator embeds this deterministic summary in n8n's Code node.
export function buildWorkDigest(snapshot) {
  const categories = [
    { key: "CRISIS_REVIEW", priority: "URGENT" },
    { key: "CRISIS_OPEN", priority: "URGENT" },
    { key: "REPLY_OVERDUE", priority: "HIGH" },
    { key: "REPLY_PENDING", priority: "NORMAL" },
    { key: "POST_PENDING", priority: "NORMAL" },
    { key: "KNOWLEDGE_PENDING", priority: "NORMAL" },
  ];
  return {
    day: snapshot.day,
    capturedAt: snapshot.capturedAt,
    groups: categories
      .map(({ key, priority }) => ({ key, priority, count: snapshot.counts[key] }))
      .filter(({ count }) => count > 0),
  };
}
