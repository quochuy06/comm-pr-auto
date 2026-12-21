# HOANG-AI02 và HOANG-AI03 · Đồng bộ và tra nguồn ngày 21/12

## Vận hành

Dùng lại [migration pgvector của ngày 20/12](HOANG-AI01.md) và kết nối BGE-M3 của backend. Không có migration bổ sung. Trước khi áp dụng trên VPS, kiểm tra gói pgvector, bản sao lưu và lịch sử theo [quy trình migration](../../../deploy/MIGRATIONS.md).

Khi backend đã cấu hình kết nối riêng, duyệt hoặc khôi phục tài liệu sẽ khởi động đồng bộ sau khi lưu quyết định. Nếu chưa có kết nối, tài liệu chờ đồng bộ. Có thể xử lý các phiên bản đã được duyệt trước đó bằng nút đồng bộ trong kho tri thức.

| API có phiên đăng nhập | Kết quả |
|---|---|
| `GET /api/knowledge/embeddings` | Danh sách tài liệu của Page với `versionId`, `version`, `indexed`, `total`, `status` và thông báo lỗi |
| `POST /api/knowledge/documents/:id/embeddings` | ADMIN hoặc EDITOR gửi `{versionId}`. Trả HTTP 202 và trạng thái, 409 nếu nguồn đã thay đổi, 404 nếu sai Page hoặc đã xóa |
| `POST /api/retrieval/answer` | Gửi `{question, documentId?}`. Kết quả gồm trích đoạn, Page, mã đoạn, vị trí, phiên bản và thông tin truy xuất. Page do backend xác định |

`INACTIVE` là tài liệu chưa có phiên bản hoạt động. `PENDING` chờ đồng bộ. `PROCESSING` đang chạy. `READY` cần đủ vector đúng nội dung, model và bản trọng số. Gặp `ERROR`, kiểm tra kết nối BGE-M3 và thử lại. Nếu tiến trình gián đoạn, có thể chạy lại sau khi tác vụ không cập nhật trong hai phút.

## Đồng bộ và an toàn nguồn

- Tận dụng các đoạn FAQ, PDF, DOCX và TXT đã lưu. Khóa tài liệu lúc nhận việc để chống chạy trùng. Lưu trạng thái trong `WorkflowJob` với `kind=knowledge.embed`, `entityId` là ID phiên bản và `mode` là bản model kèm quy tắc chuẩn hóa.
- BGE-M3 nhận tối đa bốn đoạn mỗi lượt qua kết nối riêng. Không giữ giao dịch trong lúc chờ model. Tính dấu kiểm SHA-256 trên văn bản NFC. Thử lại chỉ bổ sung đoạn còn thiếu hoặc đã đổi. Chỉ lưu vector hợp lệ 1.024 chiều khi phiên bản và nội dung vẫn đúng.
- Điều kiện nguồn là `APPROVED`, đúng `activeVersionId`, đúng tài liệu và Page, chưa xóa hoặc lưu trữ. API duyệt ghi người duyệt và thời điểm. Giữ khả năng truy xuất phiên bản cũ đã kích hoạt có trạng thái `APPROVED` nhưng thiếu hai trường nhật ký này. Thay phiên bản hoặc vô hiệu hóa tài liệu sẽ loại ngay nguồn cũ. Callback kiểm tra lại và khóa nguồn trong giao dịch lưu kết quả.

## Kết quả truy xuất

Tìm theo từ khóa tiếng Việt bỏ dấu và tính độ tương đồng cosine chính xác bằng pgvector. Cộng tỷ lệ từ khớp với cosine để xếp hạng. Ngoài các đoạn đủ từ khóa, thử ngưỡng cosine 0,55 khi khớp một từ và 0,68 khi không khớp từ nào. Đây là ngưỡng ban đầu cho kho thử, cần đánh giá trên bộ câu hỏi rộng hơn. Các tài liệu đồng hạng từ khóa cao nhất hoặc có tổng điểm sát nhau trong khoảng 0,04 chuyển `CONFLICT`. Không đủ nguồn trả `INSUFFICIENT`. Cả hai trường hợp để trống câu trả lời.

`retrieval.mode` là `HYBRID` hoặc `KEYWORD`. `retrieval.reason` báo chưa có vector, mới có một phần hoặc gặp lỗi BGE-M3. Khi truy vấn BGE-M3 thất bại, màn hình thử có thể xem nguồn từ khóa. Bước cấp nguồn cho workflow trả `INSUFFICIENT` với danh sách nguồn rỗng, tránh dùng kết quả lỗi cho phản hồi tự động. Khi chưa đủ vector và có phiên bản gặp lỗi đồng bộ trong phạm vi hỏi, workflow cũng dừng với lý do `INDEX_FAILED` dù tìm từ khóa vẫn có kết quả.

## Kiểm thử

Trong backend, đặt `DATABASE_URL` trỏ tới PostgreSQL thử đã migrate. Chỉ dùng dữ liệu giả lập.

```bash
RUN_DB_TESTS=true node --test --test-concurrency=1 test/knowledge-index.test.js test/knowledge-workflows.test.js test/retrieval.test.js
# Khi BGE-M3 và kết nối riêng đã sẵn sàng
RUN_DB_TESTS=true node scripts/check-hybrid-retrieval.mjs
```

Đã thử 5 câu với BGE-M3. C01, C06 lấy đúng giờ mở cửa. M01 lấy đúng phí gửi xe. C05 không có nguồn ưu đãi. M05 có hai lịch ngày lễ mâu thuẫn. Trên ba tệp mẫu TXT, DOCX và PDF, sau khi EDITOR tải lên và REVIEWER duyệt, cả ba tự đồng bộ thành công, truy xuất đúng tài liệu, mất hiệu lực khi lưu trữ và dùng lại vector khi khôi phục. Đây là kiểm thử truy xuất trên DB riêng. Phần soạn câu trả lời bằng Qwen3 thuộc ngày 22/12.
