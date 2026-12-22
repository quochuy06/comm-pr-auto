# Kết nối riêng và điều phối Hybrid AI · 21/12/2026

> Đây là ghi nhận tại thời điểm thử riêng. Xem [HUY-AI06](HUY-AI06.md) để vận hành kết nối VPS hiện tại và diễn tập mất kết nối.

Backend thử đã gọi được Qwen3 và BGE-M3 qua cầu nối có xác thực trên laptop. Đã thử đường socket Unix trên chính máy này. Cấu hình cho VPS ở phần cuối chưa được triển khai. Các workflow n8n vẫn dùng cấu hình riêng. Không có thao tác gửi bình luận hay tin nhắn trong dịch vụ này.

## Chạy trên laptop

1. Khởi động Ollama theo [HUY-AI01](HUY-AI01.md), chỉ nghe ở `127.0.0.1:21434`. Đặt `OLLAMA_NO_CLOUD=1` và `OLLAMA_NUM_PARALLEL=1`. Kiểm tra đã có `qwen3:4b-instruct` và `bge-m3`. Cầu nối kiểm tra digest đầy đủ của BGE-M3 theo [localAI.js](../../src/services/localAI.js). Nếu đổi trọng số, cần kiểm tra lại kích thước, đổi bản chỉ mục và đồng bộ lại nguồn.
2. Tại thư mục gốc, tạo khóa riêng một lần. Dùng cùng khóa cho backend và cầu nối. Không dùng khóa n8n hoặc khóa Gemini, không ghi khóa vào mã nguồn. Lệnh sau giữ nguyên khóa nếu tệp đã tồn tại.

```bash
umask 077
mkdir -p .local
test -e .local/hybrid-ai.key || openssl rand -hex 32 > .local/hybrid-ai.key
export HYBRID_AI_TOKEN="$(cat .local/hybrid-ai.key)"
export HYBRID_AI_PORT=21435 HYBRID_OLLAMA_PORT=21434
node backend/scripts/ai-bridge.mjs
```

3. Ở terminal backend, nạp cùng khóa và chọn DB thử đã có pgvector theo [HOANG-AI01](HOANG-AI01.md). Biến `HYBRID_AI_SOCKET` phải để trống khi chạy cùng máy. Mỗi lượt suy luận có tối đa 15 giây, kể cả thời gian trong hàng đợi tại backend. Mặc định từng lượt chạy nối tiếp. Cầu nối bận trả `LOCAL_BUSY` cho tiến trình khác. Bản thử chỉ dùng dữ liệu giả lập.

```bash
export HYBRID_AI_TOKEN="$(cat .local/hybrid-ai.key)"
export HYBRID_AI_PORT=21435 HYBRID_AI_PROVIDER=ollama HYBRID_AI_ALLOW_CLOUD=false
node backend/scripts/check-classification.mjs
# Chỉ dùng DATABASE_URL của DB thử đã migrate
RUN_DB_TESTS=true node backend/scripts/check-hybrid-retrieval.mjs
```

4. Khởi động lại backend trong môi trường đã nạp khóa. Dùng tài khoản thử truy cập `/settings/ai` rồi chọn **Xem nguồn tri thức**. Tại `/knowledge/documents`, ADMIN và EDITOR có thể đồng bộ phiên bản đã duyệt. REVIEWER chỉ xem tiến độ. Xem [hướng dẫn tra nguồn](HOANG-AI02-AI03.md) và [bảng chấm phân loại](PHUC-AI01-AI02.md).
5. Dừng tiến trình cầu nối và Ollama bằng Ctrl+C trong hai terminal riêng. Khởi động lại theo cùng thứ tự. Khi thấy lỗi đồng bộ, kiểm tra trạng thái rồi đồng bộ lại. Các đoạn đúng phiên bản, nội dung và model được giữ nguyên.

## Điểm gọi và chính sách

- `GET /api/ai/status` yêu cầu đăng nhập. Thời gian ở đây đo lượt đọc danh sách model, không đo thời gian suy luận. Khóa sai trả `LOCAL_UNAUTHORIZED`. Mất kết nối trả `LOCAL_UNAVAILABLE`. Trang không gửi dữ liệu thử cho Gemini.
- `POST /api/workflow-internal/ai/classify` cần header nội bộ `x-comm-token` hiện có. Truyền `requestId`, `channel`, `text` và có thể truyền `pageId` để đối chiếu Page. Backend đọc chế độ kênh từ DB. OFF bỏ qua suy luận. Kết quả có nhãn, đánh giá, thông tin lượt gọi và cờ cần người xử lý. Quyền tra nguồn không phải quyền gửi. Không có bước viết callback hay xuất bản trong API này.
- Cầu nối chỉ nghe trên loopback. Khóa Bearer bảo vệ ba thao tác `GET /status`, `POST /generate`, `POST /embed`. Đích Ollama, model và tùy chọn suy luận do máy chủ ấn định. BGE-M3 dùng chuỗi NFC, từ chối vector sai chiều, giá trị vô hạn hoặc vector không. Không cho phép cắt bớt đầu vào khi tạo vector.
- `generateJSON` phân loại bằng Qwen3. Với `knowledge.answer`, máy chủ chọn `ollama` hoặc `gemini` qua `HYBRID_AI_PROVIDER`. Chỉ cho phép Gemini khi có khóa, `HYBRID_AI_ALLOW_CLOUD=true` và bên gọi đã xác nhận riêng dữ liệu được chia sẻ. `cloudInput` phải do backend dựng, gồm câu hỏi và tối đa ba trích đoạn đã loại thông tin nhận dạng, `safeToShare=true`, `risk=LOW`, `sensitive=false`, `evidence=SUFFICIENT`. Không lấy các cờ này từ trình duyệt hoặc model. Bộ lọc email, URL và số dài chỉ là kiểm tra bổ sung. Không chuyển prompt cục bộ, ID người dùng hay toàn văn nguồn.
- Chỉ dự phòng một lần khi mất kết nối hoặc quá hạn. Không dự phòng khi xác thực sai, model sai, quá tải, sai JSON hay thiếu căn cứ. Mỗi lần gọi dùng giới hạn `HYBRID_AI_TIMEOUT_MS` tối đa 15.000 ms. Hai lượt local và cloud có thể mất tổng cộng 30 giây. Mọi bản nháp Gemini và lỗi đều yêu cầu người xử lý. Việc nối nháp vào n8n và hàng duyệt thuộc ngày 22/12.
- Bật `HYBRID_AI_LOG=true` để ghi mã yêu cầu, loại tác vụ, nhà cung cấp, model đã thử, model thực tế, thời gian, mã lỗi và lý do dự phòng. Nhật ký không ghi văn bản khách, khóa hay vector. Chỉ dùng mã yêu cầu kỹ thuật. Chưa có dashboard tổng hợp.

## Cấu hình chuẩn bị cho VPS

Dùng [tệp Compose bổ sung](../../../deploy/compose.hybrid.yml) cùng `deploy/compose.vps.yml` khi được phép. Đây là cấu hình tùy chọn, chưa đưa vào luồng tự động. Giữ nguyên PostgreSQL và n8n. Trước khi cập nhật DB, kiểm tra pgvector, SHA, manifest, lịch sử, sao lưu rồi xử lý migration `20261220090000_knowledge_chunk_embeddings` nếu còn chờ theo [MIGRATIONS.md](../../../deploy/MIGRATIONS.md).

- Trên VPS, dành một thư mục riêng cho socket. Đặt `HYBRID_AI_SOCKET_DIR` là đường dẫn tuyệt đối cho Compose. Tài khoản SSH tạo socket và tài khoản chạy backend trong container phải có quyền phù hợp với thư mục và socket. Xác minh UID thực tế hoặc cấp ACL hẹp. Không mở quyền cho mọi người.
- Từ laptop, khi được phép kết nối, dùng đường hầm SSH ngược qua socket. Thay hai biến dưới đây bằng đường dẫn và bí danh SSH của môi trường đã cấu hình. Kiểm tra máy chủ SSH cho phép chuyển tiếp socket Unix. Cổng đích là cầu nối có xác thực. Không công khai Ollama.

```bash
ssh -NT -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
  -R "${HYBRID_AI_SOCKET_DIR}/bridge.sock:127.0.0.1:21435" "$VPS_SSH_ALIAS"
```

- Cấp `HYBRID_AI_TOKEN` trong cấu hình backend riêng của VPS. Compose gắn thư mục ở chế độ chỉ đọc và đặt `HYBRID_AI_SOCKET=/run/comm-ai/bridge.sock`. Giữ cloud tắt. Trước khi bật, kiểm tra quyền kết nối từ trong container, trạng thái hai model, khóa sai và trường hợp ngắt đường hầm. Ngắt SSH để dừng. Chỉ xử lý socket cũ sau khi xác nhận không còn tiến trình sử dụng.
- Ngày 21/12 chỉ kiểm tra cấu hình bằng Compose và mô phỏng chuyển tiếp socket trên máy thử. Chưa có kết quả kết nối SSH từ VPS, chạy container mới hay gọi Gemini thật.
