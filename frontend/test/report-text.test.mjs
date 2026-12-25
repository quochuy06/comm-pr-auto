import test from "node:test";
import assert from "node:assert/strict";
import {
  campaignActivity,
  periodText,
  reportText,
} from "../src/app/insights/report-text.ts";

const week = {
  from: "2026-12-13T17:00:00.000Z",
  to: "2026-12-20T17:00:00.000Z",
};
test("a quiet period requires measured zero counts and tolerates undefined rates", () => {
  const metrics = {
    createdPosts: 0,
    publishedPosts: 0,
    comments: 0,
    alerts: 0,
    replyTotal: 0,
    replyRate: null,
  };
  const { quiet, active, other } = campaignActivity(metrics);
  assert.equal(quiet, true);
  assert.deepEqual(active, []);
  assert.deepEqual(
    other.map(([name]) => name),
    ["Tư vấn qua bình luận"],
  );
  assert.equal(campaignActivity({}).quiet, false);
  assert.equal(campaignActivity({ ...metrics, comments: null }).quiet, false);
  assert.equal(campaignActivity({ ...metrics, videoJobs: null }).quiet, false);
});
test("activity in secondary metrics remains visible even when main counts are zero", () => {
  const { quiet, active, other } = campaignActivity({
    createdPosts: 0,
    publishedPosts: 0,
    comments: 0,
    alerts: 0,
    replyTotal: 0,
    videoJobs: 1,
    simulatorComments: 2,
  });
  assert.equal(quiet, false);
  assert.deepEqual(
    active.map(([name]) => name),
    ["Video từ bài viết", "Dữ liệu giả lập"],
  );
  assert.deepEqual(
    other.map(([name]) => name),
    ["Tư vấn qua bình luận"],
  );
});
test("list labels include only whole days in Vietnam, details keep the exclusive end", () => {
  assert.equal(periodText(week), "14/12/2026 – 20/12/2026");
  assert.equal(
    periodText(week, true),
    "00:00 14/12/2026 đến trước 00:00 21/12/2026",
  );
  assert.equal(
    periodText({ ...week, to: "2026-12-14T17:00:00Z" }),
    "14/12/2026",
  );
  assert.match(
    periodText({ ...week, to: "2026-12-14T17:02:00Z" }),
    /đến trước 00:02/,
  );
});
test("only a matching pair of UTC report boundaries is rendered in local time", () => {
  for (const range of [
    "13/12/2026 đến 20/12/2026",
    "13-12-2026 đến 20-12-2026",
    "2026-12-13 đến 2026-12-20",
    week.from + " đến " + week.to,
  ]) {
    assert.equal(
      reportText("Trong kỳ từ " + range, week),
      "Trong kỳ từ 14/12/2026 đến 20/12/2026",
    );
  }
  const note = "Quà tặng từ 13/12/2026 đến 18/12/2026";
  assert.equal(reportText(note, week), note);
  for (const unchanged of [
    "Quà tặng từ 13/12/2026 đến 20/12/2026",
    "Trong kỳ từ 2026-12-13 đến 2026-12-20T17:00:00.000Z",
    "Trong kỳ từ 13/12/2026 đến 20/12/2026 08:15",
  ])
    assert.equal(reportText(unchanged, week), unchanged);
});
test("report labels distinguish missing metrics, measured zero and simulated activity", () => {
  assert.equal(
    reportText(
      "Bình luận FACEBOOK (comments) bằng 0, tỷ lệ tiêu cực (negativeRate) là null.",
    ),
    "Bình luận Facebook bằng 0, tỷ lệ tiêu cực chưa có số liệu.",
  );
  assert.equal(
    reportText("simulatorComments, shares, reach, publishedAt và capturedAt"),
    "giả lập · bình luận, lượt chia sẻ, lượt tiếp cận, thời điểm đăng và thời điểm ghi nhận",
  );
  assert.equal(
    reportText("Chỉ số (replySent, replyTotal) là 0 hoặc null."),
    "Chỉ số (đã gửi, yêu cầu tư vấn) là 0 hoặc chưa có số liệu.",
  );
});
