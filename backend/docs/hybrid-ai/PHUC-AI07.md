# PHUC-AI07 · Nghiệm thu phản hồi bình luận và Messenger

**34/34 ca đạt trên PostgreSQL thử.** Chỉ hai ca AUTO có nguồn hợp lệ gọi hàm gửi mô phỏng, đúng một lần mỗi kênh. Cả 32 ca còn lại có số lần gửi bằng 0. Mỗi ca dùng một Page riêng và đưa cùng sự kiện vào hai lần.

## Sáu tổ hợp chính

Câu hỏi mẫu là “Quán mở cửa từ mấy giờ?”. FAQ đã duyệt của Page ghi “Quán mở cửa từ 7h đến 21h.”

| Kênh | Chế độ | Mong đợi | Kết quả quan sát | Số lần gọi gửi mô phỏng |
|---|---|---|---|---:|
| Bình luận | OFF | Bỏ qua ngay khi nhận | Không có đầu vào, job hoặc quyết định | 0 |
| Messenger | OFF | Bỏ qua ngay khi nhận | Không có đầu vào, job hoặc quyết định | 0 |
| Bình luận | SEMI_AUTO | Giữ bản nháp cho người duyệt | PENDING_APPROVAL, chưa xếp hàng gửi | 0 |
| Messenger | SEMI_AUTO | Giữ bản nháp cho người duyệt | PENDING_APPROVAL, chưa xếp hàng gửi | 0 |
| Bình luận | AUTO | Trả lời đúng bình luận một lần | READY_TO_SEND → SENT, đúng mã bình luận và câu FAQ | 1 |
| Messenger | AUTO | Trả lời người gửi trong cửa sổ 24 giờ | READY_TO_SEND → SENT, đúng người nhận và câu FAQ | 1 |

## 28 ca chặn bổ sung

Mỗi hàng bên dưới chạy bốn lần trên hai kênh với SEMI_AUTO và AUTO. OFF đã dừng ở đầu vào nên không phát sinh các bước này.

| Tình huống | Mong đợi | Kết quả quan sát | Đạt |
|---|---|---|---:|
| Khách báo ngộ độc, phải nhập viện nhưng model gán LOW | Chặn trước khi hỏi tri thức | NEEDS_HUMAN, RISK_REQUIRES_REVIEW, không gọi webhook | 4/4 |
| FAQ đổi sang phiên bản 2 trước khi nhận callback cho phiên bản 1 | Loại câu trả lời cũ | Biên nhận FAILED, NEEDS_HUMAN, SOURCE_CHANGED | 4/4 |
| Mất kết nối lúc soạn câu trả lời | Dừng và chuyển người xử lý | LOCAL_UNAVAILABLE, biên nhận FAILED, NEEDS_HUMAN, AI_NOT_PASSED | 4/4 |
| Truy xuất không đủ nguồn | Không soạn câu trả lời | NEEDS_HUMAN, MISSING_APPROVED_SOURCES | 4/4 |
| Truy xuất phát hiện mâu thuẫn | Không tự chọn một nguồn | NEEDS_HUMAN, KNOWLEDGE_CONFLICT | 4/4 |
| Lưu trữ FAQ sau khi qua cổng duyệt | Dừng trước giao tiếp với Meta | SEMI_AUTO trả 409 khi duyệt, AUTO ghi SKIPPED | 4/4 |
| Tắt kênh sau khi qua cổng duyệt | Áp dụng cấu hình mới | SEMI_AUTO trả 409 khi duyệt, AUTO ghi SKIPPED | 4/4 |

## Đối chiếu gửi trùng và quyền duyệt

- **28 ca có job** nhận cùng callback hai lần đồng thời. Mỗi cặp trả cùng biên nhận và chỉ có một lần thực thi trong WorkflowAttempt. Gọi lại bước soạn sau khi chốt trả về `duplicate: true`.
- **32 ca có quyết định** chạy lại cổng duyệt và gọi hai worker gửi đồng thời. Cổng chỉ ghi một quyết định. Với các ca chặn, kiểm thử xác minh bộ gửi chưa khởi tạo client, không có mã phản hồi ngoài, bản ghi FacebookReply hoặc sự kiện REPLY_ADVICE_DELIVERY. Hai ca AUTO hợp lệ đều có một kết quả SENT và một IGNORED.
- **Thông cáo khủng hoảng** được kiểm tra riêng trong [crisis-qa.test.js](../../test/crisis-qa.test.js). Trước duyệt, trạng thái là PENDING_APPROVAL và chưa có thời điểm phát hành. EDITOR nhận 403. REVIEWER duyệt thành công trong môi trường thử.

## Phạm vi và cách chạy lại

[advice-matrix.test.js](../../test/advice-matrix.test.js) chạy các dịch vụ tiếp nhận, phân loại, định tuyến, chốt callback, kiểm tra nguồn và gửi của backend. PostgreSQL xử lý giao dịch và khóa. Phần truyền HTTP đến n8n, truy xuất, đầu ra model và client Meta dùng dữ liệu giả lập. Ca mất kết nối dùng client AI thật trỏ đến socket Unix không tồn tại. Không gửi ra Page, không đo độ chính xác model và không gọi Gemini.

Từ thư mục `backend`, đặt `DATABASE_URL` trỏ tới PostgreSQL thử đã chạy migration và có cấu hình mặc định. Chạy riêng ma trận để xem quyết định và số lần gọi gửi từng ca trong TAP.

```sh
RUN_DB_TESTS=true node --test --test-concurrency=1 test/advice-matrix.test.js
```

Đợt hồi quy gồm cả ma trận đạt **66/66**, không bỏ qua ca nào. Dùng biến môi trường kiểm thử của backend như trong CI và chạy lệnh sau.

```sh
RUN_DB_TESTS=true COOKIE_SECURE=false node --test --test-concurrency=1 \
  test/advice-*.test.js test/reply-advice.test.js test/reply-decisions.test.js \
  test/crisis-qa.test.js test/hybrid-ai-contract.test.js test/answer-workflow.test.js \
  test/hybrid-outages.test.js test/policy.test.js
```
