# Kiểm tra gián đoạn Hybrid AI

Chạy trên PostgreSQL riêng đã migrate. Bộ thử mở socket Unix tạm, thay hàm gọi Gemini trong tiến trình thử và dùng mã yêu cầu riêng. Không ngắt đường hầm của VPS, không cần khóa Gemini, không gửi tin nhắn hay bình luận.

```sh
RUN_DB_TESTS=true node --test --test-concurrency=1 test/hybrid-outages.test.js test/hybrid-provider.test.js test/hybrid-usage.test.js test/answer-workflow.test.js test/classification-model.test.js test/workflow-runtime.test.js
```

| Tình huống | Kiểm tra |
|---|---|
| Laptop ngắt mạng | Socket riêng không có bên nghe trả `LOCAL_UNAVAILABLE`. Phân loại, tạo vector và soạn từ nguồn khách đều dừng cục bộ. |
| Quá tải | Tối đa tám lượt đang xử lý hoặc đợi. Lượt thứ chín và phản hồi 429 từ cầu nối đều báo `LOCAL_BUSY`. Không thử Gemini. |
| Quá hạn trong hàng đợi | Kết thúc khi hết thời gian của từng lượt. Yêu cầu hết hạn không được chuyển tới laptop khi máy rảnh lại. |
| Cả hai dịch vụ lỗi | Chỉ yêu cầu hỏi đáp đã được cấp phép riêng mới thử dự phòng sau mất kết nối hoặc quá hạn. Giữ cả hai mã lỗi, không soạn thay và yêu cầu người duyệt. |
| JSON sai trường hoặc sai nhãn | Phân loại trả lý do chi tiết. Thống kê ghi lượt lỗi `LOCAL_INVALID_RESPONSE`. Không tra nguồn hoặc chuyển cloud. |
| Lặp bước soạn hoặc callback | Lấy lại kết quả của cùng lần thực hiện, không gọi lại model, không ghi thêm lượt và không tạo phản hồi gửi đi. |

Mẫu được phép dùng Gemini chỉ gồm câu hỏi và trích đoạn giả lập. Quyết định cấp phép thuộc backend. Cấu hình cloud, bằng chứng hợp lệ, mức rủi ro thấp và dữ liệu đã được duyệt để chia sẻ đều phải đạt. Mọi bản nháp Gemini đều cần người duyệt. Luồng hỏi đáp trên dữ liệu khách không truyền `cloudInput`. Xem [thống kê theo lượt](HUY-AI04-usage.md).

## Hai yêu cầu sát nhau khi n8n và backend đang chạy

Đo lúc 22:47 ngày 22/12/2026 (UTC+7) trên bản `d2fb3ce` cho buổi nghiệm thu 24/12. Backend trên VPS nhận hai job nội bộ của cùng Page tạm qua dịch vụ hợp đồng. HOANG-WF05 gọi về backend, qua socket SSH tới BGE-M3 và Qwen3 trên laptop. Cả hai model đã được nạp sẵn. Hai lần dispatch cách nhau **25 ms**. Đo đến lúc đọc được callback hoàn tất, thăm dò cách 250 ms. Cả hai đều có đúng một lần thực thi ứng dụng, một trích dẫn đúng Page và đúng phiên bản. Đã dọn hai job và hai FAQ thử. Số lượt model vẫn được lưu cho thống kê.

| Câu hỏi | Execution n8n | BGE-M3 (ms) | Qwen3 (ms) | Toàn lượt (ms) |
|---|---:|---:|---:|---:|
| Giờ mở cửa | 564035 | 70 | 2.474 | 2.892 |
| Phí gửi xe | 564036 | 124 | 3.550 | 4.139 |

Hai job cùng tồn tại trong khoảng 2,87 giây. Backend xếp lượt suy luận nối tiếp, vì vậy thời gian từng model gồm cả thời gian đợi. Hai câu chưa đủ để suy ra thông lượng hay p95. Không có fallback cloud hoặc gửi tới khách.

| Nhóm tiến trình | Ngay trước khi gửi (MiB) | Cao nhất quan sát được (MiB) |
|---|---:|---:|
| Backend VPS | 197,07 | 212,96 |
| n8n VPS | 563,38 | 566,52 |
| Ollama laptop | 5.420,05 | 5.420,80 |
| Cầu nối laptop | 32,09 | 33,59 |
| SSH laptop | 9,04 | 9,73 |

Đọc `memory.current` trên cgroup v2, 46 mẫu trên VPS và 41 mẫu trên laptop trong cửa sổ hai yêu cầu. Khoảng lấy mẫu lần lượt xấp xỉ 90 và 100 ms. Giá trị gồm cả cache, không phải RSS riêng của model. Tiến trình gửi job chạy trong container backend. Các đỉnh không nhất thiết cùng thời điểm.

### Thử lại trên môi trường riêng

1. Chọn Page thử cấu hình sẵn trong backend. Tạo và duyệt hai FAQ `hours`, `parking` trong [mẫu Hiên](../../test/fixtures/hybrid-ai/HOANG-AI03.json), đồng bộ vector, bật HOANG-WF05 và kết nối Ollama. Để cloud và gửi thật ở trạng thái tắt.
2. Dùng phiên thử còn hạn với quyền hỏi đáp. Tại thư mục backend, đọc riêng giá trị cookie `comm_session` bằng Bash. Script chỉ kết nối API loopback và không tự phát lại khi mất callback. Script sử dụng tuyến HTTP của ứng dụng và giữ job để đối chiếu trên DB thử, khác với bộ đo nội bộ đã dọn dữ liệu ở trên.

```bash
read -rsp 'Phiên thử: ' DEMO_SESSION
DEMO_SESSION="$DEMO_SESSION" DEMO_ORIGIN=http://127.0.0.1:5000 node scripts/measure-answer-pair.mjs
unset DEMO_SESSION
```

3. Đối chiếu hai mã yêu cầu và hai job riêng, thời gian chồng lấp, nguồn và model. Dùng `docker inspect -f '{{.State.Pid}}' TÊN_CONTAINER` và `/proc/PID/cgroup` để tìm đường dẫn cgroup của từng container. Trên laptop lấy `systemctl --user show -p ControlGroup --value ollama-local.service`. Đọc `memory.current` trong từng nhóm dưới `/sys/fs/cgroup` từ trước khi chạy tới khi cả hai job kết thúc, chia cho 1.048.576 để đổi sang MiB.
4. Chạy `node --test test/hybrid-pair.test.js` để thử riêng bộ đo với callback mô phỏng, gồm nhầm mã yêu cầu, nguồn sai và fallback.
