# Dọn image ứng dụng trên VPS sau deploy

Tác vụ chạy độc lập trên VPS bằng systemd. Nó dùng biên nhận `/opt/comm-pr-auto/cd/current.json` mà `commpr-cd` ghi sau khi chuyển phiên bản, kiểm tra ứng dụng và đồng bộ n8n. Máy của người vận hành có thể tắt.

## Điều kiện để dọn

1. `commpr-image-retention.path` theo dõi thay đổi của biên nhận. Timer kiểm tra sau 90 giây kể từ khi bật và thử lại sau mỗi 3 phút tính từ lúc dịch vụ kết thúc. Bản đã xử lý được bỏ qua trước khi gọi Docker hoặc GitHub.
2. Chỉ chấp nhận bản phát hành tự động có thông tin trùng với `backups/<deployedAt>/images.json` và có bản dump PostgreSQL của lần deploy đó. Tác vụ tra cứu công khai workflow `build-push.yml` trên GitHub, yêu cầu đúng SHA, nhánh main, sự kiện push hoặc workflow_dispatch, khoảng thời gian khớp và kết quả thành công. Cả 6 URL trong workflow phải trả về 200 đúng đích. Nếu kho chuyển sang riêng tư hoặc GitHub bị lỗi, tác vụ sẽ dừng và thử lại.
3. Đối chiếu container, mount và các tag rollback theo ID đầy đủ. Giữ cặp đang chạy, cặp ngay trước khi chuyển phiên bản và cặp thành công gần nhất khác bản đang chạy. Có thể giữ thêm image khi deploy lại cùng SHA, khi bản trung gian lỗi hoặc khi một container đã dừng còn tham chiếu image.
4. Chỉ xét hai kho `comm-pr-backend` và `comm-pr-frontend`. Cần có lịch sử CD kèm tag phiên bản hợp lệ. Bỏ qua image có alias lạ, image của gói đang chờ và image không rõ nguồn gốc.
5. Nếu cần dọn, tạo bản sao mới bằng runner trên VPS. Kiểm tra dump PostgreSQL, bản SQLite n8n tạo qua online backup, tệp cấu hình n8n riêng, media và bản Docker save của toàn bộ tag cần gỡ. Đọc lại từng blob, manifest và tag. Tác vụ dừng ghi image nếu còn dưới 3 GiB dự phòng. Bộ nhận deploy vẫn yêu cầu trống ít nhất 6 GiB.
6. Sau khi sao lưu, xác minh lại GitHub, URL và trạng thái Docker. Chỉ giữ khóa `deployment.lock` cho lần kiểm tra cuối và gỡ từng tag bằng `docker image rm --no-prune`. Nếu engine để lại ID không còn tag, chỉ xét đúng ID đã lưu và kiểm tra lại tham chiếu. Tác vụ không dùng force, prune toàn hệ thống, xóa volume hoặc khởi động lại dịch vụ.

## Cài trên VPS đã có commpr-cd và commpr-backup

Dùng Python 3.12, Docker cùng kho ảnh containerd hỗ trợ Docker save dạng OCI, curl, systemd và runner riêng ở `/opt/commpr-backup`. Giữ bản sao dữ liệu cùng image đang chạy và rollback ngoài VPS trước khi cài. Đặt bốn tệp dưới đây trong một thư mục riêng chỉ root được ghi. Các lệnh sau dành cho lần cài đầu tiên. Kiểm tra không có bản cài hiện hữu trước khi tiếp tục.

```bash
set -eu
umask 077
export PATH=/opt/commpr-backup/bin:/usr/sbin:/usr/bin:/sbin:/bin
test ! -e /usr/local/sbin/commpr-image-retention
test ! -e /opt/comm-pr-auto/cd/image-retention/done.json
for ext in service path timer; do
  test ! -e "/etc/systemd/system/commpr-image-retention.$ext"
done
install -o root -g root -m 0700 image_retention.py /usr/local/sbin/commpr-image-retention
systemd-analyze verify ./commpr-image-retention.{service,path,timer}
python3 -IB /usr/local/sbin/commpr-image-retention --mode preview
nice -n 10 python3 -IB /usr/local/sbin/commpr-image-retention --mode initialize
install -o root -g root -m 0644 commpr-image-retention.{service,path,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now commpr-image-retention.path commpr-image-retention.timer
systemctl start commpr-image-retention.service
```

Chế độ `initialize` diễn tập sao lưu vào thư mục tạm nếu có image đủ điều kiện, rồi ghi mốc hiện tại vào `done.json`. Tác vụ chỉ dọn từ lần deploy thành công tiếp theo. Không sửa mốc để ép dọn.

## Theo dõi, tạm dừng và phục hồi

```bash
systemctl status commpr-image-retention.path commpr-image-retention.timer
journalctl -u commpr-image-retention.service -n 60 --no-pager
python3 -IB /usr/local/sbin/commpr-image-retention --mode preview
df -h /opt/comm-pr-auto/cd
```

Để ngừng các lượt mới, chạy `systemctl disable --now commpr-image-retention.path commpr-image-retention.timer`. Kiểm tra `systemctl is-active commpr-image-retention.service` và đợi lượt đang thực hiện hoàn tất trước khi thao tác Docker thủ công. Bật lại bằng `systemctl enable --now commpr-image-retention.path commpr-image-retention.timer`.

Thư mục riêng của tác vụ là `/opt/comm-pr-auto/cd/image-retention`. Trường `backup` của `done.json` trỏ đến thư mục bản sao gần nhất. Mỗi lần có image cần dọn, chỉ sau khi bản sao mới được xác minh và lượt dọn hoàn tất, tác vụ mới xóa bộ sao lưu tự động trước đó. Các bản sao riêng, bản sao của CD, lịch sao lưu n8n và dữ liệu gốc nằm ngoài vòng xoay này. Nếu bị ngắt giữa chừng, kiểm tra cả thư mục theo `deployedAt` của lần lỗi. Giữ nguyên chúng cho đến khi đã xác minh việc phục hồi.

- `receipt.json` chứa các tag, ID và SHA-256. So sánh SHA-256 của `images.tar.gz` với trường `sha256` trước khi chạy `docker image load -i images.tar.gz` trên máy cách ly. Đối chiếu lại ID trước khi dùng image. Không nạp đè tag đang chạy.
- `data/` chứa bộ dữ liệu và manifest của runner. Xem [hướng dẫn phục hồi](BACKUP_RUNBOOK.md). Tệp `n8n-config` chứa khóa mã hóa, phải giữ riêng với quyền chỉ root và kiểm tra bằng `configSha256`. Không đưa tệp này vào Git hoặc nhật ký.
- Nếu dung lượng không đủ hoặc không xác minh được một trong các điều kiện, kiểm tra nhật ký, dung lượng và bản sao trước khi thử lại. Không dùng lệnh dọn toàn bộ Docker.
