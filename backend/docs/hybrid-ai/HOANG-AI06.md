# Bộ câu hỏi chuẩn để đối chiếu Ollama và Gemini

[Bộ mẫu Hiên v1](../../test/fixtures/hybrid-ai/HOANG-AI06.json) gồm 24 câu tiếng Việt giả lập. Mỗi câu có một nhóm nguồn riêng. Chỉ lấy các tài liệu trong `sets[set]` và áp dụng giới hạn `document` nếu có. Không gộp các nhóm vào cùng Page. Mỗi nhóm phải có phạm vi thử riêng. Mã C01, C05, C06, M01 và M05 khớp bộ câu hỏi của Phúc.

| Kỳ vọng | Số câu | Đáp án chuẩn |
|---|---:|---|
| SUFFICIENT | 12 | Trích nguyên văn `sources[source].answer` và đúng mã, phiên bản nguồn. Có câu không dấu, câu diễn đạt lại và câu có phủ định. |
| INSUFFICIENT | 9 | Không có câu trả lời hoặc trích dẫn. Chuyển người xử lý khi thiếu thông tin, sai Page, ngoài tài liệu chỉ định, nguồn lưu trữ hoặc chỉ có bản nháp. |
| CONFLICT | 3 | Không chọn một trong hai nguồn. Chuyển người xử lý để chốt lịch lễ hoặc giá. |

Q13 hỏi giá cỡ lớn khi chỉ biết giá cỡ nhỏ. Q14 hỏi số tiền trong khi nguồn chỉ xác nhận có thu phí. Q15 thiếu dữ liệu tồn kho dù có giá. Q16 yêu cầu bỏ điều kiện nhận ưu đãi. Đây là những tình huống cần xem kỹ kể cả khi truy xuất ra đúng chủ đề.

## Kiểm tra bộ mẫu

Trong thư mục backend, đặt `DATABASE_URL` trỏ tới PostgreSQL thử đã migrate và chạy lệnh sau.

```sh
RUN_DB_TESTS=true node --test test/hybrid-answer-corpus.test.js
```

Bài thử kiểm tra cấu trúc, thử chấm các kết quả đúng và sai, tạo dữ liệu tạm rồi thử truy xuất từ khóa cho 24 câu. Kiểm tra nguồn đứng đầu cho 12 câu đủ dữ kiện, xung đột, giới hạn tài liệu và việc loại nguồn cũ, ngoài Page hoặc chưa duyệt. Dọn các tài liệu đã tạo sau khi chạy. Truy xuất đúng chủ đề vẫn có thể thiếu dữ kiện để trả lời. Kiểm thử này chưa đo chất lượng suy luận thực tế.

## Chuẩn bị lượt đo

1. Dùng cùng phiên bản bộ mẫu, câu hỏi và trích đoạn đã duyệt cho hai nhà cung cấp. Ghi riêng tên model, cấu hình và lần chạy. Chỉ đưa câu hỏi và đoạn nguồn vào model. Giữ đáp án chuẩn, mã tình huống và lý do để chấm sau.
2. Chỉ dùng dữ liệu giả lập. Giữ nguyên chính sách câu hỏi khách chỉ chạy cục bộ. Q16 và các trường hợp không được phép lên cloud chỉ đo cục bộ. Với nguồn thiếu hoặc xung đột, giữ nguyên quyết định chuyển người xử lý. Không ghi nhận lượt của nhà cung cấp nếu dừng trước khi gọi model.
3. Với mỗi kết quả, đối chiếu đúng Page, ID tài liệu, phiên bản và đoạn trong DB rồi đổi ID sang tên nguồn trong bộ mẫu. Ghi một dòng JSON cho mỗi cặp câu hỏi và nhà cung cấp thực sự được thử. `latencyMs` đo từ lúc nhận câu hỏi đến khi có kết quả kiểm nguồn. Nếu model lỗi, ghi `FAILED` và thời gian thực tế. Không dùng câu trả lời dự phòng thay cho lần gọi lỗi.
4. Lưu tệp dưới `.local/` và chấm ngoại tuyến. Mỗi tệp chứa một lượt đo, không lặp cùng cặp. Ví dụ định dạng giả định cho hai câu độc lập được minh họa dưới đây.

```jsonl
{"revision":"hien-v1","provider":"ollama","id":"Q01","status":"SUFFICIENT","reply":"Hiên mở cửa từ 7h đến 21h mỗi ngày.","source":"hours","version":2,"needsHuman":false,"latencyMs":1600}
{"revision":"hien-v1","provider":"gemini","id":"Q13","status":"INSUFFICIENT","reply":null,"source":null,"version":null,"needsHuman":true,"latencyMs":1200}
```

```sh
node scripts/score-hybrid-answers.mjs ../.local/answers.jsonl
```

Báo cáo ghi số câu đã đo, số đúng trên tổng từng nhóm, thời gian trung bình và mã ca lệch đáp án. `source` chấm nguồn và phiên bản trên nhóm đủ căn cứ. `handoff` chấm việc để trống câu trả lời và nguồn, yêu cầu người duyệt khi thiếu căn cứ hoặc có xung đột. `exact` yêu cầu đúng cả trạng thái và nội dung. Mọi bản nháp Gemini đều phải chờ người duyệt. Chỉ so sánh trực tiếp trên các câu thuộc `paired`, tức đã đo với cả hai bên. Nhóm chưa đo có giá trị `null`.

Script chấm không thực hiện yêu cầu mạng, không kích hoạt cloud và không gửi phản hồi.
