# HUY-INT01 · Bằng chứng nghiệm thu Hybrid AI và 28 workflow

Đợt bàn giao 24/12 được thực hiện sớm ngày 22/12/2026. Bản tích hợp dựa trên `d2fb3ce`. Xem [sơ đồ và cách chạy lại](FINAL_INTEGRATION.md). Hai lượt trên VPS dùng bản đang triển khai. Bộ câu hỏi, kiểm tra giao diện và hồi quy dùng mã mới trong môi trường riêng.

## Kết quả lần này

| Hạng mục | Đã xác nhận | Phạm vi |
|---|---|---|
| [Hai yêu cầu đến gần nhau](../backend/docs/hybrid-ai/HUY-AI05.md) | HOANG-WF05 trên VPS, execution 564035 và 564036, cách nhau 25 ms, hoàn tất sau 2.892 và 4.139 ms. Cả hai trích đúng nguồn. | n8n, PostgreSQL, SSH và Ollama thật. Dữ liệu thử nội bộ, đã dọn job và FAQ. |
| [Phục hồi](../backend/docs/hybrid-ai/HUY-AI06.md) | 2 model sẵn sàng → LOCAL_UNAVAILABLE → 2 model sẵn sàng. Cloud tắt. | Thay socket trong tiến trình thử trên backend VPS, không ngắt đường hầm. |
| [Bộ câu hỏi](../backend/docs/hybrid-ai/HOANG-AI06.md) | Từ 22/24 lên 24/24, đúng 12/12 nguồn và 12/12 ca chuyển duyệt. P95 3.142 ms. | PostgreSQL có pgvector và Ollama thật. Một số câu bị chặn trước khi gọi model. Chưa có đối chứng Gemini thật. |
| [Hai kênh](../backend/docs/hybrid-ai/PHUC-AI07.md) | 34/34. Hai ca AUTO hợp lệ gọi bộ gửi một lần mỗi ca, 32 ca còn lại không gọi gửi. | PostgreSQL riêng, kết quả model và giao tiếp Meta giả lập. Không đăng nội dung công khai. |
| [Vai trò và giao diện](../frontend/docs/BAO-AI06.md) | 6/6 tổ hợp Chromium, 7 ảnh. [Sáu góp ý](../frontend/docs/BAO-QA01.md) có 20 ca backend trên bản tích hợp và 4 ca kiểm tra kịch bản. | Next.js, Express, PostgreSQL riêng, dữ liệu giả lập. Chưa nghiệm thu sinh MP4 thật. |
| Hồi quy | Backend đạt 256 ca theo cấu hình CI, ca Ollama chạy riêng cũng đạt. Đạt 23 kiểm thử triển khai, 5 frontend, lint, TypeScript, build 23 trang. | Không cộng lặp các ca con vào tổng. Lần đầu bộ cũ kỳ vọng câu có chỉ dẫn rủi ro vẫn được soạn. Đã tách kiểm tra chuyển duyệt trước truy xuất và từ chối callback giả. |
| [Kiểm kê ngoại tuyến](../scripts/check-final-workflows.mjs) | 28 ID, 28 JSON, 343 node, 22 webhook Header Auth, 16 trigger theo lịch. SHA-256 từng JSON giữ nguyên sau khi tạo lại. | [8 kiểm thử](../scripts/check-final-workflows.test.mjs) gồm các ca sai liên kết, tên node, xác thực, ID và tài liệu. Không suy ra số workflow đang bật trên VPS. |

## Những workflow thay đổi kể từ bản nền ngày 19/12

So với Git `197858d` có 7 tệp JSON khác. Bản thử ngày 19/12 đã chứa thay đổi cục bộ của Bảo nên khi đối chiếu SHA-256 với biên bản bên dưới, **22/28 tệp trùng khớp**. Trong 6 tệp còn lại có BAO-WF02 và 5 workflow Hybrid AI. Bản đồ ID triển khai giữ nguyên. Không có thay đổi JSON giữa `d2fb3ce` và bản bàn giao lần này.

| Workflow | Bằng chứng đã đối chiếu | Kết luận |
|---|---|---|
| BAO-WF01 | A-3 bên dưới, [kiểm tra bản nháp](../backend/test/repurpose-review.test.js) | JSON trùng bộ thử cũ. Thay đổi quy tắc giọng thương hiệu làm bản nháp cũ hết hiệu lực. |
| BAO-WF02 | A-4 thuộc bản trước. Tệp mới chỉ đổi mã node 04. Chạy ngoại tuyến đủ 11 Code node với phản hồi mô phỏng, 8/8 kiểm tra đạt. [Thử tách nguồn](../backend/test/campaign-report-sources.test.js) | Giữ riêng 3 bình luận Facebook và 2 mô phỏng, `replyRate=null` khi mẫu số bằng 0, đề xuất thiếu căn cứ phải qua người duyệt. Chưa chạy lại JSON này trên n8n trong đợt bàn giao. |
| PHUC-WF01 | 1, 36 | Nhánh tư vấn 9/27 node |
| PHUC-WF03 | 2, 37 | Messenger, 9/9 node trong bản thử |
| PHUC-WF04 | 3, 8, 38, 43 | Luật và định tuyến, 9/9 node |
| PHUC-WF05 | 4, 9, 14, 39, 44, 49 | Cổng duyệt, 9/9 node |
| HOANG-WF05 | 5, 10, 19, 24, 25, 30, 31, 40, 45 | Soạn và kiểm tra trích dẫn, 14/14 node. Cùng yêu cầu ở lượt 19 và 30 chỉ soạn một lần. |

Năm hàng cuối dùng [đợt tích hợp trước](../backend/docs/hybrid-ai/HUY-AI04.md) với n8n 2.50.9 trên Docker riêng ở VPS, PostgreSQL thử và Ollama trên laptop. Đã so tệp nguồn và bản nhập thử sau khi gán ID, đổi URL backend nội bộ, bật lưu lịch sử và giới hạn PHUC-WF01 ở nhánh tư vấn. Số node là kích thước bản nhập. Mỗi lượt chỉ đi theo nhánh được chọn. Tổng cộng 23 execution thành công, sáu quyết định SEMI_AUTO gồm bốn PENDING_APPROVAL và hai NEEDS_HUMAN. Không có ứng viên gửi, bình luận hoặc tin nhắn được gửi. Các ID này chỉ có ý nghĩa trong instance thử.

---

## Biên bản lưu ngày 19/12/2026

Bản nền `197858d` cùng thay đổi cục bộ. PostgreSQL 18.6, n8n 2.35.7 và Next.js 16.5.1. Kiểm tra 28 ID, 22 webhook, cấu trúc và khả năng đi từ trigger đến từng node. Bộ hồi quy đạt 149/149 backend và 23/23 triển khai. Lint, TypeScript và build đạt. Chromium thực hiện 66 lượt mở trang trên 3 vai trò và 2 kích thước. [Kịch bản giao diện](../frontend/docs/BAO-QA01.md).

### Cách đọc kết quả

- A là n8n riêng nối tới backend thử nghiệm. Hai yêu cầu do EDITOR thao tác trong trình duyệt, Gemini trả dữ liệu mô phỏng. Backend nhận callback và ghi PostgreSQL. CSV được tải qua giao diện.
- B là n8n riêng cho 26 workflow còn lại. Đích HTTP được thay bằng máy chủ mô phỏng, dùng dữ liệu mẫu. Không có kết nối Meta, Gemini, dịch vụ sinh video hay kho sao lưu thật. Tắt lịch, kích hoạt qua webhook thử, thay trigger thủ công bằng webhook đối với luồng không có webhook. Xác thực của bản sao thử được tách khỏi credential production.
- Cột lượt chạy là mã phiên cục bộ và ID execution. Từng dòng có trạng thái n8n `success` sau khi đối chiếu node cuối. Khi cố ý tạo lỗi, đầu ra nghiệp vụ có thể là `FAILED`. Ca hàng đợi trống chỉ chứng minh luồng dừng đúng chỗ. Các tệp kiểm thử bổ sung bao phủ nhánh khác và không phải biên nhận gửi thật.
- Bảng dưới chỉ ghi lần cuối của mỗi ca. Lần dựng đầu đổi sai chế độ trả lời webhook đã bị loại và chạy lại theo cấu hình gốc. Ca ảnh dùng lại dữ liệu mô phỏng đúng hợp đồng sau khi sửa phản hồi thiếu mã tác vụ.
- Xem [sơ đồ và hướng dẫn vận hành](FINAL_INTEGRATION.md). Không dùng biên bản này để khẳng định sinh MP4 thật từ API trả phí, hoặc xác nhận toàn bộ 28 luồng đã chạy mọi nhánh trên VPS.

### HOANG

| Workflow | ID triển khai | Lượt chạy | Ca thử | Node cuối | Kiểm thử liên quan |
| --- | --- | --- | --- | --- | --- |
| [HOANG-WF01](workflows/hoang-01-content.json) | `commPRContent01` | B-1 | AI trả lỗi hạn mức, callback từ chối nội dung | 17 Respond to caller | [hoang-quality](../backend/test/hoang-quality.test.js) |
| [HOANG-WF02](workflows/hoang-02-image.json) | `commPRImage01` | B-27 | Ảnh tải lỗi, giữ văn bản, bỏ qua vision | 17 Respond to caller | [image-review](../backend/test/image-review.test.js) |
| [HOANG-WF03](workflows/hoang-03-document-ingest.json) | `commPRIngest01` | B-3 | Metadata tài liệu lỗi, trả FAILED | 19 Persist contract callback | [knowledge-workflows](../backend/test/knowledge-workflows.test.js) |
| [HOANG-WF04](workflows/hoang-04-knowledge-check.json) | `commPRCheck01` | B-4 | Dữ liệu bản nháp lỗi, trả FAILED | 20 Persist contract callback | [hoang-quality](../backend/test/hoang-quality.test.js) |
| [HOANG-WF05](workflows/hoang-05-answer-draft.json) | `commPRAnswer01` | B-5 | Dịch vụ tra nguồn lỗi, không soạn đáp án | 22 Persist contract callback | [hoang-quality](../backend/test/hoang-quality.test.js) |
| [HOANG-WF06](workflows/hoang-06-video-script.json) | `commPRVideoScript01` | B-6 | Không tải được bài gốc, không tạo kịch bản | 17 Persist contract callback | [video-scripts](../backend/test/video-scripts.test.js) |
| [HOANG-WF07](workflows/hoang-07-video-generation.json) | `commPRVideoGenerate07` | B-7 | Không có tác vụ đến hạn, không gọi nhà cung cấp | 04 Validate jobs and requested actions | [video-jobs](../backend/test/video-jobs.test.js) |

### HUY

| Workflow | ID triển khai | Lượt chạy | Ca thử | Node cuối | Kiểm thử liên quan |
| --- | --- | --- | --- | --- | --- |
| [HUY-WF01](workflows/huy-01-planning.json) | `commPRPlanning01` | B-8 | AI lỗi, không tạo kế hoạch đã duyệt | 17 Respond to caller | [expansion-api](../backend/test/expansion-api.test.js) |
| [HUY-WF02](workflows/huy-02-publishing.json) | `commPRPublish01` | B-9 | Lịch trống, ghi tổng kết | 12 Record execution summary | [scheduling](../backend/test/scheduling.test.js) |
| [HUY-WF03](workflows/huy-03-video-publishing.json) | `commPRPublishVid03` | B-10 | Không có lịch video đến hạn | 04 Validate schedule references and actions | [video-publishing](../backend/test/video-publishing.test.js) |
| [HUY-WF04](workflows/huy-04-pr-delivery.json) | `commPRComment04` | B-11 | Không có yêu cầu PR chờ gửi | 04 Select job IDs | [pr-delivery](../backend/test/pr-delivery.test.js) |
| [HUY-WF05](workflows/huy-05-page-health.json) | `commPRPageHealth05` | B-12 | Thiếu quyền Messenger, trả PERMISSION_REQUIRED | 05 Record status and deduplicate alerts | [page-health](../backend/test/page-health.test.js) |
| [HUY-WF06](workflows/huy-06-reconciliation.json) | `commPRReconcile06` | B-13 | Không có lượt gửi cần đối soát | 04 Validate delivery references | [g3-reporting](../backend/test/g3-reporting.test.js) |
| [HUY-WF07](workflows/huy-07-backup.json) | `commPRBackup07` | B-14 | Manifest mẫu đủ ba tệp và checksum, đi nhánh VERIFIED | 11 Record verified backup | [backup-workflow](../backend/test/backup-workflow.test.js) |

### BAO

| Workflow | ID triển khai | Lượt chạy | Ca thử | Node cuối | Kiểm thử liên quan |
| --- | --- | --- | --- | --- | --- |
| [BAO-WF01](workflows/bao-01-repurpose.json) | `commPRRepurpose01` | A-3 | Tạo ba phiên bản từ bài có một FAQ, lưu chờ duyệt | 17 Respond to caller | [campaign-insights](../backend/test/campaign-insights.test.js) |
| [BAO-WF02](workflows/bao-02-report.json) | `commPRReport01` | A-4 | Báo cáo kỳ trống, nhận xét chờ duyệt, CSV thiếu mẫu số | 17 Respond to caller | [campaign-insights](../backend/test/campaign-insights.test.js) |
| [BAO-WF03](workflows/bao-03-facebook-metrics.json) | `commPRMetrics03` | B-15 | Không có bài cần cập nhật số liệu | 04 Validate publication IDs | [g3](../backend/test/g3.test.js) |
| [BAO-WF04](workflows/bao-04-reply-effectiveness.json) | `commPRReplyMetrics04` | B-16 | Tổng hợp kỳ trống, trả kết quả qua callback | 04 Save report | [reply-effectiveness](../backend/test/reply-effectiveness.test.js) |
| [BAO-WF05](workflows/bao-05-knowledge-gaps.json) | `commPRGaps05` | B-17 | Không có nhóm nguyên nhân, trả báo cáo trống | 04 Save report and draft suggestions | [g3-reporting](../backend/test/g3-reporting.test.js) |
| [BAO-WF06](workflows/bao-06-video-effectiveness.json) | `commPRVideoMetrics06` | B-18 | Không có tác vụ hoặc lịch trong kỳ, trả báo cáo | 06 Save verified report | [video-effectiveness](../backend/test/video-effectiveness.test.js) |
| [BAO-WF07](workflows/bao-07-work-digest.json) | `commPRWorkDigest07` | B-19 | Bản tin mẫu có công việc quá hạn và bài chờ duyệt | 05 Save dashboard digest | [work-digest](../backend/test/work-digest.test.js) |

### PHUC

| Workflow | ID triển khai | Lượt chạy | Ca thử | Node cuối | Kiểm thử liên quan |
| --- | --- | --- | --- | --- | --- |
| [PHUC-WF01](workflows/phuc-01-community.json) | `commPRCommunity1` | B-20 | AI lỗi khi phân tích bình luận, callback lỗi | 17 Respond to caller | [reply-advice](../backend/test/reply-advice.test.js) |
| [PHUC-WF02](workflows/phuc-02-crisis.json) | `commPRCrisis01` | B-21 | AI lỗi, không tạo thông cáo tự duyệt | 17 Respond to caller | [crisis-qa](../backend/test/crisis-qa.test.js) |
| [PHUC-WF03](workflows/phuc-03-messenger.json) | `commPRAdvice03` | B-22 | Hộp thư không có yêu cầu mới | Validate and split candidate IDs | [facebook-automation](../backend/test/facebook-automation.test.js) |
| [PHUC-WF04](workflows/phuc-04-rules.json) | `commPRAdvice04` | B-23 | Không có yêu cầu cần xét luật | Validate and split candidate IDs | [keyword-rules](../backend/test/keyword-rules.test.js) |
| [PHUC-WF05](workflows/phuc-05-review.json) | `commPRAdvice05` | B-24 | Không có quyết định cần xét duyệt | Validate and split candidate IDs | [reply-decisions](../backend/test/reply-decisions.test.js) |
| [PHUC-WF06](workflows/phuc-06-send.json) | `commPRAdvice06` | B-25 | Không có phản hồi sẵn sàng gửi | Validate and split candidate IDs | [reply-advice](../backend/test/reply-advice.test.js) |
| [PHUC-WF07](workflows/phuc-07-sla.json) | `commPRAdvice07` | B-26 | Không có yêu cầu quá hạn | Validate and split candidate IDs | [reply-advice](../backend/test/reply-advice.test.js) |
