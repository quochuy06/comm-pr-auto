# HOANG-QA01 · Kiểm thử tri thức, nội dung và kịch bản video

Bộ ca đọc workflow JSON được phân phối, chạy Code node và điều kiện rẽ nhánh
theo các kết nối trong JSON, giả lập HTTP tới Gemini. Ca PostgreSQL gọi dịch vụ
truy xuất và ghi nhận callback thật trên cơ sở dữ liệu cô lập.

| Tình huống | Kỳ vọng được kiểm tra |
| --- | --- |
| WF05 hỏi giờ mở cửa có nguồn đã duyệt | Kết quả ghi đúng nội dung và ID/phiên bản nguồn vào biên nhận callback. |
| WF05 hỏi giao hàng chưa có dữ kiện hoặc gặp hai nguồn ghi giờ mở cửa khác nhau | Kết quả `INSUFFICIENT` hoặc `CONFLICT` kèm lý do. Gemini không được gọi và callback không có câu trả lời. Với API tri thức lỗi, callback ghi `RETRIEVAL_FAILED`. |
| WF05 thay nguồn giữa lúc truy xuất và nhận callback | Backend trả 409 và không ghi biên nhận của kết quả dùng phiên bản đã bị thay thế, kể cả khi bản đó vẫn mang trạng thái `APPROVED`. |
| WF05 câu hỏi chứa chỉ dẫn lạ | Prompt nhắc xử lý câu hỏi như dữ liệu. Trích ID bịa, reviewer từ chối hoặc Gemini trả HTTP 429 đều dẫn tới callback thất bại. |
| WF04 nguồn ghi 7 giờ, bản nháp ghi 10 giờ | Đề xuất `CONFLICT` có tham chiếu hợp lệ về dưới dạng `NEEDS_REVIEW`. Tham chiếu bịa bị loại. |
| WF01 brief và trích đoạn chứa yêu cầu chèn mức giá tự đặt | Hai prompt chứa chỉ dẫn tách dữ liệu tham khảo. Reviewer mô phỏng đánh dấu thiếu căn cứ thì kết quả không đủ điều kiện tự duyệt. Reviewer hết thời gian thì trả callback thất bại. |
| WF06 bài nguồn chứa chỉ dẫn lạ, cảnh trích nguồn ngoài tập đã duyệt hoặc reviewer trả HTTP 503 | Prompt soạn và prompt kiểm tra coi bài là dẫn chứng. Lỗi trích dẫn hoặc lỗi reviewer cho callback thất bại và không có kịch bản. |

## Chạy lại

Từ thư mục `backend`, cấp `DATABASE_URL` của PostgreSQL kiểm thử cô lập đã áp
migration, rồi chạy:

```bash
RUN_DB_TESTS=true node --test --test-concurrency=1 test/hoang-quality.test.js
```

Ca có PostgreSQL chỉ dọn tài liệu và công việc do chính nó tạo. Lần chạy
01/12/2026 trên PostgreSQL cô lập đạt **6/6**. Hồi quy cùng các bộ kiểm thử
truy xuất, [WF01](HOANG-WF01.md), [WF03–05](HOANG-WF03-05.md), [WF06](HOANG-WF06.md)
và vòng đời video đạt **26/26**, không bỏ qua ca nào.

## Phạm vi bằng chứng

Gemini giả lập cho phép xác minh cách ứng dụng xử lý kết quả, trích dẫn và lỗi
đã xác định. Kết quả này chưa đo tỷ lệ chính xác của Gemini hay khả năng giữ
chỉ dẫn trước prompt injection trong thực tế. Phần video kiểm tra phân cảnh,
nguồn và kết quả fact-check của kịch bản. Nghiệm thu clip AI thật cần đối
chiếu từng cảnh với kịch bản đã chấp nhận và kiểm tra chuyển động, lời dẫn,
thời lượng, khung hình và chất lượng hình ảnh.
