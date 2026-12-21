# Soạn câu trả lời có nguồn bằng Qwen3

`draftKnowledgeAnswer(db, { pageId, requestId, question, documentId?, mode? })` xử lý một câu hỏi. Backend lấy Page và mã yêu cầu từ tác vụ đã xác thực. Khi có luật chỉ định tài liệu, giữ nguyên `documentId` cho cả truy xuất và kiểm tra lại. Chế độ mặc định là `SEMI_AUTO`. Hàm chỉ tạo dữ liệu cho bước duyệt, không gửi tin.

1. Dùng `answerContext` để tìm nguồn đã duyệt. Page khác, phiên bản bị thay thế và tài liệu đã lưu trữ bị loại. Nếu BGE-M3 hoặc chỉ mục báo lỗi, trả về lý do và yêu cầu người xử lý.
2. Chuyển tối đa ba trích đoạn cho Qwen3. Model chỉ được chọn nguyên văn câu trả lời FAQ đã duyệt hoặc một đoạn văn đầy đủ nằm trong trích đoạn. Đoạn bị cắt mất điều kiện hoặc phần phủ định không đủ làm câu trả lời. Nội dung dài quá phạm vi trích dẫn có thể cần duyệt tay. Không chuyển dữ liệu này sang cloud.
3. Backend đối chiếu lại nội dung và gắn ID do cơ sở dữ liệu cấp. `sourceVersions` chứa mã và số phiên bản. `sources` có thêm Page, tài liệu, đoạn, vị trí và văn bản trích dẫn. Hàm `currentAnswerSources(db, pageId, sources, { documentId, reply })` kiểm tra lại trong giao dịch lưu kết quả hoặc duyệt, giữ khóa đọc đến khi giao dịch hoàn tất.
4. `SUFFICIENT` cho biết câu trả lời khớp trích dẫn. Quyền gửi còn phụ thuộc vào kênh, chế độ và kiểm tra rủi ro. Với `INSUFFICIENT` hoặc `CONFLICT`, câu trả lời để trống và người duyệt nhận được lý do. Nếu không cần gọi Qwen3 thì `telemetry` để trống.

## Chạy lại trên PostgreSQL thử

Đặt `DATABASE_URL` trỏ đến DB thử có pgvector, chạy trong thư mục backend. Các ca dùng FAQ giả trên Page riêng và dọn đúng bản ghi đã tạo.

```bash
RUN_DB_TESTS=true node --test test/knowledge-answer.test.js
# Sau khi nạp cấu hình cầu nối riêng trong môi trường thử
RUN_DB_TESTS=true node scripts/check-hybrid-retrieval.mjs
RUN_DB_TESTS=true RUN_LOCAL_AI_TESTS=true node --test test/knowledge-answer.test.js
```

Bộ truy xuất qua BGE-M3 đạt 12/12 ca. Với Qwen3, năm cách hỏi về giờ mở cửa và phí giữ xe đều trả đúng câu trong FAQ cùng ID phiên bản và đoạn. Ưu đãi chưa xác nhận và chỉ định tài liệu của Page khác trả `INSUFFICIENT`. Hai giờ mở cửa không khớp nhau trả `CONFLICT`. Kết quả chỉ phản ánh bộ mẫu này.
