# BAO-AI06 · Kiểm tra giao diện Hybrid AI theo vai trò

**Đạt 6/6 tổ hợp** trên Chromium, với cửa sổ desktop 1.440 × 1.024 và mobile 390 × 844. Mỗi ảnh chụp toàn trang nên chiều dài có thể lớn hơn cửa sổ. Trình duyệt chạy bản dựng production của Next.js, đi qua API Express và PostgreSQL riêng. Tên, câu hỏi, kết quả AI, nguồn và lượt gọi trong ảnh đều là **dữ liệu giả lập**.

| Vai trò | Bình luận có nguồn, bán tự động | Messenger quá hạn, tự động | Desktop | Mobile |
| --- | --- | --- | --- | --- |
| Quản trị viên | Mở nguồn, sửa rồi hủy, nút duyệt khả dụng | Khóa duyệt | Đạt | Đạt |
| Người duyệt | Mở nguồn, sửa rồi hủy, nút duyệt khả dụng | Khóa duyệt | Đạt | Đạt |
| Biên tập viên | Xem nguồn, ẩn sửa, duyệt và từ chối | Chỉ xem | Đạt | Đạt |

### Bằng chứng để trình bày

1. Trên `/replies`, chọn **Bình luận**. Mở [nguồn của quản trị viên](bao-ai06/admin-1440-source.png). Đối chiếu giờ mở cửa trong bản nháp với FAQ 01, phiên bản 2. Đổi sang [biên tập viên](bao-ai06/editor-390-source.png) để xem giới hạn thao tác.
2. Chọn **Messenger**. [Người duyệt trên điện thoại](bao-ai06/reviewer-390-timeout.png) thấy cảnh báo phân loại quá hạn, thiếu nguồn và nút duyệt bị khóa dù chế độ là tự động. Kịch bản chỉ mở và hủy chỉnh sửa ở ca có nguồn. Không gửi quyết định tới khách.
3. Với người duyệt, lọc **Từ chối**. [Đang tải](bao-ai06/reviewer-390-loading.png) thay ngay dữ liệu cũ, sau đó xuất hiện [danh sách trống](bao-ai06/reviewer-390-empty.png). Chọn **Đã duyệt** để xem [lỗi HTTP 503](bao-ai06/reviewer-390-error.png). Chọn lại **Chờ xử lý** để khôi phục ca bị khóa. Cả hai kích cỡ đều đạt. Mọi ảnh đều được kiểm tra tràn ngang toàn trang.
4. Mở [thống kê AI](bao-ai06/admin-1440-usage.png) tại `/settings/ai#usage`. Bốn bản ghi gồm BGE-M3 150 ms, hai lượt Qwen3 1.050 và 15.000 ms (một lượt lỗi), một lượt Gemini giả lập 800 ms khi chuyển dự phòng. Cả ba vai trò đều thấy **4 lượt, 3 thành công, 1 lỗi, 1 chuyển dự phòng, trung bình 4.250 ms**. Chi phí hiển thị “Chưa đủ dữ liệu”. Trạng thái hiện tại dùng socket thử bị ngắt, độc lập với bốn bản ghi lịch sử.

### Chạy lại trên máy riêng

Dùng Node.js 22.23, Python 3, PostgreSQL có pgvector, `@playwright/cli` 0.1.25 và Chromium. Cài `playwright-cli` vào PATH hoặc đặt `PWCLI` bằng đường dẫn tuyệt đối tới tệp thực thi. Có thể đặt `CHROMIUM_PATH` nếu Chromium ở vị trí khác mặc định. Chạy trong bản sao sạch, không có khóa Meta hoặc Gemini.

Từ thư mục gốc, chạy ở cửa sổ thứ nhất và để Next.js tiếp tục phục vụ.

```bash
cd frontend
npm ci
NEXT_TELEMETRY_DISABLED=1 BACKEND_URL=http://127.0.0.1:29524 npm run build
cp -r .next/static .next/standalone/.next/
cp -r public .next/standalone/
HOSTNAME=127.0.0.1 PORT=29624 node .next/standalone/server.js
```

Ở cửa sổ thứ hai, tạo cơ sở dữ liệu **mới, rỗng** tên `commpr_bao_demo` trên localhost. Đặt `DATABASE_URL` của cơ sở dữ liệu này trong môi trường riêng trước khi chạy migration. Kiểm tra đúng tên và máy chủ trước khi tiếp tục. Từ thư mục gốc chạy lần lượt các lệnh sau.

```bash
set -e
( cd backend && npm ci && npm run db:generate && npm run db:migrate )
NODE_ENV=test BAO_DISPOSABLE_UI=yes python3 scripts/bao-ai06.py
```

[Trình chạy](../../scripts/bao-ai06.py) mở [API thử](../../backend/scripts/bao-ai06-demo.mjs) trên 127.0.0.1 cổng 29524. API từ chối cơ sở dữ liệu ngoài danh sách thử, kiểm tra bốn bảng rỗng, tạo phiên ngắn hạn, chỉ phục vụ bốn đường dẫn GET và dọn bản ghi do nó tạo khi kết thúc. Dừng Next.js bằng Ctrl+C. Kết quả đúng có sáu dòng PASS theo vai trò và một dòng xác nhận dọn dữ liệu. Bộ 24 ảnh ở `.local/bao-ai06/output/playwright/`. Chỉ chia sẻ ảnh đã rà soát, giữ riêng toàn bộ tệp trạng thái và nhật ký.

**Phạm vi** gồm giao diện, quyền hiển thị, đọc API và phép tổng hợp. Các ca chậm, HTTP 503, mất kết nối và quá hạn do bộ thử tạo. Không đo tốc độ mô hình, không gọi n8n, Ollama, Gemini hoặc Meta. Chưa kiểm tra trên thiết bị di động vật lý hay trình duyệt khác.
