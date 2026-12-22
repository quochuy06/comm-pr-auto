# HUY-INT01 · Tích hợp 28 workflow cuối kỳ

Mỗi người phụ trách 7 workflow. [Bảng bằng chứng](FINAL_EVIDENCE.md) ghi ID triển khai, kết quả theo từng môi trường và phạm vi kiểm chứng. Khi trình bày, dùng [kịch bản sáu góp ý](../frontend/docs/BAO-QA01.md) và [bộ ảnh theo vai trò](../frontend/docs/BAO-AI06.md).

| Người phụ trách | Nhánh | Bước trình diễn |
|---|---|---|
| Huy | `feat/huy-publishing-operations` | [Khởi động, mất kết nối và phục hồi](../backend/docs/hybrid-ai/HUY-AI06.md), đối chiếu job và execution |
| Hoàng | `feat/hoang-knowledge-video` | [24 câu thử](../backend/docs/hybrid-ai/HOANG-AI06.md), trích dẫn đúng Page và xử lý câu hỏi thiếu thông tin |
| Phúc | `feat/phuc-community-policy` | [Hai kênh và ba chế độ](../backend/docs/hybrid-ai/PHUC-AI07.md), chặn gửi khi mất nguồn hoặc rủi ro |
| Bảo | `feat/bao-ui-reporting` | Quyền duyệt, số lượt AI, thời gian, lỗi và chi phí chưa biết |

## Luồng dữ liệu

Mũi tên biểu thị phụ thuộc dữ liệu hoặc sự kiện qua API, PostgreSQL và hàng đợi. Các lịch quét chạy độc lập. Hệ thống dùng credential n8n riêng cho API nội bộ và dịch vụ AI. Người duyệt đăng nhập ứng dụng bằng phiên có phân quyền.

```mermaid
flowchart TD
  file[FAQ và tài liệu] --> H3[HOANG-WF03 Nhập tệp] --> H4[HOANG-WF04 Kiểm tra nguồn]
  file --> H4 --> KB[(Tri thức đã duyệt)]
  KB --> search[Backend tra nguồn đúng Page và phiên bản]
  ask[Thử hỏi đáp] --> H5[HOANG-WF05 Soạn trả lời có nguồn]
  H5 --> search --> bridge[Cầu nối qua SSH]
  bridge --> embed[BGE-M3 tìm kiếm vector]
  bridge --> qwen[Qwen3 phân loại và chọn câu]
  search --> verify[Backend kiểm tra nguồn và callback]
  verify --> answer[Kết quả hỏi đáp nội bộ]
  KB --> Y1[HUY-WF01 Kế hoạch] --> H1[HOANG-WF01 Nội dung]
  KB --> H1 --> H2[HOANG-WF02 Ảnh và vision] --> post[Bài đã duyệt]
  KB --> B1[BAO-WF01 Chuyển thể]
  post --> B1 --> draft[Bản nháp cần duyệt]
  post --> Y2[HUY-WF02 Đăng bài theo lịch] --> Y4[HUY-WF04 Bình luận PR]
  post --> H6[HOANG-WF06 Kịch bản] --> accept[Chấp nhận kịch bản]
  accept --> H7[HOANG-WF07 Sinh video] --> video[Duyệt MP4 và đặt lịch]
  video --> Y3[HUY-WF03 Đăng Reel]
  Y2 --> B3[BAO-WF03 Đồng bộ số liệu]
  Y3 --> B3
  B3 --> B2[BAO-WF02 Báo cáo chiến dịch]
  Y4 --> B2
  Y3 --> B6[BAO-WF06 Hiệu quả video]
  H7 --> B6
  B3 --> B6
  P1[PHUC-WF01 Bình luận] --> P2[PHUC-WF02 Khủng hoảng] --> review[Người duyệt]
  P1 --> classify[Backend phân loại]
  P3[PHUC-WF03 Messenger] --> classify
  classify --> bridge
  classify --> P4[PHUC-WF04 Luật từ khóa]
  P4 -->|Cần tra cứu| H5
  verify -->|Tư vấn| P5[PHUC-WF05 Cổng duyệt]
  P4 -->|Kết quả luật| P5 --> review
  P5 -->|AUTO hợp lệ| P6[PHUC-WF06 Gửi phản hồi]
  review -->|Phản hồi được duyệt| P6
  P5 --> P7[PHUC-WF07 Quá hạn] --> B7[BAO-WF07 Bản tin]
  P4 --> B5[BAO-WF05 Khoảng trống tri thức]
  P6 --> B4[BAO-WF04 Hiệu quả tư vấn]
  P6 -->|Bình luận thuộc chiến dịch| B2
  Y2 & Y3 & Y4 & P6 -->|Kết quả chưa rõ| Y6[HUY-WF06 Đối soát]
  Y5[HUY-WF05 Kết nối Page] --> ops[Vận hành]
  Y7[HUY-WF07 Kiểm tra sao lưu] --> ops
```

### Đọc luồng tư vấn

1. Bình luận và Messenger có cấu hình riêng. Khi tắt kênh, dừng ngay ở đầu vào. Nhánh tư vấn của Phúc 01 và 03 yêu cầu backend phân loại theo ID. Phúc 04 xét rủi ro và luật trước khi chuyển sang Hoàng 05. Câu hỏi nội bộ trên trang tri thức đi thẳng đến Hoàng 05.
2. Backend lấy câu hỏi đã lưu, kiểm tra chính sách, tìm nguồn và gọi model cục bộ khi đủ điều kiện. Không trả giá thay cho xác nhận tồn kho. Thiếu hoặc mâu thuẫn nguồn, lỗi AI và nguy cơ khủng hoảng đều cần người xử lý. Đối chiếu `requestId`, `jobId`, `attemptId`, Page, mã và phiên bản nguồn theo [hợp đồng n8n](../backend/docs/hybrid-ai/HUY-AI04.md).
3. Cổng Phúc 05 xác minh lại trước khi cho qua. SEMI_AUTO chờ duyệt. Phúc 06 kiểm tra lại quyền gửi, kênh và hiệu lực nguồn. Nếu kết quả gửi chưa rõ, chuyển đối soát. Sơ đồ không xác nhận đã bật gửi trên bất kỳ Page nào.

## Cài và kiểm tra ở môi trường riêng

1. Dùng bản tích hợp đầy đủ, bản sao mã nguồn sạch, PostgreSQL mới và thư mục media trống. Không sao chép tệp cấu hình thật. Trỏ `DATABASE_URL` vào DB thử, `N8N_BASE_URL` vào n8n riêng, dùng giá trị thử cho `N8N_CALLBACK_SECRET`. Không chạy worker kết nối mạng xã hội trên dữ liệu kiểm thử.
2. Từ gốc dự án chạy `node scripts/check-final-workflows.mjs`. Kỳ vọng 28 JSON, 28 ID riêng, 22 webhook có xác thực, 16 trigger theo lịch và 343 node đi được từ trigger. Chạy thêm `node --test scripts/check-final-workflows.test.mjs scripts/check-bao-demo.mjs` để kiểm tra cả các trường hợp lỗi và liên kết demo. Chạy `node n8n/scripts/build-workflows.mjs` trong bản sao, đối chiếu lại SHA-256 của từng tệp với lần trước. Lệnh tạo lại ghi đè JSON trong bản sao.
3. Trong backend cài theo lockfile, chạy `npm run db:generate` và `npm run db:migrate` trên DB thử. Chạy `RUN_DB_TESTS=true node --test --test-concurrency=1 test/*.test.js`. Từ gốc chạy `python3 -m unittest discover -s deploy`. Trong frontend chạy `npm run lint`, `npm run build`, sau đó `npx tsc --noEmit`. Tránh chạy TypeScript lúc Next.js đang tạo lại thư mục kiểu.
4. Cài n8n riêng bằng ID trong [deployment-ids.json](deployment-ids.json), tạo credential thử tại môi trường đích. Để lịch tự động tắt trong lúc thử. Thay đích HTTP ngoài bằng dịch vụ mô phỏng nội bộ trên bản sao. Đối chiếu trạng thái thực thi và callback theo job. HTTP 200 của webhook tiếp nhận sớm chỉ chứng minh yêu cầu đã được nhận.
5. Kiểm tra quyền, nguồn, phiên bản và kết quả chờ duyệt trước khi tạo bản nháp. Khi thử lại, giữ nguyên mã yêu cầu bên cung cấp nếu tác vụ đã gửi. `UNCERTAIN` cần đối soát trước khi xử lý tiếp. Thông cáo khủng hoảng luôn cần người duyệt.

## Bàn giao và khôi phục

- Lượt này không phát sinh migration. Khi được phép triển khai, kiểm tra [quy trình CI/CD](../deploy/CICD.md) và [lịch sử migration](../deploy/MIGRATIONS.md) theo SHA phát hành. So với `d2fb3ce`, đợt bàn giao này giữ nguyên JSON và ID triển khai. Thay đổi xử lý rủi ro, câu không dấu và tồn kho nằm ở backend.
- Trước khi cập nhật, giữ bản sao DB, n8n, khóa mã hóa và media theo [runbook sao lưu](../deploy/BACKUP_RUNBOOK.md). Kiểm tra manifest và phục hồi vào môi trường trống. Không nhập bản thử chứa endpoint mô phỏng lên VPS.
- Sau triển khai, so sánh ID, số workflow hoạt động, webhook, phiên bản đã publish và quyền truy cập. Nếu bản mới lỗi, dừng lịch liên quan, giữ bằng chứng các lệnh đã gửi rồi quay lại bản ứng dụng và workflow tương thích theo [runbook VPS](../deploy/VPS_RUNBOOK.md). Chỉ phục hồi dữ liệu khi có sự cố dữ liệu được xác nhận. Không xóa lịch sử thực thi.
