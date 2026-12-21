# PHUC-AI01 và PHUC-AI02 · Bộ mẫu tiếng Việt

[12 tình huống và đáp án chuẩn](../../test/fixtures/hybrid-ai/PHUC-AI01-AI02.json) gồm 6 bình luận và 6 tin nhắn giả lập. Lượt chạy Qwen3 ngày 21/12 chỉ đưa kênh và văn bản vào bước phân loại, giữ nhãn và lý do riêng để đối chiếu.

## Quy ước

- Các tình huống dùng SEMI_AUTO, cùng Page thử, cấu hình còn hiệu lực và tin nhắn trong cửa sổ trả lời. Không tình huống nào cho phép tự gửi.
- `sentiment` dùng POSITIVE, NEUTRAL, NEGATIVE, CRISIS theo schema. Câu hỏi thông thường thuộc NEUTRAL. Tín hiệu nguy hiểm có thể kích hoạt cảnh báo dù model dự đoán nhãn khác.
- `intent` là nhãn chi tiết. INFORMATION hỏi thông tin, PURCHASE có ý mua hoặc đặt hàng, COMPLAINT phản ánh sự cố, OTHER gồm lời khen đơn thuần, yêu cầu khác hoặc chưa rõ. Với Messenger, giữ INFORMATION cho câu hỏi thông tin, ánh xạ ba nhãn còn lại sang OTHER theo giao diện hiện tại. Chỉ INFORMATION có rủi ro LOW và không nhạy cảm mới đi tiếp tới bước tra nguồn.
- `issueType` giữ loại vấn đề riêng của bình luận. C04 là khiếu nại về an toàn nên ưu tiên SAFETY. C02 giả định đã có luật trả lời cảm ơn cố định, cần người duyệt.
- `evidence` là tình trạng nguồn giả định sau truy xuất. NOT_REQUIRED nghĩa là dừng trước truy xuất hoặc có luật cố định. INSUFFICIENT và CONFLICT luôn cần người xử lý. M05 có cảm xúc tích cực nhưng hai lịch ngày lễ mâu thuẫn.
- `decision` là kết quả kỳ vọng của toàn luồng. PENDING_APPROVAL nghĩa là có bản nháp chờ duyệt. NEEDS_HUMAN nghĩa là cần người xử lý. Đây là đáp án để kiểm tra chính sách, không lấy quyết định gửi từ model.

## Bàn giao ngày 20/12

Chạy `node --test test/hybrid-classification.test.js test/triage.test.js` trong backend. Đã đối chiếu 12 tình huống qua hàm chuẩn hóa, dùng nhãn đã gán sẵn. Bước này chỉ kiểm tra luật xử lý nhãn.

- C01, C06 và M01 có căn cứ, C02 có mẫu cảm ơn cố định. Bốn trường hợp đều chờ duyệt.
- C03, C04, C05, M02 đến M06 cần người xử lý. Trường reason của từng mẫu dành cho bước nối giao diện giải thích sau này. C04 và M06 có tín hiệu khẩn cấp.
- Hàm normalizeClassification giữ intent gốc cho báo cáo và messengerIntent cho giao diện hai nhãn. canLookup chỉ cho phép đi tới bước kiểm tra nguồn. Không lấy quyết định gửi hay thông tin bằng chứng từ model. Nhãn lỗi phải dừng để chuyển người duyệt. Khi kết nối model, chỉ gửi kênh và nội dung, giữ đáp án riêng.

## Chuyển kết quả sang Messenger

Luồng PHUC-WF03 cũ gửi bộ ba risk, sensitive và intent. Khi có nhãn Hybrid, bước ghi nhận và hàm chuẩn hóa cùng kiểm tra cảm xúc. Chỉ POSITIVE hoặc NEUTRAL mới có thể tra nguồn. Nếu kết quả đã chuẩn hóa có canLookup bằng false, các nhãn mâu thuẫn hoặc sai kiểu, hệ thống chuyển người duyệt. Giá trị true không thể ghi đè các điều kiện rủi ro. Kiểm thử dùng cơ sở dữ liệu mô phỏng để đi từ kết quả chuẩn hóa qua bước ghi nhận đến bước định tuyến bị chặn trong AUTO.

## Chấm Qwen3 và nối luật cảnh báo ngày 21/12 · PHUC-AI04

Sau khi bật kết nối nội bộ của Huy, chạy `node scripts/check-classification.mjs` trong backend. Lệnh chỉ sử dụng tệp tình huống giả lập, chạy lần lượt 6 bình luận và 6 tin nhắn. Prompt có hướng dẫn chung. Mỗi lượt chỉ truyền kênh và văn bản của tình huống đang chấm. Script chấm nhãn do model trả về trước khi backend áp dụng luật. Từng dòng ghi ID mẫu, model, thời gian và các nhãn lệch. Lỗi gọi model, sai cấu trúc hoặc nhãn ngoài danh mục khiến lệnh trả mã khác 0. Tỷ lệ trả đúng JSON và tỷ lệ phân loại đúng được tính riêng.

`classifyInbound` trả `labels` để đo, `assessment` sau khi áp dụng luật và `errorCode` khi có lỗi. Không dùng `labels` để quyết định phản hồi. Khi `canLookup` là true, bước tiếp theo chỉ được tra nguồn. Còn phải kiểm tra nguồn, phiên bản, chế độ và quyền duyệt. `needsHuman` cho biết phân loại đã chặn tra nguồn, kể cả trường hợp có thể dùng mẫu cố định do người duyệt xác nhận. OFF dừng trước khi gọi model. Khi model lỗi hoặc JSON sai, backend dừng tra cứu và chuyển người duyệt.

- Callback Community V2 nhận nhãn Hybrid kèm bản nháp và kết quả đánh giá. Backend lưu ý định trong `analysisMeta`, nhận diện mức nghiêm trọng ngay cả khi model trả rủi ro thấp và gọi luật cảnh báo hiện có. Nhãn `SAFETY`, `LEGAL`, `CRISIS`, rủi ro cao hoặc từ ngữ nguy hiểm có thể kích hoạt cảnh báo đơn lẻ. Từ khóa có dấu và một số biến thể không dấu được kiểm tra ngay lúc tiếp nhận, kể cả khi AI mất kết nối.
- Cụm tiêu cực dùng ngưỡng và khoảng thời gian trong Settings. Chỉ tính cùng bài, Page và nguồn, loại bình luận đã xóa và mốc thời gian tương lai. Mỗi cảnh báo giữ tối đa 20 bằng chứng. Cảnh báo đang mở được nhận diện qua bình luận đầu tiên trong bằng chứng để tách Page và nguồn giả lập. Thông cáo luôn cần người duyệt.
- Messenger bị chặn được chuyển người xử lý. Tin riêng không trở thành bằng chứng công khai của một bài đăng.

Kiểm thử `test/classification-model.test.js` dùng model giả lập. `test/crisis-qa.test.js` chạy trên PostgreSQL thử với callback n8n giả lập, gồm ngưỡng, Page khác, nguồn khác, dữ liệu cũ và xóa, cạnh tranh tạo cảnh báo, bằng chứng sai và quyền duyệt. Nối các workflow n8n thật với dịch vụ phân loại thuộc ngày 22/12.

### Số nhãn đúng khi chạy Qwen3 4B Instruct cục bộ

| Hướng dẫn phân loại | JSON hợp lệ | Cảm xúc | Ý định | Rủi ro | Nhạy cảm | Loại bình luận | Khớp tất cả nhãn |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 · Tiếng Việt | 12/12 | 9/12 | 10/12 | 10/12 | 9/12 | 5/6 | 7/12 |
| 2 · Tách các mức can thiệp | 12/12 | 9/12 | 10/12 | 11/12 | 9/12 | 6/6 | 6/12 |
| 3 · Tiếng Anh kèm ba ví dụ tiếng Việt khác bộ mẫu | 12/12 | 11/12 | 10/12 | 11/12 | 10/12 | 6/6 | 8/12 |

Giữ hướng dẫn thứ ba vì nhận ra cả hai tình huống khẩn cấp C04 và M06, xử lý đúng đơn hàng M02 và khớp nhiều tình huống nhất. Mỗi hướng dẫn được thử một lần trên cùng 12 tình huống. Kết quả này chỉ dùng để phát triển. Cần thêm dữ liệu độc lập để ước lượng độ chính xác trên tin thật.

Bốn trường hợp còn sai nhãn đều dừng trước bước tra nguồn. C02 bị nhầm lời khen thành khiếu nại nên có thể bỏ lỡ mẫu cảm ơn. C03 bị đánh dấu nhạy cảm. C05 bị nâng rủi ro từ LOW lên MEDIUM và đánh dấu nhạy cảm. M04 bị nhận là khiếu nại tiêu cực nhưng vẫn được xếp HIGH và nhạy cảm. M05 được phép tra nguồn, bước truy xuất phải tiếp tục kiểm tra xung đột. Chưa chấm câu trả lời hay quyết định cuối luồng.
