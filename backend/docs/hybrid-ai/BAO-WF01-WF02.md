# BAO-WF01 và BAO-WF02 · Bàn giao ngày 20/12/2026

Hai commit của Quốc Bảo trên nhánh `feat/bao-ui-reporting` dựa trên `main` tại `76df1bd`. Áp dụng WF01 trước WF02 vì hai phần cùng sửa `workflows.js`, `campaign-insights.test.js`, trang Insights và generator `bao.mjs`. Các bản vá chuẩn bị ngày 19/12 chưa bao gồm những thay đổi dưới đây.

## Chuyển thể

- WF01 lấy nguồn đang được duyệt đúng Page và ghi nhận quy tắc giọng thương hiệu. Khi phong cách hoặc điều cấm thay đổi, tạo lại bản nháp kể cả khi số phiên bản vẫn là 1. Bản cũ thiếu dấu kiểm trong khi đang có quy tắc cũng cần tạo lại.
- Bản chuyển thể có trích nguồn giữ ID và phiên bản. Đánh giá ban đầu chưa xác nhận nội dung an toàn. Kiểm tra ảnh thành công vẫn phải chờ người duyệt.
- Hoàng giữ `citedExcerpt` và bộ lọc tài liệu đã xóa khi bổ sung truy xuất ngữ nghĩa. Huy giữ phần chuẩn bị ngữ cảnh khi tích hợp Hybrid AI.

## Báo cáo

- WF02 phân tách Facebook của Page hiện tại, dữ liệu giả lập và hoạt động biên tập. Mỗi nguồn tính tỷ lệ tiêu cực trên số bình luận đã phân tích của chính nguồn đó. Nếu chưa có mẫu số thì hiển thị chưa đủ dữ liệu.
- Báo cáo cũ không đủ thông tin để tách nguồn được đánh dấu trên giao diện và CSV. Không diễn giải lại lịch sử.
- Số yêu cầu tạo video và số lịch đăng có thể khác nhau. Thống kê tư vấn theo bình luận của chiến dịch, loại tin nhắn Messenger.

## Kiểm thử

Dùng PostgreSQL riêng đã migrate, thư mục media trống và biến môi trường thử. Từ backend chạy `RUN_DB_TESTS=true node --test --test-concurrency=1 test/campaign-insights.test.js test/campaign-report-sources.test.js test/repurpose-review.test.js`. Kiểm thử ảnh dùng các node xử lý dữ liệu của n8n với phản hồi thị giác mô phỏng. Không gọi Meta hay dịch vụ sinh ảnh. Từ thư mục gốc trong bản sao, chạy `node n8n/scripts/build-workflows.mjs` rồi đối chiếu các tệp JSON.
