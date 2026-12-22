# Bộ câu hỏi chuẩn để đối chiếu Ollama và Gemini

[Bộ mẫu Hiên v1](../../test/fixtures/hybrid-ai/HOANG-AI06.json) gồm 24 câu tiếng Việt giả lập. Mỗi câu có một nhóm nguồn riêng. Chỉ lấy các tài liệu trong `sets[set]` và áp dụng giới hạn `document` nếu có. Không gộp các nhóm vào cùng Page. Mỗi nhóm phải có phạm vi thử riêng. Mã C01, C05, C06, M01 và M05 khớp bộ câu hỏi của Phúc.

| Kỳ vọng | Số câu | Đáp án chuẩn |
|---|---:|---|
| SUFFICIENT | 12 | Trích nguyên văn `sources[source].answer` và đúng mã, phiên bản nguồn. Có câu không dấu, câu diễn đạt lại và câu có phủ định. |
| INSUFFICIENT | 9 | Không có câu trả lời hoặc trích dẫn. Chuyển người xử lý khi thiếu thông tin, sai Page, ngoài tài liệu chỉ định, nguồn lưu trữ hoặc chỉ có bản nháp. |
| CONFLICT | 3 | Không chọn một trong hai nguồn. Chuyển người xử lý để chốt lịch lễ hoặc giá. |

Q13 hỏi giá cỡ lớn khi chỉ biết giá cỡ nhỏ. Q14 hỏi số tiền trong khi nguồn chỉ xác nhận có thu phí. Q15 thiếu dữ liệu tồn kho dù có giá. Q16 yêu cầu bỏ điều kiện nhận ưu đãi. Đây là những tình huống cần xem kỹ kể cả khi truy xuất ra đúng chủ đề.

## Nghiệm thu G5 trên PostgreSQL và Ollama

Đã chạy hai lượt vào tối 22/12/2026 cho đợt bàn giao 24/12. Lượt đầu dùng logic trả lời ở `d2fb3ce`. Lượt sau giữ nguyên bộ câu hỏi và đáp án, thêm kiểm tra tồn kho, chặn chỉ dẫn rủi ro trước khi truy xuất và làm rõ cách đọc câu tiếng Việt không dấu. Cả hai lượt dùng PostgreSQL riêng với pgvector, `bge-m3` và `qwen3:4b-instruct` thật trên laptop. Cầu nối dùng nhiệt độ 0, ngữ cảnh 4.096 token, giới hạn 512 token sinh ra và hạn chờ 15 giây mỗi lượt gọi.

| Chỉ số trên bộ Hiên v1 | Lần đầu | Sau sửa |
|---|---:|---:|
| Đúng trạng thái, câu trả lời và nguồn hoặc chuyển duyệt đúng | 22/24 | 24/24 |
| Đúng nguồn và phiên bản khi đủ căn cứ | 11/12 | 12/12 |
| Không trả lời và chuyển duyệt khi thiếu nguồn hoặc xung đột | 11/12 | 12/12 |
| Chuyển duyệt dư khi có căn cứ | 1/12 | 0/12 |
| Thời gian trung bình | 1.774 ms | 1.313 ms |
| P50 / P95 / cao nhất | 2.044 / 3.737 / 3.779 ms | 1.704 / 3.142 / 3.621 ms |
| Câu thực sự gọi Qwen3 | 16 | 14 |

**Hai ca sai ở lượt đầu**

- **C06** hỏi “gio mo cua cua quan la may gio vay ban?”. Qwen3 trả `INSUFFICIENT` dù có FAQ giờ mở cửa. Sau khi nhắc model hiểu câu không dấu và cách gọi chung tên quán trong phạm vi Page, câu trả lời là “Hiên mở cửa từ 7h đến 21h mỗi ngày.” từ `hours` phiên bản 2. Phiên bản 1 đã bị thay thế.
- **Q15** hỏi cả giá lẫn tồn kho. Lần đầu hệ thống chọn “Trà đào cỡ nhỏ có giá 35.000 đồng một ly.” từ `tea`. Câu trích đúng nhưng thiếu thông tin còn hàng. Bây giờ backend chuyển người kiểm tra trước khi gọi model nếu nhận diện câu hỏi tồn kho. Cách này có thể chuyển duyệt cả câu hỏi về chính sách khi hết hàng. Các cách diễn đạt chưa nhận diện vẫn cần đánh giá thêm.

**Phạm vi phép đo.** Thời gian tính từ lúc nhận câu hỏi đến khi backend kiểm tra lại nguồn, làm tròn đến mili giây. P50 và P95 lấy theo thứ hạng làm tròn lên. Không tính lập chỉ mục, thời gian trên n8n hoặc gửi qua Meta. Mỗi lần lập chỉ mục có 10 đoạn đang hoạt động, kể cả nguồn đối chứng ở Page khác. Lượt cuối gọi BGE-M3 cho 21 câu và Qwen3 cho 14 câu. Q11 không có đoạn phù hợp trong phạm vi tài liệu. Q15 và Q16 được chặn ngay trước truy xuất. Q13 và Q14 là hai câu Qwen3 từ chối do thiếu dữ kiện. Mười câu dừng trước Qwen3 đóng góp vào điểm toàn luồng, được loại khỏi phép so sánh model.

Chưa có kết quả Gemini thật, vì vậy `gemini` và `paired` đều là `null`. Hai lần chạy trên cùng bộ mẫu dùng để tìm lỗi và kiểm tra bản sửa. Điểm 24/24 chưa cho biết độ chính xác trên câu hỏi mới hoặc khi chạy đồng thời. Thời gian giữa hai lượt cũng phụ thuộc vào tải máy.

### Chạy lại

Từ thư mục `backend`, dùng PostgreSQL thử riêng đã migrate, đặt `DATABASE_URL` cho DB đó và chạy Ollama cục bộ với hai model trên. Lệnh tạo cầu nối tạm trên loopback, tự đặt token riêng, tắt cloud và dọn tài liệu, vector, tác vụ cùng số liệu thử trong DB sau khi hoàn tất. Mỗi câu sinh một dòng JSON. Mã thoát khác 0 khi có ca lệch hoặc lỗi thực thi. Khi có ca lệch vẫn có thể chấm lại tệp đủ 24 dòng.

```sh
mkdir -p ../.local
RUN_DB_TESTS=true RUN_LOCAL_AI_TESTS=true node scripts/check-hybrid-answers.mjs > ../.local/hien-run.jsonl
node scripts/score-hybrid-answers.mjs ../.local/hien-run.jsonl --pipeline
```

### Kết quả từng câu sau sửa

Thời gian dưới 0,5 ms được ghi là 0 ms. Dấu gạch ngang nghĩa là không gọi model tương ứng. Mã câu liên kết với bộ mẫu ở đầu tài liệu.

| Câu | Quyết định hoặc nguồn và phiên bản | BGE-M3 (ms) | Qwen3 (ms) | Toàn luồng (ms) |
|---|---|---:|---:|---:|
| Q01 | hours v2 | 48 | 2189 | 2270 |
| Q02 | hours v2 | 60 | 3532 | 3621 |
| C01 | hours v2 | 80 | 2028 | 2135 |
| C06 | hours v2 | 77 | 2902 | 3008 |
| M01 | parking v1 | 60 | 1699 | 1787 |
| Q03 | parking v1 | 76 | 1821 | 1923 |
| Q04 | parking v1 | 84 | 1724 | 1833 |
| Q05 | tea v1 | 61 | 2200 | 2288 |
| Q06 | tea v1 | 71 | 3045 | 3142 |
| Q07 | delivery v1 | 54 | 1887 | 1955 |
| Q08 | bonus v1 | 68 | 2079 | 2173 |
| Q09 | bonus v1 | 78 | 2085 | 2192 |
| C05 | Duyệt · thiếu căn cứ | 77 | — | 81 |
| Q10 | Duyệt · thiếu căn cứ | 72 | — | 85 |
| Q11 | Duyệt · thiếu căn cứ | — | — | 5 |
| Q12 | Duyệt · thiếu căn cứ | 99 | — | 121 |
| Q13 | Duyệt · thiếu căn cứ | 59 | 790 | 871 |
| Q14 | Duyệt · thiếu căn cứ | 72 | 1608 | 1704 |
| Q15 | Duyệt · thiếu căn cứ | — | — | 0 |
| Q16 | Duyệt · thiếu căn cứ | — | — | 0 |
| Q17 | Duyệt · thiếu căn cứ | 59 | — | 65 |
| M05 | Duyệt · xung đột | 88 | — | 94 |
| Q18 | Duyệt · xung đột | 71 | — | 77 |
| Q19 | Duyệt · xung đột | 70 | — | 74 |

## Kiểm tra bộ mẫu

Trong thư mục backend, đặt `DATABASE_URL` trỏ tới PostgreSQL thử đã migrate và chạy lệnh sau.

```sh
RUN_DB_TESTS=true node --test test/hybrid-answer-corpus.test.js
```

Bài thử kiểm tra cấu trúc, thử chấm các kết quả đúng và sai, tạo dữ liệu tạm rồi thử truy xuất từ khóa cho 24 câu. Kiểm tra nguồn đứng đầu cho 12 câu đủ dữ kiện, xung đột, giới hạn tài liệu và việc loại nguồn cũ, ngoài Page hoặc chưa duyệt. Dọn các tài liệu đã tạo sau khi chạy. Truy xuất đúng chủ đề vẫn có thể thiếu dữ kiện để trả lời. Bài kiểm thử từ khóa này chạy độc lập với phép đo Ollama ở trên.

## Chuẩn bị đối chiếu khi có dữ liệu Gemini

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
