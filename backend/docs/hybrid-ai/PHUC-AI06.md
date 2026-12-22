# PHUC-AI06 · Tóm tắt bình luận để đối chiếu

Người duyệt và quản trị viên mở **Hàng đợi duyệt → Phản hồi bình luận → Tóm tắt bình luận**. Chọn Facebook hoặc Mô phỏng rồi mở từng nhóm để xem dẫn chứng. Nếu bình luận vẫn nằm trong hàng đợi, chọn **Xem bình luận** để đến bản gốc. Bảng tóm tắt đọc lại dữ liệu sau 30 giây khi tab hiển thị.

## Cách hiểu số liệu

- Mỗi lần đọc lấy tối đa 200 bình luận mới nhất của nguồn đã chọn, kể cả bình luận đã xử lý. Bài phải đang hiển thị. Bình luận bị ẩn hoặc đã xóa được loại trước khi lấy mẫu.
- Số bình luận đã phân tích chỉ tính `DONE`. Những bản ghi lỗi hoặc đang chạy không được xem là trung tính. Phản hồi tiêu cực gồm `NEGATIVE` và `CRISIS` như báo cáo chiến dịch.
- Mỗi bình luận thuộc một nhóm. Dấu hiệu nghiêm trọng và nhãn an toàn hoặc pháp lý được ưu tiên. Các từ khóa như “gửi xe”, “phục vụ”, “giao hàng” xác định chủ đề. Nếu không khớp thì dùng nhãn vấn đề đã lưu hoặc nhóm khác. Khi một bình luận có nhiều ý, cách này có thể bỏ qua chủ đề phụ.
- Xếp nhóm theo số bình luận cần kiểm tra, sau đó theo số phản hồi tiêu cực và quy mô nhóm. Mỗi nhóm có tối đa ba dẫn chứng, ưu tiên rủi ro cao và luôn giữ ít nhất một bình luận tiêu cực nếu có. Trích đoạn lấy tối đa 160 ký tự đầu. Ẩn nội dung nhạy cảm, rủi ro cao, có dấu hiệu chèn lệnh hoặc chứa mẫu thông tin liên hệ. Mã bình luận vẫn có trong dữ liệu đối chiếu.
- Backend tổng hợp trực tiếp từ nhãn phân tích đã lưu và nội dung bình luận. Không gọi thêm model, không chuyển dữ liệu sang cloud, không tạo hay gửi phản hồi. Dấu hiệu khủng hoảng vẫn cần người kiểm tra.

## API đọc và phạm vi

`GET /api/comments/summary?source=FACEBOOK` lấy bình luận có mã ngoài trên bài đã đăng và có mã Facebook của Page đang cấu hình. `GET /api/comments/summary?source=SIMULATOR` lấy riêng bình luận giả lập. Thêm `postId` nếu chỉ muốn xem một bài. Page được xác định trên máy chủ. Nếu truyền `pageId` khác Page hiện tại, API trả 404.

Đối chiếu `issues[].evidence[].id` với `Comment.id` và `postId` của bài. Ví dụ hai bình luận “Phục vụ chậm”, “Nhân viên bắt chờ lâu” gắn nhãn tiêu cực và một câu hỏi trung tính về gửi xe cho kết quả 2/3 tiêu cực, nhóm Phục vụ có hai dẫn chứng. Khi ẩn một trong hai bình luận thì lần đọc kế tiếp chỉ còn 1/2 tiêu cực.

## Kiểm thử

Với PostgreSQL thử đã chạy migration và `DATABASE_URL` riêng, từ thư mục `backend` chạy

```sh
RUN_DB_TESTS=true node --test --test-concurrency=1 test/comment-summary.test.js test/facebook-community.test.js test/campaign-report-sources.test.js test/crisis-qa.test.js test/advice-*.test.js test/policy.test.js
```

Bộ thử kiểm tra quyền, lọc Page, bài và nguồn, giới hạn 200 bình luận, trích dẫn nguyên văn, dữ liệu thiếu và ẩn thông tin nhạy cảm. Kiểm tra giao diện từ thư mục `frontend` bằng `./node_modules/.bin/eslint src/app/approval` và `./node_modules/.bin/tsc --noEmit --incremental false`.
