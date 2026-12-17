# HUY-OPS01 và HUY-WF07 · Sao lưu và phục hồi

## Runner và lịch

`backup_runner.py` tạo một bộ backup theo ngày Việt Nam. Workflow `commPRBackup07` chạy lúc 02:30 theo giờ Việt Nam hoặc khi người vận hành chạy thủ công trong n8n. Runner chỉ nhận hai yêu cầu có xác thực bằng credential header hiện có của Comm PR.

- `POST /backup` bắt đầu tác vụ hoặc trả lại kết quả của cùng ngày. Request có body bị từ chối.
- `GET /backup/<YYYY-MM-DD>` trả tiến độ hoặc manifest đã kiểm tra. Runner không nhận tham số shell, nguồn, đường dẫn đích hay lệnh restore qua HTTP.

Workflow chờ 90 giây giữa hai lần đọc, tối đa bốn giờ. Nó kiểm tra ngày, thời điểm và SHA-256 của ba mục trong manifest. Lỗi hiển thị trong Executions của n8n. Nếu runner xử lý thất bại, journal của dịch vụ cũng ghi mã lỗi. Một tác vụ bị gián đoạn có thể để lại thư mục `.staging-*` riêng tư. Mỗi ngày có một kết quả cố định để các lần gọi lại không tạo nhiều bộ backup.

| Tệp | Nội dung và kiểm tra |
| --- | --- |
| `postgres.dump` | PostgreSQL custom dump. Runner mở lại catalog bằng `pg_restore --list`. |
| `n8n.tar.gz` | SQLite online snapshot, gồm dữ liệu đã commit trong WAL, và tệp dữ liệu n8n. Runner chạy `PRAGMA integrity_check` và kiểm tra bảng workflow/credential trước khi đóng gói. |
| `media.tar.gz` | Cây `backend/storage`, gồm uploads và media riêng. Runner đọc lại nội dung các mục trong archive. |
| `manifest.json` | Ngày, thời điểm, kích thước và SHA-256 của ba tệp. Runner chỉ công bố cả thư mục sau khi tất cả bước kiểm tra thành công. |

Khóa mã hóa n8n phải được lưu riêng trong kho bí mật. Giữ bản gốc của `N8N_ENCRYPTION_KEY` nếu cấu hình qua biến môi trường. Nếu n8n tự tạo khóa trong `.n8n/config`, lưu tệp đó riêng và giữ quyền 0600. Giữ các cấu hình runtime, thông tin phiên bản image PostgreSQL/n8n và khóa ứng dụng trong kho vận hành riêng để có thể dựng lại môi trường đích.

Các bản sao PostgreSQL, n8n và media được chụp ở các thời điểm khác nhau trong cùng lượt. Khi cần một mốc nhất quán giữa cả ba, tạm dừng các luồng ghi ứng dụng và chạy backup trong cửa sổ bảo trì. Workflow vẫn cần n8n truy cập được runner.

## Cấu hình dịch vụ riêng

Các lệnh dưới đây dành cho lượt triển khai có phê duyệt. Chạy runner bằng tài khoản được đọc bind mount n8n/media và chạy `docker compose exec` với project hiện hữu. Host cần Python 3.12+ và `pg_restore` tương thích định dạng dump của PostgreSQL đang dùng.

1. Tạo thư mục backup riêng quyền 0700. Dùng volume lưu trữ có dung lượng riêng nếu máy chủ có ít đĩa trống. Theo dõi dung lượng và xoay vòng theo chính sách lưu giữ của máy chủ.
2. Tạo tệp 0600 thuộc tài khoản runner, chứa giá trị credential `x-comm-token` của `Comm PR Internal Token`. Lưu trong vùng private và dùng đường dẫn tệp khi chạy runner.
3. Dùng bind IP của Docker host gateway, chỉ cho phép kết nối từ mạng Docker nội bộ. Bản Compose trong repo ánh xạ `host.docker.internal:host-gateway` cho n8n. Với bản Compose đã cài trước đó, thêm cùng mục `extra_hosts` vào override của project và tái tạo riêng container n8n trong cửa sổ vận hành. Giữ mount, image và cấu hình hiện tại của n8n.
4. Đặt lệnh dưới đây làm `ExecStart` trong dịch vụ systemd của runner. Cài mã runner ở đường dẫn riêng do quản trị viên sở hữu. Đặt `Restart=on-failure` và bảo đảm Docker đã sẵn sàng trước khi chạy.

```bash
python3 /opt/commpr-backup/backup_runner.py serve \
  --app "$APP" \
  --n8n "$APP/deploy/runtime/n8n-data" \
  --media "$APP/backend/storage" \
  --root "$BACKUP_ROOT" \
  --token-file "$BACKUP_TOKEN_FILE" \
  --bind "$DOCKER_GATEWAY_IP" --port 8766
```

Workflow dùng URL nội bộ cố định `http://host.docker.internal:8766/backup`. Máy phát triển có thể đặt `BACKUP_RUNNER_URL` là origin riêng khi cài bằng `n8n/scripts/install-local.py`. Giữ giá trị này trong cấu hình runtime. CI/CD mang theo JSON workflow, còn runner trên host được cài và quản lý riêng. Schema PostgreSQL không có migration mới.

## Phục hồi trong môi trường riêng

1. Dùng thư mục đích mới, PostgreSQL riêng đã khởi tạo và n8n cùng phiên bản. Giữ các tiến trình ứng dụng/n8n tắt khi giải nén. Nếu cần khởi động n8n từ dữ liệu thật để nghiệm thu, cô lập mạng và webhook, rồi vô hiệu hóa các workflow đã xuất bản trong bản sao trước khi chạy.
2. Kiểm tra bộ backup trước khi dùng. Sau đó phục hồi vào DB kiểm thử **trống**. Chỉ rõ socket hoặc host và port của DB cô lập.

```bash
python3 deploy/backup_runner.py verify "$BACKUP_BUNDLE"
pg_restore --exit-on-error --single-transaction --no-owner --no-acl \
  --host "$RESTORE_PG_HOST" --port "$RESTORE_PG_PORT" \
  --username "$RESTORE_PG_USER" --dbname "$RESTORE_PG_DB" \
  "$BACKUP_BUNDLE/postgres.dump"
```

3. Giải nén `n8n.tar.gz` vào thư mục n8n trống và `media.tar.gz` vào thư mục cha của `storage` bên đích. Dùng chế độ trích xuất an toàn của Python. Cấp lại khóa n8n từ kho bí mật nếu cần giải mã credential.

```bash
python3 - "$BACKUP_BUNDLE" "$RESTORE_N8N_DIR" "$RESTORE_MEDIA_PARENT" <<'PY'
from pathlib import Path
import sys
import tarfile

bundle, n8n, media = map(Path, sys.argv[1:])
for name, target in (("n8n.tar.gz", n8n), ("media.tar.gz", media)):
    target.mkdir(mode=0o700, parents=True, exist_ok=False)
    with tarfile.open(bundle / name, "r:gz") as archive:
        archive.extractall(target, filter="data")
PY
```

4. Kiểm tra truy vấn mẫu trong PostgreSQL, `PRAGMA integrity_check` và ID workflow/credential trong SQLite, cùng checksum media sau giải nén. Chỉ đánh dấu restore đạt khi dữ liệu đọc lại từ đích khớp nguồn.

Để tự diễn tập với dữ liệu mẫu, đưa bộ công cụ máy chủ PostgreSQL vào `PATH`, rồi chạy từ gốc repo.

```bash
python3 -m unittest -v deploy/test_backup_runner.py
node --test backend/test/backup-workflow.test.js
```

Bài Python tạo hai PostgreSQL dùng Unix socket khác nhau, một runner loopback và bản sao SQLite/media. Bài test kiểm tra WAL, gọi lặp, xác thực, lỗi nguồn thiếu, phát hiện archive bị sửa và dữ liệu sau restore.
