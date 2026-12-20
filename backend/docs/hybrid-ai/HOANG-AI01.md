# HOANG-AI01 · Thiết kế lưu vector tri thức

Bản thiết kế 19/12/2026. [Mẫu trích dẫn C01](../../test/fixtures/hybrid-ai/HOANG-AI01.json) dùng dữ liệu giả lập của Hiên Cà Phê.

## Quan hệ dữ liệu

- `KnowledgeDocument` giữ `pageId`, `activeVersionId`, `archivedAt` và `deletedAt`. Page phải do backend xác định.
- `KnowledgeVersion` thuộc một tài liệu qua `documentId`. Số `version` chỉ duy nhất trong tài liệu đó. Một phiên bản được dùng khi trạng thái APPROVED và đúng bản đang kích hoạt.
- `KnowledgeChunk` thuộc một phiên bản qua `versionId`. Cặp `versionId, ordinal` xác định vị trí. Giữ nguyên `text` và `locator` để có bằng chứng.
- Bảng mới `KnowledgeChunkEmbedding` lưu vector theo quan hệ một đoạn có thể dùng nhiều phiên bản model. Truy ngược từ đoạn để lấy phiên bản và Page, tránh lưu các bản sao dễ sai lệch.

| Cột đề xuất | Kiểu | Quy tắc |
|---|---|---|
| chunkId | text | Khóa ngoại tới KnowledgeChunk.id, xóa theo đoạn khi xóa vật lý |
| model | text | Tên model, ban đầu là bge-m3 |
| modelRevision | text | Định danh chính xác bản trọng số và cách tiền xử lý |
| inputHash | text | Dấu kiểm của chính chuỗi đầu vào đã chuẩn hóa |
| embedding | vector(1024) | Giá trị bắt buộc đối với bản ghi đã tạo thành công |
| updatedAt | timestamptz | Lần ghi thành công gần nhất |

Khóa chính ghép `(chunkId, model, modelRevision)`. Chỉ ghi sau khi vector đủ chiều, hữu hạn, khác vector 0 và nội dung vẫn khớp. Dùng cùng cách chuẩn hóa cho câu hỏi và tài liệu. Kết quả thử BGE-M3 trên llama.cpp có 1.024 chiều. Đã xác minh 1.024 chiều trên Ollama trước khi tạo cột. Nếu sai kích thước, dừng lập chỉ mục và báo lỗi. Không cắt hoặc thêm phần tử để ép khớp.

## Ghi và đọc

1. Khi duyệt phiên bản, lấy các đoạn, tính dấu kiểm, bỏ qua đoạn đã có đúng model, bản và nội dung. Chạy lại cùng đầu vào không tạo bản ghi trùng. Lưu trạng thái chờ, đang chạy hoặc lỗi ở tác vụ xử lý, để bảng vector chỉ chứa kết quả thật.
2. Trước khi ghi, kiểm tra lại phiên bản hiện hành, Page và dấu kiểm đầu vào trong giao dịch. Nếu nguồn vừa đổi thì bỏ kết quả cũ. Không giữ giao dịch mở lúc chờ model.
3. Trước khi xếp hạng, lọc tài liệu cùng Page, chưa lưu trữ, chưa xóa, đúng `activeVersionId`, phiên bản thuộc tài liệu đó và đã duyệt. Chỉ so khoảng cách cosine giữa các vector cùng model và bản. Với kho demo nhỏ, bắt đầu bằng tìm chính xác. Kết hợp với thứ hạng từ khóa theo ID đoạn. Nếu chưa có vector, giữ truy vấn từ khóa và báo trạng thái thiếu vector.
4. Khi nguồn bị thay, lưu trữ hoặc xóa mềm, loại ngay qua điều kiện đọc dù vector cũ còn tồn tại. Kiểm lại khi nhận kết quả và trước khi gửi. Thiếu căn cứ hoặc có thông tin mâu thuẫn thì chuyển người xử lý.
5. Từ mẫu trích dẫn, ánh xạ `versionId` thành `sources[].id` của callback, kèm `version` và `pageId`. Trong `result.sourceVersions` chỉ dùng `id` và `version`. Giữ ID đoạn, vị trí và trích đoạn cho UI. Không truyền vector vào n8n.

## Bàn giao ngày 20/12

Migration `20261220090000_knowledge_chunk_embeddings` thêm extension vector và bảng riêng trong một giao dịch. PostgreSQL phải có sẵn gói pgvector và tài khoản migration cần quyền tạo extension hoặc DBA phải tạo trước. Kiểm tra bằng `SELECT default_version, installed_version FROM pg_available_extensions WHERE name = 'vector'`. Không chạy migration nếu truy vấn không trả hàng nào.

- CI và [Compose thử nghiệm](../../../docker-compose.pgvector.yml) dùng cùng ảnh PostgreSQL 16 có pgvector, ghim theo digest. Để tạo DB thử riêng, đặt biến `HYBRID_DB_PASSWORD` trong môi trường cục bộ, chạy `docker compose -f docker-compose.pgvector.yml up -d --wait`. Cấu hình `DATABASE_URL` trỏ tới `comm_pr_hybrid` trên `127.0.0.1:55432`, người dùng `postgres`, rồi chạy `npm run db:generate` và `npm run db:migrate` trong backend. Dừng bằng `docker compose -f docker-compose.pgvector.yml stop`. DB thử có volume riêng, không khởi động n8n. Cấu hình Compose cũ vẫn dùng PostgreSQL Alpine chưa có pgvector.
- Với DB đang chạy, chuẩn bị bản PostgreSQL có extension phù hợp đúng phiên bản và hệ điều hành, thử khôi phục bản sao vào môi trường tách biệt trước. Không gắn volume Alpine trực tiếp vào ảnh Debian. VPS phải qua [quy trình migration](../../../deploy/MIGRATIONS.md), kiểm tra SHA, manifest, lịch sử, bản sao lưu và trạng thái sau migration trước khi deploy lại.
- Trên PostgreSQL thử 18.6 và pgvector 0.8.1 đã áp dụng 27 migration, kiểm tra trạng thái bằng Prisma. Trong backend, chạy `RUN_DB_TESTS=true node --test test/chunk-embeddings.test.js` với DATABASE_URL thử. Biến tùy chọn `BGE_SAMPLE_FILE` trỏ tới JSON phản hồi /api/embed của BGE-M3 cho đoạn C01. Nếu bỏ trống, test dùng vector đơn vị.
- Đã kiểm tra khoảng cách cosine với vector thật, chống ghi trùng, đổi modelRevision, đổi nguồn, lưu trữ, xóa mềm, sai Page, sai chiều, giá trị lỗi và xóa liên đới. Hàm ghi nhận đúng chuỗi văn bản của đoạn. Tự đồng bộ và tìm kiếm kết hợp sẽ được nối ở HOANG-AI02 và HOANG-AI03. Giữ nguyên phần trích đoạn của BAO-WF01.
