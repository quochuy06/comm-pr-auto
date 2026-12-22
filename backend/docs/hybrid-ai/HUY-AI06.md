# HUY-AI06 · Khởi động, dừng và phục hồi Hybrid AI

Dùng cho hệ thống đã cài dịch vụ trên laptop và VPS. Trên máy mới, cần khôi phục riêng cấu hình systemd, khóa và quyền socket. Xem [thiết lập cầu nối](HUY-AI02-AI03.md) cho cấu hình thử độc lập. Tránh chạy hai đường hầm cùng trỏ tới một socket.

## Trước buổi demo

1. Giữ laptop thức và kết nối mạng. Tại tài khoản đã cài dịch vụ, kiểm tra tự khởi động và nạp model.

```bash
loginctl show-user "$USER" -p Linger
systemctl --user is-enabled commpr-ai-tunnel.service commpr-ollama-ready.timer
systemctl --user start commpr-ai-tunnel.service
systemctl --user is-active ollama-local.service commpr-ai-bridge.service commpr-ai-tunnel.service
systemctl --user list-timers commpr-ollama-ready.timer
ollama list
ollama ps
```

2. Kỳ vọng `Linger=yes`, hai mục `enabled`, ba dịch vụ `active`, Qwen3 4B Instruct và BGE-M3 đều có mặt. Sau khi tắt tự khởi động, bật lại bằng `systemctl --user enable --now commpr-ai-tunnel.service commpr-ollama-ready.timer`. Dịch vụ nạp trước chạy một lần trước cầu nối và có thể về `inactive` khi xong. Timer kiểm tra mỗi 90 giây, gia hạn 30 phút khi còn dưới 165 giây hoặc nạp model nếu đủ RAM.
3. Ollama nghe trên `127.0.0.1:11434`, cầu nối xác thực trên `127.0.0.1:21435`. SSH ngược chuyển socket của VPS vào cầu nối. Backend thấy `/run/comm-ai/bridge.sock` qua thư mục gắn chỉ đọc. Giữ khóa ngoài Git và giữ xác minh máy chủ SSH. Không công khai hai cổng này.
4. Dùng tài khoản quản trị mở `/settings/ai` và kiểm tra cả hai model. BGE-M3 tạo vector tra nguồn, Qwen3 phân loại hoặc soạn nháp. Xem [phép đo hai câu có trích dẫn](HUY-AI05.md) để thử suy luận và callback với dữ liệu riêng. Kiểm tra trạng thái dưới đây chỉ gọi `/status`.

## Mô phỏng mất kết nối an toàn

Từ gốc bản mã có script, dùng bí danh SSH đã cấu hình. Trên VPS có nhiều dự án, chọn chính xác container backend theo nhãn Compose và phiên bản phát hành.

```bash
ssh "$VPS_SSH_ALIAS" 'docker ps --filter label=com.docker.compose.service=backend --format "{{.ID}} {{.Names}} {{.Image}}"'
read -rp 'ID container backend đã đối chiếu: ' backend
if [[ "$backend" =~ ^[0-9a-f]{12}$ ]]; then
  ssh "$VPS_SSH_ALIAS" "docker exec -i -e DEMO_OFFLINE=true $backend node --input-type=module" < backend/scripts/check-hybrid-runtime.mjs
fi
```

Trong môi trường backend riêng đã cấu hình, chạy `DEMO_OFFLINE=true node scripts/check-hybrid-runtime.mjs` từ thư mục backend. Bỏ biến này nếu chỉ kiểm tra lúc khởi động. Mã thoát 0 đòi hỏi nhà cung cấp Ollama, cloud tắt và cả hai model sẵn sàng. Khi diễn tập, chỉ tiến trình kiểm tra đổi sang socket tạm rồi khôi phục cấu hình ban đầu. Người dùng khác vẫn truy cập bình thường.

| Trạng thái | Kết quả trên backend VPS bản `d2fb3ce` ngày 22/12/2026 | Thời gian |
|---|---|---:|
| initial | 2/2 sẵn sàng | 48 ms |
| isolated-offline | 0/2, `LOCAL_UNAVAILABLE`, cloud tắt | 3 ms |
| restored | 2/2 sẵn sàng | 41 ms |

Nếu lỗi, giữ bản nháp cho người duyệt. Không bật tự gửi để thử lại. Kiểm tra nhánh lỗi và chống gọi lặp bằng [bộ thử gián đoạn](HUY-AI05.md).

## Dừng và khôi phục trên laptop

- Dừng kết nối bằng `systemctl --user stop commpr-ai-tunnel.service`. Cầu nối và bộ nạp trước cũng dừng. Ollama vẫn phục vụ ứng dụng cục bộ. Nếu không còn ai dùng, chạy thêm `systemctl --user stop ollama-local.service`. Dùng lệnh khởi động ở trên để mở lại.
- Sau khi đổi mạng, nếu quá 90 giây vẫn mất kết nối, xem `journalctl --user -u commpr-ai-tunnel.service -u commpr-ai-bridge.service -u commpr-ollama-ready.service -n 50`. Kiểm tra SSH, quyền và đường dẫn socket. Khi mạng đã ổn, chạy `systemctl --user restart commpr-ai-tunnel.service`, kiểm tra lại từ VPS. Không xóa socket đang có tiến trình sử dụng.
- Khi quá hạn, xem `free -h`, `ollama ps` và hàng đợi. Hai model dùng khoảng 4,4 GB, cần thêm bộ nhớ cho tiến trình và cache. Nếu đủ bộ nhớ mà model chưa nạp, chạy `systemctl --user start commpr-ollama-ready.service`. Mỗi lượt backend vẫn có giới hạn 15 giây. Dừng gửi thêm khi quá tải và đối chiếu mã yêu cầu trước khi thử lại.

## n8n và phục hồi trên VPS

- Kiểm tra `/healthz/readiness` của n8n, lịch sử execution và callback. Xem `systemctl status commpr-n8n-guard.timer` và `journalctl -u commpr-n8n-guard.service -n 50`. Cấu hình đã kiểm tra với n8n 2.50.9 giới hạn 4 lượt production đồng thời, timeout mặc định 600 giây, thời gian dừng 60 giây và khôi phục sự kiện ở chế độ `simple`.
- Timer kiểm tra khoảng hai phút một lần. Chỉ 9 workflow chạy theo lịch đã xác minh mới thuộc diện tự phục hồi. Cần hai lần liên tiếp phát hiện lượt 15 phút đến 6 giờ chưa có kết quả node, có lỗi ghi SQLite và có lượt mới thành công. Hoãn nếu còn tác vụ khác, đang gửi, triển khai hoặc thiếu chỗ. Kiểm tra lại điều kiện khi đổi image.
- Trước khi khởi động lại riêng n8n, dịch vụ lưu bản SQLite đã kiểm tra tại `/var/lib/commpr-n8n-guard/latest-pre-recovery.sqlite.gz`. Giới hạn một lần mỗi 6 giờ. Nếu không xác nhận được phục hồi, kiểm tra thủ công. Ca 11 lượt cũ dùng bản sao và mô phỏng khởi động lại. Không gây khóa để trình diễn trên VPS.
- Bảo trì có thể tạm dừng bằng `systemctl disable --now commpr-n8n-guard.timer`. Đợi dịch vụ đang chạy hoàn tất. Sao lưu PostgreSQL, n8n gồm cấu hình, khóa mã hóa, SQLite nhất quán và media theo [quy trình sao lưu](../../../deploy/BACKUP_RUNBOOK.md). Không xóa WAL hoặc sửa trạng thái execution trực tiếp. Đối soát mọi lượt gửi chưa rõ trước khi phát lại. Sau bảo trì, kiểm tra readiness, một chu kỳ lịch và bật lại bằng `systemctl enable --now commpr-n8n-guard.timer`.
