# Quản lý dung lượng VPS

Bộ này chạy độc lập với [tác vụ dọn image sau deploy](../IMAGE_RETENTION.md). Commit mã không tự cài công cụ, đổi phiên bản đang chạy hay kích hoạt dọn. Mục tiêu vận hành là 10 GiB trống, ngưỡng cảnh báo là 8 GiB. Bộ nhận deploy kiểm tra riêng mức tối thiểu 6 GiB.

| Phụ trách | Hạng mục | Cách hoạt động |
|---|---|---|
| Huy · HUY-DISK04 | Docker Build Cache | Lệnh thủ công, mặc định chỉ xem. Khi được yêu cầu, dọn cache build không sử dụng từ một giờ trở lên. |
| Hoàng · HOANG-DISK01 | Sao lưu theo ngày | Giữ ít nhất 7 bộ đã xác minh, không chuyển bộ chưa đủ 7 ngày theo giờ Việt Nam. |
| Huy · HUY-DISK05 | Nhật ký hệ thống | Giới hạn journal lưu trên đĩa ở 500 MiB và journal trong RAM ở 100 MiB. |
| Phúc · PHUC-DISK02 | Sao lưu deploy | Giữ 5 bộ gần nhất, bản chạy, rollback, phiên bản trong biên nhận dọn image và bộ SQLite n8n gần nhất. Có thể giữ nhiều hơn 5 bộ. |
| Bảo · BAO-DISK03 | Dung lượng thấp | VPS kiểm tra mỗi 5 phút, ghi journal và thông báo khi đăng nhập. Máy nhận kiểm tra mỗi 10 phút và cảnh báo trên desktop khi dưới 8 GiB, nhắc sau một ngày nếu còn thấp. |

## Cơ chế chuyển bản sao

Máy nhận dùng SSH đã xác thực máy chủ. Nó tải vào thư mục tạm riêng, đối chiếu kích thước và SHA-256, đọc dump bằng `pg_restore`, kiểm tra SQLite và đọc các kho nén. Sau khi lưu bền vững bản sao và biên nhận, máy nhận mới gửi xác nhận cho VPS. Máy chủ tính lại danh sách và kiểm tra lần cuối dưới khóa của tiến trình dọn image và deploy. Nếu bản sao không khớp hoặc SSH ngắt trước khi VPS nhận xác nhận, tệp gốc vẫn ở VPS. Nếu mất kết nối sau khi gửi xác nhận, chạy lại `plan` và đối chiếu `/var/lib/commpr-storage/last-transfer.json` cùng thư mục nguồn. Biên nhận trên VPS được ghi trước khi gỡ tệp.

Nếu lệnh `plan` báo `release not settled`, kiểm tra trạng thái deploy, `current.json` và thư mục `cd/incoming`. Gói còn sót sau một lần deploy lỗi cũng khiến công cụ tạm dừng xoay vòng. Xác minh với người phụ trách triển khai trước khi xử lý gói đó rồi chạy lại `plan`.

Tác vụ chỉ chuyển các bộ ngày gồm manifest, PostgreSQL, n8n và media. Với thư mục deploy hợp lệ, chỉ chuyển `database.dump`, `n8n.sqlite` nếu có và bản sao `images.json`. Máy chủ giữ nguyên `images.json` để xác minh lịch sử image và luôn giữ cấu hình riêng tại chỗ. Tác vụ không xoay vòng bản sao thủ công, migration, dữ liệu gốc, volume hoặc thư mục của tác vụ dọn image. Cần bảo quản riêng khóa n8n như trong [hướng dẫn sao lưu](../BACKUP_RUNBOOK.md).

## Cài trên VPS

Dùng Python 3.12 trở lên, systemd, Docker, bộ nhận deploy, trình sao lưu và biên nhận dọn image đã khởi tạo. Chạy từ thư mục này với quyền root. Trước khi thay thế một bản cài, sao lưu cấu hình hiện có, dữ liệu và các image cần giữ, rồi xác minh bản sao ngoài VPS.

```bash
set -eu
install -d -m 0700 /var/lib/commpr-storage
install -m 0700 storage.py /usr/local/sbin/commpr-storage
install -m 0755 95-commpr-storage /etc/update-motd.d/
install -m 0644 commpr-storage.service commpr-storage.timer /etc/systemd/system/
systemd-analyze verify ./commpr-storage.service ./commpr-storage.timer
systemctl daemon-reload
systemctl enable --now commpr-storage.timer
systemctl start commpr-storage.service
/usr/bin/python3 -IB /usr/local/sbin/commpr-storage status
/usr/bin/python3 -IB /usr/local/sbin/commpr-storage plan
```

### Giới hạn nhật ký

Chạy `journalctl --sync` và `journalctl --rotate` để chốt nhật ký. Sao lưu những tệp đã đóng cùng cấu hình ra ngoài VPS và xác minh SHA-256 trước khi thực hiện các lệnh dưới đây. Việc áp dụng giới hạn có thể xóa các nhật ký cũ. Mốc 460 MiB dành chỗ cho tệp đang ghi.

```bash
set -eu
journalctl --vacuum-size=460M
mkdir -p /etc/systemd/journald.conf.d
install -m 0644 90-commpr-limit.conf /etc/systemd/journald.conf.d/
systemctl restart systemd-journald.service
systemctl is-active systemd-journald.service
journalctl --disk-usage
```

### Dọn cache build một lần

Chạy khi không build hoặc deploy. Trước khi áp dụng, xác minh bản sao ngoài máy chủ của image hiện hành và rollback. Đặt `BUNDLE` thành đường dẫn tuyệt đối tới bộ dữ liệu đã tạo bằng `backup_runner.py`, gồm manifest và ba tệp dữ liệu. Lệnh áp dụng gọi lại runner để kiểm tra bộ này, kiểm tra image được bảo vệ, lấy khóa và đối chiếu danh sách image, container, volume sau khi dọn. Không có lịch tự xóa cache.

```bash
/usr/bin/python3 -IB /usr/local/sbin/commpr-storage cache
/usr/bin/python3 -IB /usr/local/sbin/commpr-storage cache --apply --backup "$BUNDLE"
```

## Cài trên máy nhận Ubuntu

Dùng tài khoản cá nhân có SSH tới VPS với quyền chạy công cụ máy chủ. Cần `pg_restore` tương thích phiên bản PostgreSQL, Python, systemd người dùng và `notify-send`. Dùng thư mục `.local` riêng của dự án đã được Git bỏ qua. Đảm bảo có khóa tại `vps-access/id_ed25519` bên trong thư mục đó và đã xác minh khóa công khai của máy chủ trong known_hosts.

Từ thư mục `deploy/capacity` đặt biến `COMMPR_VPS_SSH` thành bí danh SSH hoặc địa chỉ dạng `user@hostname` của bạn. Khi nâng cấp, giữ đúng thư mục `.local` đang có bản sao cũ.

```bash
set -eu
umask 077
: "${COMMPR_VPS_SSH:?Cần đặt đích SSH trong môi trường cục bộ}"
export COMMPR_LOCAL_ROOT="$(cd ../.. && pwd)/.local"
install -d -m 0700 "$HOME/.local/lib/commpr-capacity" "$HOME/.config/commpr"
mkdir -p "$HOME/.config/systemd/user"
install -m 0700 offsite.py "$HOME/.local/lib/commpr-capacity/"
printf 'COMMPR_LOCAL_ROOT="%s"\nCOMMPR_VPS_SSH="%s"\n' "$COMMPR_LOCAL_ROOT" "$COMMPR_VPS_SSH" > "$HOME/.config/commpr/offsite.env"
chmod 0600 "$HOME/.config/commpr/offsite.env"
export COMMPR_VPS_SSH
python3 -IB "$HOME/.local/lib/commpr-capacity/offsite.py" copy
```

Chế độ `copy` chỉ tải và xác minh. Kiểm tra các tệp ở `$COMMPR_LOCAL_ROOT/backups/vps-offsite` trước khi bật xoay vòng. Chế độ `rotate` chạy ngay một lượt, còn `scheduled` kiểm tra cảnh báo rồi thử xoay sau ít nhất 6 giờ kể từ lượt thành công, ngoài khoảng 02–07 giờ Việt Nam. Kho cục bộ không tự xóa các bản cũ. Tác vụ kiểm tra dung lượng để chừa ít nhất 3 GiB trên máy nhận khi tải.

```bash
install -m 0644 commpr-offsite.service commpr-offsite.timer "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable --now commpr-offsite.timer
systemctl --user list-timers commpr-offsite.timer
journalctl --user -u commpr-offsite.service -n 20 --no-pager
```

Để tạm dừng xoay vòng, chạy `systemctl --user disable --now commpr-offsite.timer` và đợi lượt đang chạy kết thúc. Cảnh báo trên VPS hoạt động độc lập. Nếu máy nhận mất kết nối lâu, kiểm tra `df -h /opt/comm-pr-auto/cd` trước lần deploy kế tiếp.

## Kiểm thử

Chạy từ thư mục gốc dự án, không cần SSH hay Docker đang hoạt động.

```bash
python3 -B -m unittest deploy.capacity.test_storage deploy.capacity.test_offsite
```
