# Hỏi đáp và phân loại từ n8n qua Ollama

## Đường đi của một yêu cầu

- Trang hỏi thử tạo job `knowledge.answer` qua `POST /api/knowledge/jobs/answer`. Chọn tài liệu là tùy chọn. Backend lấy Page từ cấu hình máy chủ, kiểm tra tài liệu và dùng cùng mã cho `requestId`, `entityId` và `correlationId`.
- Nhánh tư vấn định kỳ của Phúc 01 và Phúc 03 nhận ID từ backend. Backend lấy nội dung từ bản ghi đã xác minh và gọi Qwen3 qua cầu nối riêng. Phúc 04 kiểm tra rủi ro, chế độ và quy tắc trước khi tạo job với ID của tin đến. Lệnh phân loại từ n8n không chứa tin khách hay khóa Ollama.
- Hoàng 05 nhận webhook `draft-answer` có xác thực, gọi bước nội bộ `/api/workflow-internal/knowledge/draft-answer` bằng ID của job, lần chạy, Page và yêu cầu. Backend đọc câu hỏi đã lưu, tìm trích đoạn bằng BGE-M3 khi có chỉ mục, rồi yêu cầu Qwen3 chọn câu có căn cứ. Backend xác minh đoạn trích và phiên bản.
- Workflow kiểm tra ID, trích dẫn và trường hợp thiếu nguồn trước khi gửi callback `contract-v1`. Chỉ callback được thử lại khi mất xác nhận. Backend giữ kết quả tạm trong lần chạy, không trả về cho UI trước khi chốt. Kết quả bị sửa hoặc nguồn mất hiệu lực không thể trở thành câu trả lời đã xác minh.
- Phúc 05 kiểm tra lại chính sách và nguồn trước hàng duyệt. OFF bỏ qua, SEMI_AUTO chờ người duyệt, AUTO còn phụ thuộc các điều kiện cách ly Page, rủi ro, bằng chứng và quyền gửi. Không bật gửi chỉ để kiểm thử AI. Luồng mô phỏng cộng đồng có sẵn qua webhook riêng giữ nguyên nhà cung cấp cũ.

## Theo dõi

`GET /api/knowledge/jobs/:id` trả `requestId`, trạng thái và câu trả lời đã kiểm tra. Trong kết quả, `retrieval.telemetry` là lượt tìm kiếm vector, `telemetry` là lượt soạn câu. Các trường gồm model, độ trễ theo ms, trạng thái, lỗi và nguyên nhân dự phòng nếu có. Luồng này không cho phép chuyển câu hỏi khách sang cloud. Không ghi nội dung hoặc khóa vào log. Trên giao diện hàng duyệt có thể đối chiếu mã yêu cầu với bản chụp phân loại và nguồn.

## Kiểm chứng

1. Dùng DB thử và cấu hình riêng theo hướng dẫn HUY-AI02. Chạy `node n8n/scripts/build-workflows.mjs` từ thư mục gốc. Trong backend chạy `RUN_DB_TESTS=true node --test --test-concurrency=1 test/*.test.js`. Đặt thêm `RUN_LOCAL_AI_TESTS=true` cho bộ `test/knowledge-answer.test.js` khi cả hai model sẵn sàng.
2. Trong mạng Docker thử riêng, chạy PostgreSQL có pgvector, backend và n8n. Dùng credential nội bộ riêng. Trỏ các HTTP node nội bộ về backend thử. Chỉ nhập Hoàng 05, nhánh tư vấn định kỳ Phúc 01, Phúc 03, 04, 05. Không nhập workflow gửi, không gắn tài khoản Facebook. Chỉ lưu lịch sử thực thi chi tiết với dữ liệu giả.
3. Tạo và duyệt hai FAQ mẫu trong `HOANG-AI03.json`, đồng bộ BGE-M3 rồi chọn SEMI_AUTO. Dùng bình luận đã qua phân tích và hai tin Messenger thử. Đối chiếu ID từ n8n, backend và giao diện. Phát lại webhook cùng lần chạy và xác nhận không tăng số lượt gọi model.
4. Lượt kiểm chứng trên VPS với n8n 2.50.9, PostgreSQL 16 và Ollama trên laptop đã trả đúng hai FAQ về giờ mở cửa và gửi xe. Ưu đãi chưa xác nhận bị chuyển người xử lý. Không gửi bình luận hay tin nhắn. Đây là dữ liệu và workflow thử cách ly. Không có migration mới.
