# PHUC-API04 · Duyệt video và nội dung PR

- Video Studio hiển thị kết quả MP4 và gửi mã SHA-256 đang xem qua
  `POST /api/video/jobs/:id/approve`. ADMIN hoặc REVIEWER duyệt một lần cho mã
  đó. API trả `approval` trong thông tin job khi mã hiện tại còn khớp. Kết quả
  từ lần đồng bộ đến muộn không ghi đè tài nguyên đã hoàn tất.
- Lịch đăng mới lưu mã đã duyệt. Lịch cũ vẫn xem và hủy được. Giá trị
  `approvalCurrent` là false nếu lịch thiếu mã hoặc mã không khớp quyết định
  hiện hành. Khi nối transport, HUY-WF03 cần dùng `videoScheduleApprovalCurrent`
  để kiểm tra tại thời điểm claim và xác minh bytes trước khi tải lên.
- ADMIN hoặc REVIEWER duyệt một phiên bản PR bằng
  `POST /api/pr/content/:id/approve` với `expectedVersion`. ADMIN hoặc EDITOR
  sửa bằng `PATCH /api/pr/content/:id` với `text` và `expectedVersion`. Sửa nội
  dung tăng phiên bản và đưa về nháp; các outbox đang chờ của bản cũ chuyển
  FAILED, giữ thông tin đối soát. Các lần gửi đã ghi nhận hoặc chưa rõ kết quả
  giữ trạng thái hiện tại. Khi nối transport, HUY-WF04 cần kiểm tra trạng thái
  outbox và phiên bản đã duyệt tại thời điểm claim.
- Migration `20261201110000_video_pr_approvals` giữ phê duyệt PR trước đây nếu có
  người duyệt và dùng thời gian cập nhật của bản ghi làm thời điểm duyệt. Asset
  và lịch video cũ chưa có quyết định duyệt được gắn mã.

Kiểm thử với PostgreSQL cô lập, phiên đăng nhập kiểm thử và nhà cung cấp video
giả lập trong `test/pr-api.test.js`, `test/video-schedules.test.js` và
`test/video-jobs.test.js`.
