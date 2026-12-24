# Ollama trên VPS

Bộ dịch vụ này dùng thư mục riêng `/opt/comm-pr-auto/hybrid-ai`. Backend đọc socket Unix qua thư mục đã gắn ở `/run/comm-ai`. Cấu hình máy tính cá nhân vẫn dùng được với giá trị mặc định.

1. Chuẩn bị Ollama CPU ở `vps-models/bin/ollama`, thư viện CPU tương ứng và thư mục mô hình `vps-models/data/models`. Dùng `qwen3:0.6b` và đúng phiên bản `bge-m3` đã cố định trong backend. Chạy thử tải thực tế trước khi chuyển.
2. Giữ `bridge.env` quyền 0600, thư mục cha chỉ root truy cập, thư mục `socket` cho phép nhóm backend 1000 đi qua. Dịch vụ dùng chung khóa nội bộ đã cấp. Không ghi khóa vào Git hoặc tham số dòng lệnh.
3. Chạy `python3 -B -m unittest deploy.ai_vps.test_bridge`. Đặt riêng `bridge.py` và `warm.py` ở `ops/` với quyền đọc cho dịch vụ. Đặt ba unit vào `/etc/systemd/system`, chạy `systemctl daemon-reload` rồi `systemctl enable --now commpr-ollama-vps.service commpr-ai-vps-bridge.socket`. Ollama chỉ lắng nghe tại 127.0.0.1 trên cổng 11438, không dùng đám mây.
4. Đo bộ nhớ, giới hạn CPU, thời gian suy luận và phản hồi các câu cần người duyệt. Xác minh cả hai mô hình qua socket trước khi chuyển. Sau khi đã triển khai backend hỗ trợ chọn mô hình, sao lưu cấu hình. Đặt `HYBRID_AI_QWEN=qwen3:0.6b`, `HYBRID_AI_SOCKET=/run/comm-ai/vps.sock` và giữ `HYBRID_AI_ALLOW_CLOUD=false` trong cấu hình riêng.
5. Khi không có tác vụ đang xử lý, chỉ tạo lại backend bằng đúng image, nạp lại Nginx và kiểm tra sức khỏe, trạng thái model cùng một số câu mẫu. Giữ nguyên dữ liệu và workflow. Nếu cần quay lui, kiểm tra kết nối trước đó và phục hồi bản cấu hình sao lưu, sau đó tạo lại backend rồi nạp lại Nginx.

Nếu dịch vụ không sẵn sàng, nhãn không hợp lệ hoặc thiếu bằng chứng, quy trình chuyển sang người duyệt. Câu hỏi thử không được tạo tin gửi thật.
