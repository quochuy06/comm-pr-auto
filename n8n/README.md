# 28 workflow cuối kỳ

Xem [sơ đồ, nhánh và hướng dẫn tích hợp](FINAL_INTEGRATION.md) cùng [biên bản từng workflow](FINAL_EVIDENCE.md). Chạy `node scripts/check-final-workflows.mjs` từ gốc để kiểm kê ngoại tuyến. 28 là số JSON trong kho mã. Số workflow hoạt động tùy cấu hình của môi trường.

## Tám luồng nền của bản v2

Bảng sau ghi nhận phiên bản v2 trước khi mở rộng. Số node và trigger hiện tại xem trong tệp JSON tương ứng.

| Thành viên | Workflow | Node | Trigger |
| --- | --- | ---: | --- |
| Hoàng | Tạo/kiểm tra văn bản PR | 17 | POST `generate-post` |
| Hoàng | Tạo/kiểm tra ảnh thực tế | 13 | POST `generate-image` |
| Huy | Lập kế hoạch chiến dịch | 17 | POST `plan-campaign` |
| Huy | Đăng theo lịch | 12 | Mỗi phút / POST `publish-due` |
| Bảo | Chuyển thể đa nền tảng | 17 | POST `repurpose-content` |
| Bảo | Báo cáo chiến dịch | 19 | POST `campaign-report` / thứ Hai 08:00 |
| Phúc | Phân tích/phản hồi cộng đồng | 18 | POST `analyze-comment` |
| Phúc | Xử lý khủng hoảng có bằng chứng | 18 | POST `handle-crisis` |

Tất cả webhook yêu cầu Header Auth `Comm PR Internal Token`. Không gọi trực tiếp từ trình duyệt. Backend tạo WorkflowJob và quyết định trạng thái nghiệp vụ. Chi tiết phân công/nhánh: [WORKFLOW_OWNERSHIP.md](WORKFLOW_OWNERSHIP.md).

## Sinh và cài đặt

- Dùng `node n8n/scripts/build-workflows.mjs` trong bản sao sạch để tạo lại JSON. So sánh kết quả kiểm kê trước và sau. Mọi thay đổi có chủ ý cần cập nhật generator, kiểm thử và bằng chứng tương ứng.
- [Trình cài cục bộ](scripts/install-local.py) yêu cầu instance đã có Content và cấu hình riêng. Script sao lưu SQLite, nhập, kích hoạt workflow và khởi động lại n8n. Chỉ dùng trên instance thử đã tách biệt lúc hàng đợi rảnh. HUY-WF07 cần `BACKUP_RUNNER_URL`. Không đưa khóa, thông tin đăng nhập hoặc lịch sử thực thi vào Git.
- Trên VPS, dùng [quy trình phát hành](../deploy/CICD.md) và [sao lưu](../deploy/BACKUP_RUNBOOK.md). Với Hybrid AI, theo [hướng dẫn vận hành](../backend/docs/hybrid-ai/HUY-AI06.md).

## Hợp đồng và chính sách của bản v2

- Content callback `/api/webhooks/content-text` lưu văn bản rồi tạo job ảnh trong transaction. Callback lặp không tạo thêm job ảnh; text job thành công không có nghĩa ảnh đã đạt.
- Image callback `/api/webhooks/content` giữ nguyên văn bản, gắn đánh giá với hash nội dung/bytes ảnh. IMAGE_ONLY/REVIEW_IMAGE gọi webhook ảnh riêng. Lỗi tải/vision là PARTIAL, không tự duyệt.
- Planning/Repurpose/Report callback `/api/workflow-internal/callback/:kind` lưu WorkflowArtifact và luôn chờ người duyệt. Thử lại giữ input snapshot; nếu nguồn chuyển thể đổi, cần tạo yêu cầu mới.
- Publisher lấy tối đa 50 lịch đến hạn. Backend transaction kiểm tra revision lịch, hash nội dung và trạng thái duyệt trước khi xuất bản lên feed mô phỏng. Hủy/sửa lịch làm request cũ vô hiệu. Lịch trễ quá 24 giờ cần người dùng đặt lại.
- Report snapshot số liệu từ database theo [from,to), không nhận số liệu AI bịa. Tuần tính từ thứ Hai 00:00 giờ Việt Nam. Unique key chống trùng báo cáo campaign/tuần; tối đa 100 chiến dịch có bài mỗi lượt. AI lỗi vẫn giữ số liệu để xem/xuất CSV/thử lại.
- Community job V2 yêu cầu issueType/urgency; khiếu nại, an toàn, pháp lý hoặc mức ưu tiên HIGH chuyển người duyệt. Crisis V2 yêu cầu evidenceIds nằm trong dữ liệu nguồn và các bước cần xác minh; không tự đăng thông cáo.
- Backend tuần tự gọi AI để hạn chế dồn request. Restart tiếp tục QUEUED, đánh dấu RUNNING thất bại để thử lại rõ ràng. Không tự lặp vô hạn khi hết quota.
- n8n có thể báo execution success khi đã gửi callback lỗi thành công. Xem WorkflowJob/Artifact trên web để biết kết quả nghiệp vụ.

## Kiểm thử bản v2

```bash
cd backend
RUN_DB_TESTS=true npm test
```

Test API/DB tạo fixture riêng, dọn sau kiểm tra, không gọi AI thật. Kiểm tra cấu trúc/code node, callback trùng/cũ, quyền, lịch đăng đồng thời, source revision, số liệu snapshot và kiểm tra ảnh.

Từ root, ứng dụng và n8n đang chạy:

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.local/browsers" node scripts/browser-smoke.mjs
PLAYWRIGHT_BROWSERS_PATH="$PWD/.local/browsers" node scripts/browser-business.mjs
LIVE_AI=true node scripts/workflow-v2-live.mjs
```

Lệnh cuối gọi dịch vụ AI/ảnh đang cấu hình, kiểm tra đủ tám workflow bằng fixture riêng rồi dọn; lưu kết quả ngoài Git ở `.local/workflow-v2/live-results.json`. Cần Pollinations key có quyền/hạn mức để xác nhận tạo ảnh; không dùng ảnh giả để báo PASS.
