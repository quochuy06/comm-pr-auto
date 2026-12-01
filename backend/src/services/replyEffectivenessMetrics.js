// This pure function also runs in the generated n8n Code node.
export function summarizeReplyEffectiveness(snapshot) {
  const channels = snapshot.channel === "ALL" ? ["COMMENT", "MESSENGER"] : [snapshot.channel];
  const modes = ["OFF", "SEMI_AUTO", "AUTO"];
  const outcomes = ["SENT_AUTO", "SENT_REVIEWED", "SENT_OTHER", "FAILED", "UNCERTAIN", "TRANSFERRED",
    "REJECTED", "SKIPPED", "PENDING_REVIEW", "QUEUED", "PROCESSING"];

  function measure(rows) {
    const counts = Object.fromEntries(outcomes.map(outcome => [outcome, 0]));
    let responseSamples = 0;
    let responseMs = 0;
    for (const row of rows) {
      counts[row.outcome] += row.count;
      responseSamples += row.responseSamples;
      responseMs += row.responseMs;
    }
    const received = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const sent = counts.SENT_AUTO + counts.SENT_REVIEWED + counts.SENT_OTHER;
    const rate = (numerator, denominator) => ({
      numerator, denominator, percent: denominator ? Math.round(numerator / denominator * 10000) / 100 : null,
    });
    return {
      counts, received, sent,
      deliveryRate: rate(sent, received),
      failureRate: rate(counts.FAILED, received),
      handoverRate: rate(counts.TRANSFERRED, received),
      automaticShareOfSent: rate(counts.SENT_AUTO, sent),
      reviewedShareOfSent: rate(counts.SENT_REVIEWED, sent),
      responseTime: {
        sampleCount: responseSamples,
        totalMilliseconds: responseMs,
        averageSeconds: responseSamples ? Math.round(responseMs / responseSamples) / 1000 : null,
      },
    };
  }

  return {
    schemaVersion: 1,
    source: "G2_REPLY_ADVICE",
    pageId: snapshot.pageId,
    period: snapshot.period,
    channel: snapshot.channel,
    capturedAt: snapshot.capturedAt,
    overall: measure(snapshot.rows),
    channels: channels.map(channel => {
      const rows = snapshot.rows.filter(row => row.channel === channel);
      return {
        channel,
        ...measure(rows),
        modes: modes.map(mode => ({ mode, ...measure(rows.filter(row => row.mode === mode)) })),
      };
    }),
    definitions: {
      cohort: "Tác vụ tư vấn G2 của Page có thời điểm nhận trong kỳ [từ, đến). Ghi nhận trạng thái tại lúc chụp; lời chào mẫu và phản hồi ngoài luồng G2 không thuộc mẫu.",
      outcomes: "Mỗi tác vụ thuộc một kết quả hiện tại. Chuyển người là NEEDS_HUMAN còn chờ xử lý. Kết quả gửi chưa rõ được thống kê riêng với thất bại.",
      rates: "Tỷ lệ gửi thành công, thất bại và chuyển người tính trên tất cả tác vụ trong mẫu. Tỷ trọng tự động/qua duyệt tính trên số phản hồi đã xác nhận gửi.",
      responseTime: "Từ lúc nhận đến lúc bắt đầu lần gửi đã được xác nhận thành công. Chỉ dùng mẫu có hai mốc hợp lệ; số mẫu bằng 0 trả null.",
    },
  };
}
