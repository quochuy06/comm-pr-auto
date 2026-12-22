# BAO-QA01 · Kịch bản bảo vệ sáu góp ý

**Thời lượng 8 phút.** Bảo điều phối. Mỗi người mở sẵn đúng màn hình, chỉ ra một bước quyết định trong n8n và đối chiếu kết quả ở ứng dụng. Bắt đầu bằng câu hỏi “Thứ Bảy quán mở cửa lúc mấy giờ?” Rồi cho thấy câu hỏi nào cần người duyệt và cách đọc số lượt gọi mô hình.

### Chuẩn bị trước buổi trình bày

- **Huy** mở `/settings/ai`, kiểm tra Qwen3 và BGE-M3 trên môi trường demo. Chọn trước các lượt thực thi đã bỏ dữ liệu nhận diện. Chỉ mô phỏng mất kết nối trong môi trường riêng. Nếu thiếu cầu nối, dùng [ảnh mất kết nối](bao-ai06/admin-1440-usage.png) và nói rõ đây là ảnh thử.
- **Hoàng** chuẩn bị Page giả lập “Hiên”, FAQ đã duyệt “Hiên mở cửa từ 7h đến 21h mỗi ngày.” và tệp TXT có nội dung “Quán có chỗ gửi xe miễn phí.” Để trống thông tin ưu đãi. Chuẩn bị thêm một bản nháp có giờ mở cửa khác để kiểm tra cách loại nguồn.
- **Phúc** mở ba phiên thử ADMIN, EDITOR và REVIEWER. Chỉ dùng hệ thống cô lập có bộ gửi giả. Kiểm tra cờ `REPLY_ADVICE_ENABLED` của luồng tư vấn và kiểm tra riêng cấu hình lời chào. Không thay đổi cấu hình Page thật.
- **Bảo** mở [bộ ảnh và hướng dẫn tái hiện](BAO-AI06.md). Ảnh ghi “Demo · Giả lập” dùng cho hàng duyệt và dashboard. Phiên trình duyệt này chỉ có quyền đọc dữ liệu, không cung cấp màn hình thao tác trực tiếp cho cả sáu cảnh. Các bước dưới đây là kịch bản cho môi trường demo đầy đủ. Không có môi trường đó thì trình chiếu ảnh, sơ đồ hoặc kiểm thử tương ứng và nêu phần chưa xác minh.

## 1. Chứng minh nguồn tri thức · Hoàng · 0:00–1:15

Tại `/knowledge`, biên tập viên gửi FAQ đã lưu để duyệt. Người duyệt kiểm tra văn bản và duyệt đúng phiên bản. Tại `/knowledge/documents`, chọn tệp TXT đã chuẩn bị, giải thích PDF có lớp chữ và DOCX cũng được hỗ trợ. Theo [luồng nhập tài liệu](../../n8n/workflows/hoang-03-document-ingest.json), backend trích xuất, n8n chia đoạn và lưu nháp. Chỉ ra bước duyệt trước khi dùng làm nguồn.

Mở `/knowledge/documents#embeddings`. Kiểm tra số đoạn đã đồng bộ bằng BGE-M3 cho đúng Page. Bản nháp chưa duyệt không được thay giờ mở cửa đang có hiệu lực. Nếu thiếu đoạn hoặc nguồn đang lỗi, dừng để đồng bộ và kiểm tra lại.

## 2. Tách quyền tự động của hai kênh · Phúc · 1:15–2:15

Quản trị viên mở `/settings/automation`. Chỉ ra hai dòng cấu hình độc lập. Giải thích OFF bỏ qua đầu vào, SEMI_AUTO giữ bản nháp chờ duyệt và AUTO chỉ cho qua khi đủ điều kiện. Đối chiếu [bình luận bán tự động](bao-ai06/admin-1440-source.png) với [Messenger tự động bị khóa](bao-ai06/reviewer-390-timeout.png) trên `/replies`.

Trong n8n, mở nhánh phân loại của [bình luận](../../n8n/workflows/phuc-01-community.json) và [Messenger](../../n8n/workflows/phuc-03-messenger.json), rồi mở [cổng duyệt](../../n8n/workflows/phuc-05-review.json). Minh họa tin nhắn ngoài cửa sổ 24 giờ phải dừng. Hàng chờ gửi và biên nhận gửi là hai trạng thái riêng.

## 3. Kiểm tra luật từ khóa · Phúc · 2:15–3:10

Tại `/settings/automation`, chọn **Thử luật** trên kênh đã chuẩn bị luật “mở cửa” trỏ tới FAQ của Hiên. Nhập “Thứ Bảy quán mở cửa lúc mấy giờ?” Đối chiếu luật, độ ưu tiên và tài liệu được chọn. Thử “có nhận đặt bàn không?” với bộ luật chưa có mục này. Cuối cùng dùng hai luật cùng ưu tiên trả nội dung khác nhau.

Giải thích [định tuyến](../../n8n/workflows/phuc-04-rules.json). Xung đột phải chuyển người duyệt. Mẫu cố định cần duyệt. Phép thử luật chỉ cho biết luật nào khớp, không gửi tin. Xem [điều kiện kiểm tra lại](../../backend/docs/hybrid-ai/PHUC-AI03-AI05.md).

## 4. Đối chiếu câu trả lời với trích dẫn · Hoàng, Phúc và Huy · 3:10–5:00

1. Hoàng mở **Thử hỏi đáp** ở `/knowledge/documents`. Hỏi lại câu đầu, sau đó đổi thành “Cuối tuần ghé lúc 8 giờ sáng được chứ?” Trong [luồng soạn câu trả lời](../../n8n/workflows/hoang-05-answer-draft.json), chỉ ra bước truy xuất và kiểm tra trích dẫn. BGE-M3 tìm đoạn liên quan, Qwen3 chọn câu có căn cứ. Kiểm tra ID, phiên bản và câu 7h–21h. [Đối chiếu nguyên văn](../../backend/docs/hybrid-ai/HOANG-AI04.md) có thể chuyển cả câu diễn đạt lại cho người duyệt.
2. Hỏi “Mua 10 ly có được giảm giá không?” Khi thiếu nguồn phải yêu cầu người xử lý, không bịa phần trăm. Đây là ca khác với lỗi quá hạn trong ảnh. Nếu câu có nguồn vẫn sai hoặc thiếu trích dẫn, ghi nhận lỗi và dừng duyệt.
3. Phúc mở `/replies`, giải thích cảm xúc, ý định, rủi ro và [giới hạn quyền biên tập viên](bao-ai06/editor-390-source.png). Huy mô phỏng quá hạn riêng. Người duyệt phải thấy khóa gửi. Bất kỳ thông cáo khủng hoảng nào cũng cần người duyệt. Chỉ vào `/alerts` và [luồng khủng hoảng](../../n8n/workflows/phuc-02-crisis.json) để giải thích bước bàn giao.

## 5. Kiểm tra Page tự bình luận PR · Huy · 5:00–6:05

Tại `/studio/pr`, mở nội dung đã duyệt đúng phiên bản. Sang `/planning`, chỉ ô **Comment PR sau khi bài đã đăng**. Dùng bản ghi thử hoặc bằng chứng đã che thông tin. Dừng trước mọi xác nhận đăng và gửi.

Theo [luồng đăng bài](../../n8n/workflows/huy-02-publishing.json) đến khi có xác nhận bài của đúng Page đã đăng theo lịch hệ thống. Mở [luồng gửi PR](../../n8n/workflows/huy-04-pr-delivery.json) và đối chiếu hàng đợi. Chế độ bán tự động chờ thêm xác nhận. Bài ngoài hệ thống, nhầm Page hoặc thay đổi phiên bản không được gửi. Nếu chưa rõ kết quả, đối soát trước để tránh bình luận trùng.

## 6. Phân biệt sinh video và đăng video · Hoàng và Bảo · 6:05–7:20

Mở `/studio/video`. Lần lượt mở [kịch bản có nguồn](../../n8n/workflows/hoang-06-video-script.json), [kiểm tra MP4 do nhà cung cấp trả về](../../n8n/workflows/hoang-07-video-generation.json) và [đăng video đúng lịch](../../n8n/workflows/huy-03-video-publishing.json). Dùng tài sản thử có sẵn để xem trước. Chỉ ra nút **Duyệt bản video này** của người duyệt và **Đặt lịch video** của biên tập viên trên bản đã duyệt. Không bấm tạo video trả phí hay xác nhận đăng Facebook.

**G4 còn mở.** Chỉ ghi đạt sinh video khi có mã tác vụ sinh và MP4 chuyển động thật từ chính tác vụ đó. Clip nhập ngoài, trình chiếu ảnh hoặc bộ sinh giả lập chỉ minh họa phần sau của quy trình. Nếu chưa có tài sản phù hợp, chỉ trình bày sơ đồ và kết quả kiểm thử lịch.

### Kết luận · Bảo · 7:20–8:00

Mở `/settings/ai#usage`. Trong [ảnh giả lập](bao-ai06/admin-1440-usage.png) có ba lượt Ollama và một lượt Gemini mô phỏng, bao gồm một lỗi và một lần chuyển dự phòng. Độ trễ trung bình tính cả lượt lỗi là 4.250 ms. Thiếu đơn giá nên chưa kết luận chi phí. Tại `/insights` phân biệt [hiệu quả phản hồi](../../n8n/workflows/bao-04-reply-effectiveness.json), [khoảng trống tri thức](../../n8n/workflows/bao-05-knowledge-gaps.json) và [hiệu quả video](../../n8n/workflows/bao-06-video-effectiveness.json) với số lần gọi mô hình. Không cộng số liệu Facebook và mô phỏng.

### Bàn giao và chạy lại

| Bằng chứng | Đã kiểm tra | Giới hạn |
| --- | --- | --- |
| [BAO-AI06](BAO-AI06.md) | 6 tổ hợp vai trò và kích thước, 7 ảnh chọn lọc, có tải chậm, trống, lỗi và phục hồi | Chromium, cửa sổ mobile giả lập, dữ liệu thử |
| Nghiệp vụ sáu góp ý | 20 ca backend đạt trên PostgreSQL riêng | AI, Meta và nhà cung cấp video dùng kết quả mô phỏng |
| Kịch bản | 4 ca đạt, đã kiểm tra liên kết ảnh và cấu trúc 15 workflow. Cả 10 trang HTML trả HTTP 200 trên máy riêng | Không xác nhận n8n thực thi, gửi Meta, tính phí Gemini hoặc sinh MP4 thật |

Từ thư mục gốc, chạy `node --test scripts/check-bao-demo.mjs`. Để kiểm tra thêm HTTP, bật Next.js như trong BAO-AI06 rồi đặt `BAO_CHECK_LOCAL_UI=yes` trước lệnh. Để chạy lại 20 ca, dùng Bash, đặt `DATABASE_URL` trỏ đến PostgreSQL thử đã migration và tách biệt hoàn toàn với dữ liệu thật. Loại riêng ca gọi mô hình trực tiếp.

```bash
cd backend || exit 1
NODE_ENV=test RUN_DB_TESTS=true RUN_LOCAL_AI_TESTS=false \
  node --test --test-concurrency=1 --test-skip-pattern='^HOANG-AI04 live ' \
  test/{knowledge-answer,automation-mode,keyword-rules,reply-advice,pr-delivery,video-schedules}.test.js
```

Khi chạy demo trực tiếp, ghi môi trường, mã tác vụ, ID thực thi n8n, phiên bản nguồn, kết quả mong đợi và thực tế từng cảnh. Đánh dấu riêng **đạt thật**, **mô phỏng** hoặc **chưa đạt**. Không lưu cookie, thông tin khách hay khóa dịch vụ trong ảnh và biên bản.
