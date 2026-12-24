# Tự cập nhật VPS khi main thay đổi

Workflow: `.github/workflows/build-push.yml` (hiển thị: `Build va push image`;
job `Build & push backend` / `Build & push web` build image và đẩy lên GHCR,
job `Deploy len VPS` chuyển release qua SSH hạn chế vào receiver). Repository: `quochuy06/comm-pr-auto`.
Production hiện tại: `https://top2lowcode.io.vn`, VPS `160.250.180.238`.

## Hành vi

- Pull request vào main: chỉ chạy kiểm thử, không lấy SSH secrets hay triển khai.
- Push/merge main hoặc Run workflow trên main: kiểm thử PostgreSQL rỗng, backend/API, Python deployment tests, frontend lint/build; sau đó GitHub build Docker image và chuyển qua SSH.
- VPS giữ nguyên Compose project, PostgreSQL volume, media, cấu hình HTTPS/cookie, Facebook token và n8n database/credentials. Workflow n8n đi cùng gói release và được đối chiếu theo commit sau khi ứng dụng qua health check. Receiver sao lưu SQLite n8n trước khi cài workflow thay đổi, giữ ID, credential và lịch sử.
- Source Git không cần được clone trên VPS. Image mới chứa code mới; thư mục snapshot cũ tiếp tục giữ dữ liệu/runtime.
- Schema hoặc migration thay đổi: chặn triển khai tự động trước khi đổi dịch vụ. Cần quy trình migration thủ công và cập nhật baseline đã duyệt. Không dùng audit fix --force hoặc migrate reset để vượt kiểm tra.
- Thay đổi file cấu hình runtime/Compose/nginx/receiver không được tự áp dụng chỉ bằng push. Đây là các cập nhật vận hành riêng.
- Main được tuần tự hóa và không hủy một deployment đang chạy. Receiver có thêm file lock.
- VPS đợi job/sending hoàn thành tối đa 2 phút, sao lưu PostgreSQL, giữ image cũ rồi cập nhật web/backend. Candidate backend được kiểm tra với worker tắt; chỉ bật lại theo cấu hình cũ khi health đạt.
- Nếu health lỗi, tự chuyển lại image trước đó. Không tự restore database cũ: việc quay lùi DB có thể làm gửi lại outbox đã gửi thành công. Rollback code không hoàn tác bài/phản hồi Facebook đã gửi.

## Cài một lần

Trên máy cá nhân:

```bash
cd /home/tranhoquochuy/ChuyenDe2/comm-pr-auto
python3 scripts/prepare-cicd.py
scp .local/cicd/setup.tar.gz root@160.250.180.238:/opt/comm-pr-auto/incoming/cicd-setup.tar.gz
```

Gói `setup.tar.gz` chứa mã cài đặt, cấu hình đồng bộ giờ `90-commpr-time.conf`, tài liệu và **public key**. Private key giữ ở `.local/cicd/id_ed25519` (0600), không lên Git, không gửi chat/VPS. Script không ghi đè key đã tồn tại.

Trên terminal VPS đang đăng nhập root:

```bash
cd /opt/comm-pr-auto/incoming
mkdir -p cicd
chmod 700 cicd
tar --no-same-owner -xzf cicd-setup.tar.gz -C cicd
apt install -y sudo
systemctl is-active systemd-timesyncd.service
python3 cicd/install_cicd.py --public-key cicd/ci-deploy.pub
```

Kết quả cần có `CI/CD RECEIVER READY`. Installer kiểm tra production rồi cài root-owned receiver tại `/usr/local/sbin/commpr-cd`, wrapper `/usr/local/bin/commpr-ci-ssh`, config riêng `/etc/commpr-cd.json` và user `commpr-deploy`. Không restart app/database/n8n.

Key đăng nhập `commpr-deploy` bị ép qua forced command: chỉ nhận `upload <40-character SHA>` hoặc `deploy <SHA>`. Không được mở shell/PTY/SFTP, forward port hoặc chạy sudo tùy ý. Vì đây là quyền cập nhật code production, giữ private key trong GitHub Secrets và hạn chế người có quyền push main.

## Đồng bộ giờ khi nhận bản phát hành

Bộ nhận cần `systemd-timesyncd` đang hoạt động. Khi cài mới, trình cài đặt thêm
`/etc/systemd/timesyncd.conf.d/90-commpr-time.conf` với chu kỳ hỏi giờ 32–64 giây.
Nó chỉ khởi động lại dịch vụ đồng bộ giờ khi thêm tệp và hoàn tác nếu không đồng bộ được.
Nếu tệp đã có nội dung khác hoặc máy dùng dịch vụ thời gian khác, trình cài đặt dừng để người vận hành kiểm tra.

Khi nhận xong gói, VPS kiểm tra lần đồng bộ gần nhất không quá 140 giây.
Trước khi nạp image, VPS chờ một lần đồng bộ mới kể từ lúc bắt đầu xử lý gói.
Mẫu giờ phải mới trong 5 giây và mốc UTC phải sau các biên nhận hiện có.
Mỗi bước chờ tối đa 150 giây. Nếu hết hạn, ứng dụng và các image đang chạy vẫn giữ nguyên.

```bash
timedatectl timesync-status
stat /run/systemd/timesync/synchronized
journalctl -u systemd-timesyncd.service -n 20 --no-pager
```

Nếu gói đã vào `cd/incoming`, kiểm tra đồng bộ rồi thử lại cùng SHA.
Giữ nguyên `current.json` và `image-retention/done.json`. [Tác vụ dọn image](IMAGE_RETENTION.md)
vẫn yêu cầu mốc deploy nằm trong đúng lần chạy GitHub Actions thành công trên main.

## GitHub Secrets

Vào Repository → Settings → Secrets and variables → Actions. Hai Repository secrets:

| Secret | Giá trị |
|---|---|
| `VPS_DEPLOY_KEY` | Nội dung private key `.local/cicd/id_ed25519`, gồm dòng BEGIN/END; không đưa vào issue/chat |
| `VPS_KNOWN_HOSTS` | Host key đã xác minh cho VPS; installer ghi bản PUBLIC tại `cicd/VPS_KNOWN_HOSTS.txt` |

Có thể dùng host record từ `~/.ssh/known_hosts` đã được người dùng chấp nhận qua phiên SSH hiện tại. Không tắt StrictHostKeyChecking, không tạo niềm tin bằng ssh-keyscan chưa đối chiếu.

Nếu GitHub CLI đã được cấu hình bởi trợ lý, chỉ kiểm tra tên hai secrets đã có; không cần tạo lại. Không overwrite secret của hệ thống khác cùng tên mà chưa đối soát.

Variables tùy chọn: `VPS_HOST` (mặc định `160.250.180.238`), `VPS_PORT` (mặc định `22`). Environment `production` không đặt required reviewers nếu muốn main tự cập nhật sau test. Không dùng pull_request_target để triển khai.

## Đưa CI/CD lên Git và chạy lần đầu

Chỉ sau khi receiver và Secrets sẵn sàng, commit/push **toàn bộ file triển khai đã kiểm thử**, gồm Dockerfiles/standalone/runtime gate từ lần chuyển VPS, các script/kiểm thử CI/CD và workflow. Tách commit theo trách nhiệm Huy/Bảo đã thống nhất; `KE_HOACH_CUOI_KY.md`, `.local`, `deploy/runtime`, env và credentials vẫn bị ignore.

Push main sẽ tự khởi chạy. Vào Actions → Build va push image để theo dõi. Nếu main có branch protection, merge pull request sau khi các job build/test đạt. Có thể Run workflow trên main để chạy lại mà không tạo commit giả.

Chỉ báo CI/CD đã hoạt động sau khi job verify/deploy đều xanh, log có `DEPLOYED <SHA>` và website/login/ảnh hoạt động. Secret đã cấu hình hoặc file workflow đã viết chưa phải bằng chứng deployment thành công.

## Sau này cập nhật code

1. Sửa và test local. Không bật backend/n8n local với dữ liệu production cùng lúc VPS đang xử lý Facebook.
2. Push nhánh tính năng/PR để test. Merge main khi đạt.
3. Actions build trên GitHub; VPS load image, cập nhật web/backend và publish phần workflow n8n thay đổi. Portainer hiển thị container mới từ Docker trên VPS. Pipeline kiểm tra ứng dụng qua tên miền chính và www, n8n và Portainer. Có thể gián đoạn ngắn khi thay container; đây không phải blue-green zero-downtime.
4. PostgreSQL/media/token/n8n ở VPS không bị thay bằng snapshot local cũ.

Nếu backend bắt đầu dùng biến môi trường mới, cập nhật cấu hình production thủ công trước. Với schema, phiên bản phần mềm nền hoặc deploy config, báo thay đổi cụ thể để làm bước vận hành riêng.

## Xem trạng thái và lỗi trên VPS

```bash
cat /opt/comm-pr-auto/cd/current.json
df -h /
```

`current.json` chỉ chứa SHA/image/đường dẫn backup, không chứa credential. Backup riêng ở `/opt/comm-pr-auto/cd/backups/`, upload ở `cd/incoming/`. Receiver yêu cầu tối thiểu 6 GiB trống trước upload. Gói upload thành công được xóa sau khi deploy; image rollback và DB dump giữ lại, cần chính sách sao lưu ra ngoài máy và dọn bản cũ có kiểm soát.

Nếu deploy lỗi, dùng SHA 12 ký tự đầu trong Actions:

```bash
journalctl -u commpr-cd-12_KY_TU_DAU_SHA -n 80 --no-pager
```

Không dùng docker prune toàn máy hoặc down -v để xử lý lỗi. Nếu không rollback được, giữ nguyên DB và kiểm tra image/health thủ công. Không bật local để thay thế khi chưa dừng worker VPS và đối soát dữ liệu phát sinh mới.

## Thu hồi quyền CI

Xóa Repository Secret `VPS_DEPLOY_KEY` và bỏ public key trong `/home/commpr-deploy/.ssh/authorized_keys`. Web đang chạy không phụ thuộc vào SSH key CI. Không xóa runtime, PostgreSQL volume hoặc n8n-data.

## Cập nhật token Facebook riêng trên VPS

Deploy code không đồng bộ `.local/facebook.env` từ máy phát triển. Sau khi
xác minh token mới local, chuyển file bằng SSH riêng tới `/root/facebook-new.env`.
Root chạy `update_facebook_credentials.py` từ commit đã kiểm thử. Helper xác minh
Page token qua Meta trước khi ghi, yêu cầu cùng Page đang cấu hình, chờ job idle,
backup hai file cấu hình, chỉ cập nhật token và metadata thời hạn. Các biến token
đã có trong backend.env cũng được cập nhật để không ghi đè token mới trong file.
Không đổi App Secret, webhook verify token, DB hoặc công tắc/template tự động.

Helper recreate riêng backend, reload nginx để phân giải backend mới, kiểm tra
health và đọc lại danh tính qua cấu hình thực trong container. File chuyển tạm
ở /root bị xóa sau thành công. Backup riêng ở cd/backups/credentials-* có secret,
không đưa lên Git/chat. Nếu lỗi sau khi ghi, cần kiểm tra riêng backup và health;
không restore DB. Worker giữ cấu hình hiện có và tiếp tục xử lý bình thường sau
khi backend chạy lại; helper không chủ động gọi API gửi bài/tin.

## Đồng bộ workflow trong mỗi lần deploy

Receiver hỗ trợ gói release cũ có hai image và gói mới có thêm bundle workflow kèm checksum. Cài phiên bản receiver mới và `sync_n8n.py` lên VPS trước khi merge pipeline mới. Lệnh SSH giới hạn vẫn dùng hai thao tác upload và deploy. Cập nhật ID trong `n8n/deployment-ids.json` khi thêm workflow. Tên file, ID và webhook trùng được kiểm tra trước khi import.

Nếu dữ liệu workflow khớp phiên bản đang active, receiver kiểm tra readiness và webhook mà không khởi động lại n8n. Nếu có delta, receiver đợi execution kết thúc, sao lưu SQLite vào thư mục backup của release và publish bằng phiên bản n8n đang chạy. Lỗi import trước khi kích hoạt sẽ khôi phục bản SQLite. Lỗi đồng bộ làm job deploy thất bại để có thể chạy lại. Image ứng dụng đã qua kiểm tra được giữ để tương thích với workflow đã kích hoạt. Chỉ ghi nhận release hoàn tất sau khi kiểm tra workflow thành công.

Pipeline kiểm tra `top2lowcode.io.vn` và `www.top2lowcode.io.vn`, readiness của `n8n.top2lowcode.io.vn` và API trạng thái `docker.top2lowcode.io.vn`. Nâng phiên bản Docker Engine, image n8n hoặc image Portainer có lịch riêng.

`www.top2lowcode.io.vn` cần một site HTTPS trong Caddy. DNS CNAME trỏ về
domain chính vẫn cần chứng chỉ cho hostname www. Nếu chưa có site www,
thêm block dưới đây vào Caddyfile trên VPS, validate rồi reload Caddy.

```caddyfile
www.top2lowcode.io.vn {
    redir https://top2lowcode.io.vn{uri} permanent
}
```
