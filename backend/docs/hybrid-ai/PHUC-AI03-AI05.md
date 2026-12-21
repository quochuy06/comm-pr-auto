# Hàng duyệt trả lời bình luận và Messenger

Luồng dùng `AdviceInbound.id` làm mã yêu cầu. Các bước nội bộ chỉ cần ID, đọc nội dung và Page từ DB. Không truyền nhãn do workflow tự khai báo cho bộ duyệt.

1. Khi `REPLY_ADVICE_ENABLED=true`, bộ nhập kiểm tra cấu hình kênh tại thời điểm nhận, bỏ qua OFF. Bình luận phải qua đánh giá cộng đồng. Tin nhắn phải còn trong cửa sổ 24 giờ.
2. `/advice/comment/triage` và `/advice/messenger/classification` nhận `id` và `requestId` bằng nhau. Backend giữ quyền xử lý theo phiên bản hàng đợi trước khi gọi Qwen3, không giữ giao dịch DB trong lúc chờ model. Yêu cầu lặp không gọi lại AI. Nếu tiến trình mất sau khi nhận việc, lần kiểm tra sau 60 giây chuyển người xử lý.
3. `/advice/rules/route` kiểm tra nhãn, tín hiệu rủi ro và luật từ khóa. Cùng mã được dùng cho `entityId`, `correlationId` và `context.requestId` của job `knowledge.answer`. Lỗi AI, xung đột luật hoặc nhãn không đạt dừng trước bước tra nguồn.
4. `/advice/review/gate` kiểm tra lại cấu hình và kết quả nhận được. Bản nháp Hybrid AI phải có đúng lượt chạy, Page, phiên bản, đoạn trích và câu trả lời còn khớp nguồn đã duyệt. SEMI_AUTO giữ ở hàng chờ. AUTO chỉ cho phép chuyển hàng gửi khi đủ điều kiện. Mẫu cố định theo luật luôn cần người duyệt. Không có bước gọi Meta trong cổng duyệt.
5. Mục Phản hồi đọc nhãn, mã yêu cầu, thời gian gọi và nguồn từ `sourceSnapshot`. Khi duyệt gửi, backend xác minh lại, trả HTTP 409 nếu nguồn đã đổi. Bộ gửi còn kiểm tra khi nhận việc và sau khi đối chiếu đầu vào từ Meta. Việc chỉnh câu chữ thủ công không thay đổi điều kiện nguồn còn hiệu lực.

## Kiểm thử biệt lập

Chỉ chạy trên DB thử đã có migration. Trong `backend`, đặt `RUN_DB_TESTS=true` và chạy `node --test test/advice-*.test.js test/reply-advice.test.js test/reply-decisions.test.js test/hybrid-ai-contract.test.js`. Bộ kiểm thử dùng tín hiệu model và biên nhận giả lập để lặp lại các tình huống thay đổi nguồn. Mạng gửi Meta được thay bằng hàm thử, không gửi tin thật.
