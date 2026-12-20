# HUY-AI01 · Đo Ollama trên laptop

Ngày 20/12/2026, chạy Ollama 0.40.24 trên CPU, chỉ lắng nghe loopback, tắt cloud, mỗi lần nhận một yêu cầu. Dữ liệu thử là câu C01 và đoạn FAQ mẫu. Đặt giới hạn chờ 15 giây cho một lượt gọi. Không cần token Facebook hoặc Gemini.

## Chạy lại

Từ thư mục gốc, dùng bản Ollama riêng đã giải nén trong thư mục bị Git bỏ qua. Các máy khác có thể thay đường dẫn thư mục cài đặt. Không đưa trọng số hay khóa máy vào Git.

```bash
install_dir="$PWD/.local/day1-20261220/ollama"
HOME="$install_dir" OLLAMA_HOST=http://127.0.0.1:21434 OLLAMA_MODELS="$install_dir/models" OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 "$install_dir/bin/ollama" serve
```

Trong terminal thứ hai tại thư mục gốc, chạy các lệnh bên dưới. Chỉ cần pull khi chưa có đúng model. Dừng server bằng Ctrl+C sau khi thử.

```bash
export OLLAMA_HOST=http://127.0.0.1:21434
.local/day1-20261220/ollama/bin/ollama list
# .local/day1-20261220/ollama/bin/ollama pull bge-m3
# .local/day1-20261220/ollama/bin/ollama pull qwen3:4b-instruct
node backend/scripts/check-ollama.mjs
```

## Kết quả

| Model | ID bản đã thử | Lượt đầu | Lượt sau |
|---|---|---:|---:|
| BGE-M3 | 790764642607 | 3.487 ms | 227 ms |
| Qwen3 4B Instruct | 0edcdef34593 | 7.893 ms | 2.362 ms |

Script kiểm tra kích thước vector và giờ đóng cửa trong câu trả lời mẫu. Cần đọc câu trả lời để xác nhận khách có thể ghé lúc 20h.

BGE-M3 trả hai vector 1.024 chiều cho nguồn và câu hỏi. Qwen3 trả lời đúng giờ đóng cửa 21h và xác nhận tối thứ Bảy 20h vẫn mở. Đo từ khi gửi đến khi đọc xong JSON, theo thứ tự tạo vector rồi hỏi đáp. Đoạn FAQ được đưa trực tiếp vào prompt. Đây là hai lượt đơn với cùng đầu vào, chưa đánh giá tìm kiếm, phân loại hay tải đồng thời.
