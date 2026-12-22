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
