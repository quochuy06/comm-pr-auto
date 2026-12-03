# Quốc Bảo — Chuyển thể và báo cáo

Nhánh `feat/bao-repurpose-reporting-v2`, dựa trên `feat/huy-planning-publishing-v2`.

- `bao-01-repurpose.json`: 17 node, `repurpose-content`. Tạo đủ Facebook/LinkedIn/X, giới hạn độ dài, kiểm tra độc lập. Chỉ chuyển thể bài đã duyệt. Bản tạo từ kết quả vẫn chờ duyệt bài/ảnh.
- `bao-02-report.json`: 19 node, `campaign-report`. Backend tính snapshot theo kỳ [from,to), AI chỉ nhận xét. Tự tạo báo cáo tuần trước vào thứ Hai 08:00 Asia/Ho_Chi_Minh; tối đa 100 chiến dịch có bài mỗi lượt, chống trùng campaign/tuần bằng unique key.
- Trang `/insights`: chuyển thể, duyệt kết quả, tạo bài từ phiên bản, báo cáo theo kỳ, CSV số liệu có bảo vệ công thức bảng tính.
- Dấu kiểm tra bài gốc chặn áp dụng phiên bản khi nguồn đổi. Tạo bài từ cùng phiên bản nhiều lần trả cùng ID.
- Báo cáo không có reach/impression giả. Tỷ lệ tiêu cực là null nếu không có bình luận đã phân tích. Bài cũ chưa ghi publishedAt không được tính số bài đăng trong kỳ.
- AI lỗi vẫn giữ snapshot số liệu và cho thử lại. Nhận xét AI cần người duyệt; số liệu gốc không bị callback AI thay đổi.

Kiểm tra tại commit: 24/24 backend/API/DB tests, frontend lint/build đạt. Tests kiểm tra vai trò, callback lặp, nguồn thay đổi, số liệu bất biến, giới hạn X và CSV.

Mã triển khai với hỗ trợ Codex theo yêu cầu nhóm; phân công thể hiện phần bàn giao.

## BAO-WF04 · Hiệu quả phản hồi

- `bao-04-reply-effectiveness.json` nhận `reply-effectiveness-report` qua token nội bộ. Backend chụp số liệu nhóm từ PostgreSQL. n8n kiểm tra snapshot, tính tỷ lệ và thời gian bình quân, rồi gửi kết quả về lưu vào `WorkflowArtifact`. Workflow chỉ nhận số đếm và tổng thời gian, không nhận nội dung khách hàng.
- ADMIN/EDITOR tạo báo cáo qua `POST /api/reply-effectiveness-reports`. Body mẫu `{"from":"2026-11-01T00:00:00+07:00","to":"2026-11-02T00:00:00+07:00","channel":"ALL"}`. Kênh nhận `ALL`, `COMMENT` hoặc `MESSENGER`. Tài khoản đã đăng nhập đọc danh sách và kết quả qua `GET /api/reply-effectiveness-reports` và `GET /api/reply-effectiveness-reports/:id`.
- Kỳ gồm thời điểm nhận từ mốc bắt đầu đến trước mốc kết thúc. Báo cáo dùng trạng thái tại lúc chụp của tác vụ tư vấn G2 của Page cấu hình. Lời chào mẫu và phản hồi ngoài luồng G2 nằm ngoài phạm vi. Tỷ lệ gửi, lỗi và chuyển người có mẫu số là tác vụ trong mẫu. Tỷ trọng tự động/qua duyệt có mẫu số là phản hồi được xác nhận gửi. Thời gian trung bình tính từ lúc nhận đến lúc bắt đầu lần gửi đã được xác nhận thành công, và trả `null` khi thiếu mẫu.
- Nếu job ở `FAILED`, ADMIN/EDITOR dùng `POST /api/reply-effectiveness-reports/:id/retry` để xử lý lại cùng snapshot. Tạo báo cáo mới để chụp trạng thái mới cho cùng kỳ.

## BAO-WF07 · Bản tin công việc nội bộ

- Workflow `bao-07-work-digest.json` chạy lúc 08:15 hằng ngày theo giờ Việt Nam. Webhook `POST /webhook/refresh-work-digest` dùng xác thực nội bộ để chạy theo yêu cầu.
- Backend chụp số lượng công việc đang mở. n8n ưu tiên thông cáo chờ duyệt và cảnh báo khủng hoảng, sau đó đến phản hồi đã chuyển cấp, phản hồi đang chờ, bài viết và tri thức chờ duyệt. Tác vụ đã chuyển cấp dựa trên `escalatedAt` do PHUC-WF07 ghi nhận.
- Mỗi Page có một bản tin cho mỗi ngày Việt Nam. Chạy lại cập nhật cùng bản ghi. Callback trùng hoặc cũ giữ nguyên kết quả đã lưu. Dashboard hiển thị lần cập nhật gần nhất và liên kết tới hàng đợi tương ứng.
- Bản tin chỉ chứa số lượng theo nhóm. Nội dung phản hồi và bằng chứng khủng hoảng nằm ở hàng đợi gốc. Bản tin được hiển thị trong ứng dụng và không gửi ra email hoặc chat.


## BAO-WF03 · Đồng bộ số liệu Facebook

Workflow chạy mỗi 15 phút hoặc qua webhook nội bộ `sync-facebook-metrics`.
Chọn bài hệ thống đã xuất bản, đọc adapter Facebook và phân loại kết quả
thành công, thiếu Insights, lỗi quyền, quota hoặc dịch vụ. Chỉ số thiếu giữ
null. Transaction kiểm tra freshness và khóa theo publication khi lưu để
chặn snapshot trùng từ các lượt chạy đồng thời.

## BAO-WF05 · Hiệu quả luật và khoảng trống tri thức

Nhận job tại `knowledge-gap-report`, kiểm tra snapshot đúng Page/kỳ/kênh,
tính tỷ lệ có mẫu số và đề xuất FAQ nháp theo nhóm nguyên nhân. Chỉ chuyển
số tổng hợp sang n8n. Callback xác minh lại snapshot, bỏ qua replay và hỗ trợ
thử lại job lỗi. API báo cáo chuyên đề có CSV và kiểm tra role.
