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
  "ai/status": {
    provider: "ollama",
    allowCloud: false,
    timeoutMs: 15000,
    latencyMs: 100,
    models: ["bge-m3", "qwen3:4b-instruct"].map((name) => ({
      name,
      ready: true,
    })),
  },
  "ai/usage": {
    days: 7,
    from: createdAt,
    to: createdAt,
    totals: {
      calls: 2,
      succeeded: 1,
      failed: 1,
      fallbacks: 0,
      avgLatencyMs: 100,
      estimatedCostUsd: null,
    },
    models: [
      {
        provider: "ollama",
        model: "qwen3:4b-instruct",
        calls: 2,
        succeeded: 1,
        failed: 1,
        fallbacks: 0,
        avgLatencyMs: 100,
        estimatedCostUsd: null,
      },
    ],
    errors: [{ code: "LOCAL_TIMEOUT", count: 1 }],
    fallbackReasons: [],
  },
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
  const posted = [];
  const suggestion = "Dạ, bạn chờ mình kiểm tra yêu cầu nhé.";
  const updatedAt = "2026-12-25T05:00:01Z";
  let order = null;
  page.setDefaultTimeout(7000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const request = route.request();
    const { origin, pathname, searchParams } = new URL(request.url());
    if (origin !== base) return route.abort();
    if (
      order &&
      request.method() === "POST" &&
      [
        "/api/reply-decisions/order/suggest",
        "/api/reply-decisions/order/send",
      ].includes(pathname)
    ) {
      posted.push({ pathname, ...request.postDataJSON() });
      if (pathname.endsWith("/suggest")) {
        order = {
          ...order,
          replyText: suggestion,
          updatedAt,
          decision: "PENDING_APPROVAL",
          sourceSnapshot: {
            ...order.sourceSnapshot,
            ...(order.suggestionKind === "ACKNOWLEDGEMENT"
              ? { acknowledgement: "CHECK" }
              : { reviewDraft: "LISTEN" }),
          },
        };
      } else {
        order = {
          ...order,
          status: "APPROVED",
          sendStatus: order.channel === "COMMENT" ? "UNCERTAIN" : "SENT",
          replyText: request.postDataJSON().replyText,
        };
      }
      return route.fulfill({ json: { data: order } });
    }
    if (order && request.method() === "PATCH" && pathname === "/api/reply-decisions/order") {
      posted.push({ pathname, ...request.postDataJSON() });
      order = {
        ...order,
        replyText: request.postDataJSON().replyText,
        updatedAt: "2026-12-25T05:00:02Z",
      };
      return route.fulfill({ json: { data: order } });
    }
    if (request.method() !== "GET") return route.abort();
    if (order && pathname === "/api/reply-decisions")
      return route.fulfill({
        json: { data: order.status === "PENDING" ? [order] : [] },
      });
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

  order = {
    ...data["reply-decisions"][0],
    id: "order",
    channel: "MESSENGER",
    mode: "AUTO",
    inboundText: "Mình muốn đặt một ly cà phê sữa, quán giao giúp mình nhé.",
    reason: "RISK_REQUIRES_REVIEW",
    replyText: null,
    decision: "NEEDS_HUMAN",
    pageId,
    adviceKey: "inbound",
    suggestionKind: "ACKNOWLEDGEMENT",
    sourceSnapshot: {
      requestId: "inbound",
      pageId,
      classification: {
        intent: "PURCHASE",
        sentiment: "NEUTRAL",
        risk: "MEDIUM",
        sensitive: true,
      },
    },
  };
  await page.reload();
  await main.getByRole("button", { name: "Gợi ý bằng AI" }).click();
  await main.getByText(suggestion, { exact: true }).waitFor();
  assert.deepEqual(posted, [
    {
      pathname: "/api/reply-decisions/order/suggest",
      expectedUpdatedAt: createdAt,
    },
  ]);
  const sendNow = main.getByRole("button", { name: "Gửi ngay" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await sendNow.click();
  assert.equal(posted.length, 1);
  let finalText = suggestion;
  if (width <= 640) {
    await main.getByRole("button", { name: "Sửa phản hồi" }).click();
    assert.equal(await draft.inputValue(), suggestion);
    finalText = "Bạn chờ mình kiểm tra khả năng giao hàng nhé.";
    await draft.fill(finalText);
  }
  await verify();
  let confirmation;
  page.once("dialog", (dialog) => {
    confirmation = dialog.message();
    return dialog.accept();
  });
  await sendNow.click();
  await main.getByText("Đã gửi tin nhắn qua Messenger.").waitFor();
  assert.ok(
    confirmation.includes("Messenger") && confirmation.includes(finalText),
  );
  assert.equal(posted.length, 2);
  assert.deepEqual(posted[1], {
    pathname: "/api/reply-decisions/order/send",
    expectedUpdatedAt: updatedAt,
    replyText: finalText,
    confirmSend: true,
  });
  order = {
    ...order,
    status: "PENDING",
    channel: "COMMENT",
    sendStatus: null,
    reason: "MODE_REQUIRES_REVIEW",
    sourceSnapshot: { pageId, requestId: "inbound" },
    suggestionKind: "KNOWLEDGE",
  };
  await page.reload();
  page.once("dialog", (dialog) => {
    confirmation = dialog.message();
    return dialog.accept();
  });
  await sendNow.click();
  await main.getByText(/Chưa xác nhận được kết quả/).waitFor();
  assert.match(confirmation, /công khai.*Facebook/);
  assert.doesNotMatch(await main.innerText(), /Đã gửi phản hồi/);
  assert.equal(posted.length, 3);

  order = {
    ...order,
    channel: "MESSENGER",
    status: "PENDING",
    sendStatus: null,
    suggestionKind: null,
    deliveryBlock: "Đã hết thời hạn trả lời 24 giờ trên Messenger.",
  };
  await page.reload();
  await main.getByText(order.deliveryBlock).waitFor();
  assert.equal(await sendNow.count(), 0);
  assert.equal(await main.getByRole("button", { name: /Gợi ý/ }).count(), 0);

  // Expiry affects delivery independently of draft availability.
  const suggest = main.getByRole("button", { name: "Gợi ý bằng AI" });
  const edit = main.getByRole("button", { name: "Sửa phản hồi" });
  order = {
    ...order,
    updatedAt: createdAt,
    suggestionKind: "REVIEW",
    reason: "AI_NOT_PASSED",
    decision: "NEEDS_HUMAN",
    replyText: null,
  };
  await page.reload();
  await main.getByText(order.deliveryBlock).waitFor();
  await suggest.click();
  await main.getByText(suggestion, { exact: true }).waitFor();
  assert.equal(await sendNow.count(), 0);
  await edit.click();
  await draft.fill("Mình sẽ kiểm tra lại nhé.");
  assert.equal(await sendNow.count(), 0);
  await main.getByRole("button", { name: "Lưu nháp" }).click();
  await main.getByText("Mình sẽ kiểm tra lại nhé.", { exact: true }).waitFor();
  assert.equal(await sendNow.count(), 0);
  assert.deepEqual(posted.slice(3), [
    { pathname: "/api/reply-decisions/order/suggest", expectedUpdatedAt: createdAt },
    { pathname: "/api/reply-decisions/order", expectedUpdatedAt: updatedAt,
      replyText: "Mình sẽ kiểm tra lại nhé." },
  ]);
  await verify();

  order = {
    ...order,
    inboundText: "Mình có phản ánh.",
    updatedAt: createdAt,
    deliveryBlock: null,
    decision: "NEEDS_HUMAN",
    replyText: null,
    reason: "RISK_REQUIRES_REVIEW",
    sourceSnapshot: {
      pageId, requestId: "inbound",
      classification: { intent: "COMPLAINT", risk: "HIGH", sentiment: "CRISIS" },
    },
  };
  await page.reload();
  await main.getByText(/Có dấu hiệu khiếu nại/).waitFor();
  assert.equal(await sendNow.count(), 0);
  await suggest.click();
  await main.getByText(suggestion, { exact: true }).waitFor();
  assert.equal(posted.length, 6);
  let reviewedText = suggestion;
  if (width <= 640) {
    await edit.click();
    reviewedText = "Cảm ơn bạn đã phản ánh, mình xin phép kiểm tra lại ngay.";
    await draft.fill(reviewedText);
  }
  await verify();
  page.once("dialog", (dialog) => {
    confirmation = dialog.message();
    return dialog.accept();
  });
  await sendNow.click();
  await main.getByText("Đã gửi tin nhắn qua Messenger.").waitFor();
  assert.match(confirmation, /khiếu nại/);
  assert.ok(confirmation.includes("Messenger") && confirmation.includes(reviewedText));
  assert.equal(posted.length, 7);
  assert.deepEqual(posted[6], {
    pathname: "/api/reply-decisions/order/send",
    expectedUpdatedAt: updatedAt,
    replyText: reviewedText,
    confirmSend: true,
  });
  await page.goto(base + "/settings/ai");
  await main.getByText("Quá thời gian chờ phản hồi").waitFor();
  await main.getByText("Chi tiết theo mô hình").click();
  assert.doesNotMatch(
    await main.innerText(),
    /máy cá nhân|LOCAL_TIMEOUT|ollama|qwen3/i,
  );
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
