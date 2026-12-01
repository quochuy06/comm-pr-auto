# HOANG-WF06 · Kịch bản video từ bài đã duyệt

Trong Video Studio, biên tập viên hoặc quản trị viên chọn bài đã duyệt, thời lượng
3–30 giây và tỷ lệ khung hình. Workflow lấy nội dung bài và phiên bản tri thức
đang hoạt động cùng Page mà bài đã dẫn. Bài đã xuất bản cũng có thể làm nguồn.
Bài cũ không có trích dẫn tri thức sử dụng chính nội dung bài đã duyệt làm nguồn.

## Luồng n8n

1. Webhook xác thực `draft-video-script` nhận `CONTRACT_V1` và trả nhận ngay.
2. API nội bộ kiểm tra job và lease, rồi lấy bài và các đoạn nguồn đã duyệt.
3. Gemini soạn tiêu đề, phân cảnh, thời lượng, lời dẫn, trích dẫn và prompt.
4. Các node kiểm tra tổng thời lượng, trích dẫn từng cảnh và giới hạn trường.
   Lượt Gemini độc lập kiểm tra dữ kiện trong từng cảnh và prompt.
5. Callback xác thực lưu bản nháp trong cùng giao dịch với receipt. Nếu bài
   hoặc nguồn vừa thay đổi, callback kết thúc job với lỗi và không lưu nháp.
   Callback trùng trả receipt cũ. Hết lease thì lần đọc tiếp theo ghi nhận
   timeout và người dùng có thể chủ động gửi yêu cầu mới.

## Giao diện và dữ liệu

API Studio nằm tại `/api/video/scripts`. Bản chỉnh sửa tăng phiên bản, xóa đánh
giá AI cũ và yêu cầu người dùng kiểm tra lại dữ kiện. Khi chấp nhận, backend kiểm
tra phiên bản, trạng thái bài và nguồn, rồi ghi người chấp nhận cùng thời điểm.
Chấp nhận kịch bản không gọi nhà cung cấp video hay gửi nội dung ra ngoài.

Tạo Prisma client và áp dụng migration `20261201090000_video_scripts` trên môi
trường thử nghiệm trước khi cài workflow. Workflow dùng credential backend và
Gemini hiện có của installer. Bộ `backend/test/video-scripts.test.js` kiểm tra
phân cảnh, trích dẫn sai, Gemini lỗi, callback trùng, sửa đồng thời, trích dẫn
khác Page và thay đổi nguồn sau khi soạn.
