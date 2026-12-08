# Quốc Huy — Kế hoạch và lịch đăng

Nhánh cuối kỳ `feat/huy-publishing-operations`. Hai workflow nền được bàn giao trên `feat/huy-planning-publishing-v2`.

- `huy-01-planning.json`: 22 node, `plan-campaign`. HUY-WF01: kiểm tra đầu vào (brief khác rỗng, count 1–20) trước khi gọi AI; nạp tri thức đã duyệt qua Knowledge API `answer-context` (lỗi → `INSUFFICIENT`, không bịa) kết hợp giọng thương hiệu vào prompt; mỗi ý tưởng có `contentKind` POST/IMAGE/VIDEO; kết quả kèm `groundedSources`/`knowledgeStatus`, lưu artifact chờ người duyệt (`requiresHuman=true`), không tự xuất bản.
- `huy-02-publishing.json`: 12 node, chạy mỗi phút hoặc webhook có token `publish-due`. Lấy tối đa 50 lịch đến hạn, backend xuất bản trong transaction, ghi kết quả.
- Trang `/planning`: tạo/duyệt kế hoạch, tạo bài từ từng ý tưởng (chống trùng), đặt và hủy lịch.
- Chỉ bài APPROVED đầy đủ mới được đặt lịch; khi đăng kiểm tra lại hash nội dung/ảnh/nền tảng/người duyệt. Lịch trễ quá 24 giờ chuyển FAILED, cần đặt lại.
- Feed chỉ hiển thị PUBLISHED/CRISIS_ALERT. Dữ liệu APPROVED cũ giữ nguyên, cần đặt lịch để xuất hiện lại.
- Schema bổ sung WorkflowArtifact/PostSchedule, không xóa dữ liệu. Artifact dùng chung cho các phần tiếp theo.
- Job FAILED có thể thử lại từ web; callback cũ/lặp không ghi đè kết quả.

Kiểm tra ở bản nền v2: 20/20 backend/API/DB tests; frontend lint/build đạt. Kiểm thử publication đồng thời, revision thay đổi, chưa duyệt, hủy, chưa đến hạn và trễ quá 24 giờ.

Phần web/API/schema đi kèm được phân theo workflow phụ trách. Mã triển khai với hỗ trợ Codex theo yêu cầu nhóm.

Hợp đồng, ca kiểm thử và kịch bản HUY-WF01 xem tại [bàn giao lập kế hoạch](../../backend/docs/HUY-WF01.md).

## HUY-WF02 · Kết quả gửi chưa rõ

Workflow đọc `publicationStatus` và ghi riêng số lịch `UNCERTAIN` trong nhật ký
`PUBLISHER_TICK`. Backend vẫn chấp nhận bản workflow cũ gửi thống kê không có
trường `uncertain`. Lịch `UNCERTAIN` rời hàng chờ và phải được đối soát trước
khi xử lý tiếp.

Kiểm tra trong n8n và PostgreSQL cô lập với Facebook giả lập timeout sau khi
nhận yêu cầu đăng. Sau hai lần gọi webhook `publish-due`, nhật ký ghi nhận một
lịch `UNCERTAIN` và bộ giả lập chỉ nhận một lần gửi.

## HUY-WF05 · Kiểm tra kết nối Facebook Page

`huy-05-page-health.json` chạy lúc 07:00 theo giờ Việt Nam. Webhook nội bộ
`check-page-connection` có xác thực để chạy thủ công. Backend đọc danh tính
Page và quyền đọc bài công khai. Nếu có token người dùng, backend kiểm tra
quyền `pages_messaging` được cấp cho tài khoản đó. Các phép thử này dùng
GET và kết quả mô tả phạm vi đã kiểm tra.

n8n nhận mã kết quả, phân loại rồi gửi lại backend. Trang **Kế hoạch & lịch
đăng** hiển thị trạng thái mới nhất. Nhật ký ghi cảnh báo khi trạng thái lỗi
thay đổi và ghi nhận khi kết nối phục hồi. Các lượt trùng hoặc cũ hơn không
ghi đè. Token và nội dung phản hồi Graph API ở phía backend.

## HUY-WF04 · Comment PR

Quản trị viên chọn chế độ cho Page đang kết nối. Tạo nội dung trong
**Studio PR**, duyệt phiên bản rồi chọn nội dung đó khi đặt lịch Facebook.
Mục dùng cho Page mô phỏng vẫn hiển thị trong Studio.

Sau khi backend xác nhận bài đã đăng, cùng transaction đó tạo tối đa một
mục PR theo ID bài Facebook. `OFF` bỏ qua. `SEMI_AUTO` chờ người duyệt xác nhận
gửi công khai trong Studio PR. `AUTO` đưa phiên bản đã duyệt vào hàng chờ.
`huy-04-pr-delivery.json` kiểm tra hàng chờ mỗi phút hoặc qua webhook nội bộ
`deliver-pr-comments`. Backend kiểm tra lại Page, bài đăng, cấu hình và phiên
bản nội dung lúc nhận gửi.

Nếu kết quả chưa rõ, hàng gửi chuyển `UNCERTAIN`. Quản trị viên có thể nhập
ID comment để đối chiếu comment cấp đầu thuộc đúng bài, đúng Page, nội dung
và thời điểm. Workflow chỉ gửi mục `PENDING`. Khi chuyển chế độ hoặc sửa nội
dung, mục chưa gửi mang phiên bản cũ mất hiệu lực.

Release cần migration `20261201150000_pr_comment_delivery` trước khi cập nhật
backend và publish workflow. Kiểm thử tập trung nằm ở `backend/test/pr-delivery.test.js`.

## HUY-WF06 · Đối soát lượt gửi chưa rõ

`huy-06-reconciliation.json` kiểm tra mỗi năm phút hoặc qua webhook nội bộ
`reconcile-uncertain-sends`. Workflow lấy tham chiếu theo Page, đọc bằng chứng,
phân nhánh khớp duy nhất hoặc chờ người kiểm tra, rồi xác minh lại trước xác nhận.
Không có node gửi lại. Bài, PR và phản hồi comment có thể được xác nhận tự động
khi bằng chứng đầy đủ. Messenger giữ yêu cầu xử lý trong hộp thư. Các lượt chưa
khớp xoay vòng trong hàng giới hạn. ADMIN kiểm tra thủ công tại trang Báo cáo.
Chi tiết và giới hạn nghiệm thu tại `backend/docs/G3_STATUS_2026-12-03.md`.

## HUY-API01 và HUY-WF03 · Đăng Reel theo lịch

Video Studio gửi mã SHA-256 của bản đã duyệt, giờ đăng, caption và xác nhận
đăng công khai. Backend lưu Page ID tại lúc đặt lịch. Lịch cũ thiếu Page ID
cần được hủy và đặt lại qua form xác nhận.

`huy-03-video-publishing.json` kiểm tra mỗi 15 giây hoặc qua webhook nội bộ
`publish-due-videos`. Workflow lấy tối đa 5 lịch và chọn bước tải MP4, đăng
đến hạn hoặc đọc bằng chứng. Backend kiểm tra lại bản duyệt, SHA-256 thực
tế và thông số MP4. Phiên tải được lưu bằng ID Meta để tiếp tục từ vị trí
đã tải nếu gián đoạn. Video được tải trước tối đa hai phút và chỉ gửi lệnh
công khai khi đến giờ. Có thể hủy lịch trước lần gửi lệnh đăng.

Sau khi gửi, n8n đợi rồi đọc trạng thái video. Các lượt định kỳ tiếp tục
xác minh trong tối đa 15 phút. Trạng thái `PUBLISHED` cần bằng chứng video
đã công khai từ Meta. Lịch `UNCERTAIN` có thể được ADMIN đối soát trong
Studio. Đối soát chỉ đọc Meta. Backend chặn gửi lại lệnh công khai cho
cùng lịch.

Release cần migration `20261208170000_facebook_video_publication`. Thử bằng
một MP4 dọc 9:16 đã duyệt, bật xác nhận công khai, đặt giờ tương lai và so
sánh giờ hẹn với thời điểm Meta ghi nhận. Kiểm thử tự động dùng phản hồi
giả lập. [Meta Reels Publishing API](https://developers.facebook.com/documentation/video-api/guides/reels-publishing)
