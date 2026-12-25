// Run against a local frontend with the same Playwright installation as browser-smoke.mjs.
// All API traffic is mocked. No accounts, database, or external services are required.
import assert from "node:assert/strict";
import { chromium } from "../.local/browser-tools/node_modules/playwright/index.mjs";

const base = "http://127.0.0.1:" + (process.env.FRONTEND_PORT || 3000);
const createdAt = "2026-12-25T05:00:00Z";
const filename = "Hiên-Cà-Phê-menu-và-dịch-vụ-20261224.txt";
const pageId = "1447851201736754";
const posts = ["Bàn cạnh cửa sổ", "Cà phê mùa đông"].map((headline, index) => ({
  id: String(index),
  topic: "Bài Facebook đồng bộ từ Page",
  headline,
  createdAt,
  content: "Nội dung ".repeat(120),
  platform: "Facebook",
  status: "APPROVED",
  imageReviewStatus: "NOT_REVIEWED",
}));
const data = {
  "auth/me": { id: "user", name: "Người kiểm thử", role: "ADMIN" },
  "facebook/connection": { connected: true, pageName: "Hiên Cà Phê", pageId },
  "facebook/connection/status": { status: "OK", checkedAt: createdAt },
  "pr/config": { mode: "OFF" },
  posts,
  "posts/1": {
    ...posts[1],
    status: "PUBLISHED",
    schedule: {
      target: "FACEBOOK",
      metricSnapshots: [
        {
          capturedAt: createdAt,
          metrics: {
            reactions: 0,
            comments: 3,
            shares: null,
            views: 21,
            note: "post_media_view",
          },
        },
      ],
    },
  },
  "keyword-rules": Array.from({ length: 13 }, (_, index) => ({
    id: String(index),
    keywordRaw: "Đồ uống " + index,
    channel: index % 2 ? "COMMENT" : "MESSENGER",
    matchType: "WORD",
    priority: 1,
    active: true,
  })),
  "knowledge/documents": { items: [] },
  "reply-decisions": [
    {
      id: "sample",
      status: "PENDING",
      channel: "COMMENT",
      decision: "PENDING_APPROVAL",
      mode: "SEMI_AUTO",
      inboundText: "Quán mở lúc nào?",
      replyText: "Buổi sáng",
      createdAt,
      updatedAt: createdAt,
    },
  ],
  dashboard: {
    posts: 2,
    comments: 0,
    campaigns: 0,
    alerts: 0,
    pending: 0,
    trend: [],
    sentiments: [],
    jobs: [],
    audits: [
      {
        id: "log",
        createdAt,
        actor: "SYSTEM",
        action: "FACEBOOK_REPLY_SENT",
        detail: pageId + "_1234567890",
      },
    ],
  },
  "dashboard/work-digest": { capturedAt: createdAt, groups: [] },
  documents: [
    {
      documentId: "document",
      title: filename,
      versions: [{ createdAt, version: 1 }],
      sourceFile: {
        filename,
        sizeBytes: 1024,
        mimeType: "text/plain",
        extractionStatus: "OK",
      },
    },
  ],
  "knowledge/embeddings": { items: [] },
  artifacts: Array.from({ length: 13 }, (_, index) => ({
    id: "report-" + index,
    createdAt,
    kind: "report",
    status: "PENDING_APPROVAL",
    campaign: { name: "Chiến dịch " + index },
    input: {
      period: { from: "2026-12-01T00:00:00Z", to: createdAt },
      metrics: { createdPosts: 1 },
    },
    result: { summary: "Nhận xét số " + index },
  })),
};

async function check(browser, width) {
  const page = await browser.newPage({
    viewport: { width, height: 850 },
    serviceWorkers: "block",
  });
  const errors = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const request = route.request();
    const { origin, pathname, searchParams } = new URL(request.url());
    if (origin !== base || request.method() !== "GET") return route.abort();
    if (!pathname.startsWith("/api/")) return route.continue();
    if (
      pathname === "/api/reply-decisions" &&
      searchParams.get("status") === "APPROVED"
    ) {
      return route.fulfill({ json: { data: [] } });
    }
    return route.fulfill({ json: { data: data[pathname.slice(5)] ?? [] } });
  });

  const main = page.getByRole("main");
  const verify = async () => {
    assert.doesNotMatch(
      await main.innerText(),
      /post_media_view|FACEBOOK_REPLY_SENT|SYSTEM|1447851201736754|20261224|Hiên-Cà|text\/plain|\.txt/i,
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
      0,
    );
  };
  await page.goto(base + "/");
  await main
    .getByText("Đã gửi phản hồi trên Facebook", { exact: true })
    .waitFor();
  await verify();
  await page.goto(base + "/knowledge/documents");
  for (const query of ["hien ca phe", filename]) {
    await main.getByLabel("Tìm tài liệu").fill(query);
    await main
      .getByText("Hiên Cà Phê menu và dịch vụ", { exact: true })
      .waitFor();
    await verify();
  }

  await page.goto(base + "/studio");
  const picker = main.getByRole("combobox", { name: "Bài viết", exact: true });
  await picker.fill("ca phe mua dong");
  const list = main.getByRole("listbox", { name: "Bài viết" });
  await list.getByRole("option").waitFor();
  assert.ok(
    (await list.boundingBox()).width <= (await picker.boundingBox()).width + 1,
  );
  await picker.press("Enter");
  await main.getByRole("heading", { name: "Cà phê mùa đông" }).waitFor();
  await verify();

  const stats = main.getByRole("region", { name: "Thống kê Facebook" });
  assert.deepEqual(await stats.locator("dd").allTextContents(), [
    "0",
    "3",
    "—",
    "21",
  ]);
  await main.getByRole("button", { name: "Xem toàn bộ nội dung" }).click();
  await main.getByRole("button", { name: "Thu gọn nội dung" }).click();
  await page.goto(base + "/settings/automation#rules");
  const search = main.getByLabel("Tìm từ khóa hoặc tên nguồn");
  await search.waitFor();
  assert.equal(await main.locator("article").count(), 10);
  await main.getByRole("button", { name: "Trang sau" }).click();
  assert.equal(await main.locator("article").count(), 3);
  await search.fill("do uong");
  await main.getByLabel("Lọc luật theo kênh").selectOption("COMMENT");
  assert.equal(await main.locator("article").count(), 6);
  await verify();
  await page.goto(base + "/replies");
  const filter = main.locator("#filter-status");
  await main.getByRole("button", { name: "Sửa phản hồi" }).click();
  assert.equal(await filter.inputValue(), "PENDING");
  const draft = main.locator('textarea[name="replyText"]');
  await draft.fill("Bản nháp chưa gửi");
  await filter.selectOption("APPROVED");
  await draft.waitFor({ state: "detached" });
  await filter.selectOption("PENDING");
  await draft.waitFor();
  assert.equal(await draft.inputValue(), "Bản nháp chưa gửi");
  await verify();

  await page.goto(base + "/planning");
  await main.getByText("Hiên Cà Phê", { exact: true }).waitFor();
  await verify();

  await page.goto(base + "/insights");
  const entries = main.getByRole("button", { name: /Chiến dịch \d/ });
  await entries.first().waitFor();
  assert.equal(await entries.count(), 6);
  if (width <= 640) {
    const arrow = await entries.first().locator("svg").boundingBox();
    const status = await entries.first().locator(".badge").boundingBox();
    assert.ok(arrow.y + arrow.height <= status.y);
  }
  assert.equal(await main.getByText(/Nhận xét số/).count(), 0);
  await main.getByRole("button", { name: "Trang sau" }).click();
  await entries.first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Nhận xét số 6", { exact: true }).waitFor();
  assert.equal(
    await dialog.getByRole("link", { name: /CSV/ }).getAttribute("href"),
    "/api/artifacts/report-6/csv",
  );
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await verify();
  assert.deepEqual(errors, []);
  await page.close();
  console.log("UI checks passed at", width);
}
const browser = await chromium.launch();
try {
  for (const width of [390, 1440]) await check(browser, width);
} finally {
  await browser.close();
}
