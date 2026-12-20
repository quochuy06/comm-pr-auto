import { campaignMetrics } from "./campaignMetrics.js";
import { knowledgeScope } from "./knowledge.js";
import prisma from "../prisma.js";
import { HttpError, text, choice } from "../lib/errors.js";
import { createArtifact, dateInput, publicationHash } from "./expansion.js";
export function checkedVariants(result) {
  if (!Array.isArray(result?.variants) || result.variants.length !== 3) throw new HttpError(400, "Cần đủ ba phiên bản nền tảng.");
  const seen = new Set();
  const variants = result.variants.map(v => {
    const platform = choice(v.platform, ["Facebook", "LinkedIn", "X"], "Nền tảng");
    if (seen.has(platform)) throw new HttpError(400, "Nền tảng bị trùng."); seen.add(platform);
    return { platform, headline: text(v.headline, "Tiêu đề", 500), content: text(v.content, "Nội dung", { X: 280, LinkedIn: 3000, Facebook: 12000 }[platform]) };
  });
  return { variants };
}
export function checkedReport(result) {
  if (!Array.isArray(result?.recommendations) || result.recommendations.length > 10) throw new HttpError(400, "Đề xuất không hợp lệ.");
  return { summary: text(result.summary, "Nhận xét", 5000), recommendations: result.recommendations.map(x => text(x, "Đề xuất", 1000)) };
}
export async function reportInput(campaignId, start, end) {
  const from = dateInput(start, "Ngày bắt đầu"), to = dateInput(end, "Ngày kết thúc");
  if (from >= to || to - from > 366 * 86400000 || to > new Date(Date.now()+60000)) throw new HttpError(400, "Kỳ báo cáo cần trong quá khứ, dài tối đa 366 ngày; ngày kết thúc không tính vào kỳ.");
  // One snapshot: all counts refer to the same database state and [start,end).
  return prisma.$transaction(async db => {
    const campaign = await db.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    const pageId = knowledgeScope();
    const extra = await campaignMetrics(db, campaignId, from, to, pageId);
    const period = { gte: from, lt: to };
    const page = { target: "FACEBOOK", pageId };
    const publication = { ...page, status: "PUBLISHED", externalPostId: { not: null } };
    const simulator = { target: "SIMULATOR" };
    // Unscheduled drafts are editorial activity. They cannot prove a publication.
    const editorial = { campaignId, OR: [{ schedule: null }, { schedule: page }] };
    const simulated = { campaignId, schedule: simulator };
    const [createdPosts, rejectedPosts, alerts, simulatorCreatedPosts, simulatorRejectedPosts,
      simulatorAlerts, publishedPosts, simulatorPublishedPosts, groups, schedules] = await Promise.all([
      db.post.count({ where: { ...editorial, createdAt: period } }),
      db.post.count({ where: { ...editorial, createdAt: period, status: "REJECTED" } }),
      db.alert.count({ where: { post: editorial, createdAt: period } }),
      db.post.count({ where: { ...simulated, createdAt: period } }),
      db.post.count({ where: { ...simulated, createdAt: period, status: "REJECTED" } }),
      db.alert.count({ where: { post: simulated, createdAt: period } }),
      db.post.count({ where: { campaignId, publishedAt: period, schedule: publication } }),
      db.post.count({ where: { campaignId, publishedAt: period, schedule: { ...simulator, status: "PUBLISHED" } } }),
      db.comment.groupBy({
        by: ["source", "analysisStatus", "sentiment"], _count: { _all: true },
        where: { createdAt: period, remoteDeleted: false, OR: [
          { source: "FACEBOOK", pageId, post: editorial },
          { source: "SIMULATOR", post: { campaignId, OR: [...editorial.OR, { schedule: simulator }] } },
        ] },
      }),
      db.postSchedule.findMany({ where: { ...publication, post: { campaignId } }, include: {
        metricSnapshots: { where: { capturedAt: period }, orderBy: { capturedAt: "desc" }, take: 1 },
      } }),
    ]);
    function totals(source) {
      let comments = 0, analyzed = 0, negative = 0;
      for (const row of groups) {
        if (row.source !== source) continue;
        comments += row._count._all;
        if (row.analysisStatus !== "DONE") continue;
        analyzed += row._count._all;
        if (["NEGATIVE", "CRISIS"].includes(row.sentiment)) negative += row._count._all;
      }
      return { comments, analyzed, negative, rate: analyzed ? Math.round(negative / analyzed * 10000) / 100 : null };
    }
    const real = totals("FACEBOOK"), demo = totals("SIMULATOR");
    const facebook = schedules.filter(s => s.metricSnapshots.length).map(s => ({ postId: s.postId, externalPostId: s.externalPostId, capturedAt: s.metricSnapshots[0].capturedAt.toISOString(), ...s.metricSnapshots[0].metrics }));
    return { campaign: { id: campaign.id, name: campaign.name }, period: { from: from.toISOString(), to: to.toISOString() }, capturedAt: new Date().toISOString(),
      pageId, sources: ["Post", "PostSchedule", "Comment", "Alert", "PrOutbox", "WorkflowJob", "VideoSchedule", "AdviceInbound", "ReplyDecision", "FacebookMetricSnapshot"],
      metrics: { createdPosts, rejectedPosts, alerts, publishedPosts,
        comments: real.comments, analyzedComments: real.analyzed, negativeComments: real.negative, negativeRate: real.rate,
        simulatorCreatedPosts, simulatorRejectedPosts, simulatorAlerts, simulatorPublishedPosts,
        simulatorComments: demo.comments, simulatorAnalyzedComments: demo.analyzed,
        simulatorNegativeComments: demo.negative, simulatorNegativeRate: demo.rate, ...extra },
      commentSources: { FACEBOOK: real.comments, SIMULATOR: demo.comments }, facebook,
      definitions: "Kỳ [từ, đến) theo giờ Việt Nam. createdPosts và rejectedPosts tính bài tạo trong kỳ chưa có lịch hoặc có lịch của Page. alerts là cảnh báo nội bộ trên các bài đó. Bài từ chối tính theo trạng thái hiện tại. publishedPosts chỉ tính bài có publishedAt trong kỳ, lịch đã đăng trên Page và mã bài Facebook. comments, analyzedComments, negativeComments và negativeRate chỉ tính bình luận FACEBOOK đúng Page. Các chỉ số có tiền tố simulator là dữ liệu giả lập, không cộng vào Facebook. Bình luận phân loại theo nguồn, kể cả bình luận giả lập trên bài thật. Mỗi tỷ lệ tiêu cực dùng số bình luận đã phân tích cùng nguồn, loại bình luận đã xóa. Facebook dùng ảnh chụp gần nhất trong kỳ với số liệu tích lũy. Chỉ số thiếu là null. PR tính theo ngày tạo yêu cầu. Video tính theo ngày tạo tác vụ và ngày hẹn đăng riêng, chỉ lấy kịch bản từ bài của chiến dịch, loại video nhập ngoài và giả lập. Tư vấn tính theo bình luận nhận trong kỳ, loại bình luận đã xóa và Messenger. Tỷ lệ gửi = đã gửi / số yêu cầu tư vấn. Trạng thái tại lúc chụp." };
  }, { isolationLevel: "RepeatableRead" });
}
export async function createWeeklyReports() {
  const now = new Date();
  // Monday 00:00 in Asia/Ho_Chi_Minh, converted back to UTC.
  const local = new Date(now.getTime()+7*3600000);
  local.setUTCHours(0,0,0,0); local.setUTCDate(local.getUTCDate() - (local.getUTCDay()+6)%7);
  const end = new Date(local.getTime()-7*3600000), start = new Date(end.getTime()-7*86400000);
  const campaigns = await prisma.campaign.findMany({ where: { posts: { some: {} } }, select: { id:true }, orderBy: { id:"asc" }, take:100 });
  const jobs=[];
  for (const c of campaigns) {
    const dedupeKey = `weekly:${c.id}:${start.toISOString()}`;
    if (await prisma.workflowArtifact.findUnique({where:{dedupeKey}})) continue;
    const input = await reportInput(c.id,start.toISOString(),end.toISOString());
    try { const created=await prisma.$transaction(db=>createArtifact(db,"report",input,{campaignId:c.id,dedupeKey})); jobs.push(created.job); }
    catch(e) { if(e.code!=="P2002") throw e; }
  }
  return jobs;
}
export const sourceRevision = publicationHash;
export function reportCsv(a) {
  const quote = value => '"' + String(value ?? "").replace(/^(?:[\t\r\n]|\s*[=+@-])/, "'$&").replaceAll('"', '""') + '"';
  const rows = [["Chiến dịch",a.input.campaign.name],["Từ (bao gồm)",a.input.period.from],["Đến (không bao gồm)",a.input.period.to],["Múi giờ","Asia/Ho_Chi_Minh"],["Thời điểm chụp",a.input.capturedAt],["Nguồn",a.input.sources?.join(", ")]];
  if (Object.hasOwn(a.input.metrics, "simulatorComments")) {
    rows.push(["Page khi chụp", a.input.pageId], ["Phạm vi", "Facebook và giả lập tách riêng"]);
  } else {
    rows.push(["Phạm vi", "Báo cáo cũ có thể gộp nhiều Page và dữ liệu giả lập"]);
  }
  rows.push(...Object.entries(a.input.metrics), ["Định nghĩa", a.input.definitions]);
  for (const [source, count] of Object.entries(a.input.commentSources || {})) rows.push([`Bình luận ${source}`, count]);
  for (const s of a.input.facebook || []) rows.push(["Facebook post", s.externalPostId], ["Thu thập", s.capturedAt], ["Reactions", s.reactions], ["Comments", s.comments], ["Shares", s.shares], ["Views", s.views]);
  return '\uFEFF'+rows.map(row=>row.map(quote).join(',')).join('\r\n');
}
