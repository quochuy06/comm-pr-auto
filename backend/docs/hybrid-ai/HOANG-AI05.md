# Đối chiếu dữ kiện trong bài PR

WF01 kiểm tra bài tại callback văn bản và kiểm tra lại khi nhận kết quả ảnh. Backend đọc các nguồn đã trích từ cơ sở dữ liệu, giữ khóa đọc đến khi lưu kết quả. Bài chỉ được xét tự duyệt khi đánh giá văn bản, dữ kiện, ảnh và chính sách đều đạt.

- Nguồn phải đúng Page, đúng phiên bản đang hoạt động, đã duyệt, có người duyệt và thời điểm duyệt. Nguồn bị thay thế, lưu trữ hoặc xóa khiến bài cần duyệt lại.
- Backend so khớp tiêu đề và từng câu với câu trả lời FAQ đầy đủ hoặc đoạn văn hoàn chỉnh từ tệp đã trích xuất thành công. Bỏ qua nhãn tiêu đề chung như “Giờ mở cửa”. Giữ nguyên đơn vị, giá, điều kiện và từ phủ định. Chỉ chuẩn hóa chữ hoa, khoảng trắng, Unicode và dấu chấm hoặc chấm than cuối câu.
- Đây là phép so khớp nguyên văn có giới hạn. Diễn đạt lại, câu quảng bá thêm, đoạn bị cắt hay hơn 40 câu đều có thể cần người kiểm tra. Không gửi dữ liệu đến dịch vụ AI bổ sung.

## Đọc kết quả

Mở bài trong hàng duyệt để xem ví dụ chưa đối chiếu được ở `reviewReason`. Ví dụ nếu FAQ chỉ có giờ mở cửa và bài thêm “Giảm 50% mỗi ngày.” thì dù bước kiểm ảnh đạt, bài vẫn ở `PENDING_APPROVAL`.

`GET /api/posts/:id` trả về `contentReview.facts`. Trường `statements` liệt kê vị trí, tối đa 240 ký tự đầu của câu, kết quả `SUPPORTED` hoặc `UNSUPPORTED` và tham chiếu `source` đến tài liệu, phiên bản và đoạn nếu có. Cờ `truncated` báo còn câu chưa kiểm tra. Khi thiếu bằng chứng, `grounded` luôn là `false`. Kết quả khớp không vượt qua quyết định từ chối của bước kiểm tra văn bản.

## Kiểm thử

Trong backend, dùng PostgreSQL thử đã migrate, secret callback chỉ dành cho thử nghiệm và `RUN_DB_TESTS=true`.

```sh
node --test --test-concurrency=1 test/content-facts.test.js test/text-workflow.test.js test/integration.test.js test/repurpose-review.test.js
```

Bài thử HTTP dùng n8n giả lập, bao gồm nguồn ngoài Page, thêm khuyến mãi sai, lưu trữ và thay nguồn giữa hai callback. Không đăng bài.
