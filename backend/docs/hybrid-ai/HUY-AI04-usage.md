# Thống kê Hybrid AI

Trang trạng thái dùng `GET /api/ai/usage?days=7` sau đăng nhập. Chọn 1, 7 hoặc 30 ngày gần nhất. Mặc định 7 ngày. `from` tính cả mốc đầu, `to` loại trừ mốc cuối. Đây là số liệu chung của hệ thống, không có nội dung khách hay định danh trong API.

- Mỗi lần thử tạo vector, phân loại hoặc trả lời được ghi một lần ở lớp gọi model. Một lô vector tính một lượt. Kiểm tra trạng thái, chặn trước khi gọi, đọc lại kết quả và callback lặp không tăng số lượt.
- Khi local lỗi và Gemini dự phòng thành công, tổng cộng có hai lượt, một lỗi, một thành công và một lượt dự phòng. Nếu Gemini cũng lỗi, có hai lỗi và một lượt dự phòng. Lỗi gồm cả từ chối vì bận và mất kết nối. Lượt thành công chỉ xác nhận phản hồi của dịch vụ AI qua bộ phân tích định dạng. Các bước xét nguồn và quyết định duyệt vẫn độc lập.
- `totals` và từng hàng `models` tính trung bình thời gian theo số lượt, kể cả lỗi và thời gian đợi. Lượt thất bại dùng model đã yêu cầu khi không nhận được tên model thực tế. `errors` và `fallbackReasons` tách mã lỗi khỏi nguyên nhân chuyển dự phòng.
- Mỗi lần thử ghi một mục `HYBRID_AI_ATTEMPT` trong AuditLog, tách khỏi danh sách hoạt động nghiệp vụ. Chỉ có số liệu kể từ khi cài bản này. Không suy đoán lượt gọi cũ từ callback. Nếu ghi thất bại, backend cảnh báo và giữ nguyên quyết định xử lý. Khi đối chiếu, dùng `entityId` để lọc theo mã yêu cầu kỹ thuật. Không dùng nội dung khách làm mã yêu cầu.

## Chi phí

`estimatedCostUsd` là null nếu thiếu dữ liệu ở bất kỳ lượt nào trong nhóm, kể cả khi nhóm rỗng. Chưa có đơn giá vận hành laptop. Với Gemini, có thể cấu hình biến môi trường backend `HYBRID_AI_GEMINI_PRICE` bằng một đối tượng JSON gồm `model` khớp chính xác phiên bản trả về, `inputPerMillion` và `outputPerMillion` là số USD dương trên một triệu token. Chỉ áp dụng cho biểu giá cố định, khi tổng token khớp đầu vào và đầu ra, không có token cache, công cụ hoặc suy luận riêng. Không gán đơn giá mặc định. Ước tính được lưu tại thời điểm gọi, không thay đổi giá lịch sử. Việc đặt giá không mở quyền sử dụng Gemini.

## Kiểm chứng

Dùng PostgreSQL thử đã migrate, đặt `RUN_DB_TESTS=true` và chạy từ backend

```sh
node --test --test-concurrency=1 test/hybrid-usage.test.js test/hybrid-provider.test.js test/answer-workflow.test.js test/knowledge-index.test.js
```
