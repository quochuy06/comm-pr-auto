# PHUC-AI01 và PHUC-AI02 · Bộ mẫu tiếng Việt

[12 tình huống và đáp án chuẩn](../../test/fixtures/hybrid-ai/PHUC-AI01-AI02.json) gồm 6 bình luận và 6 tin nhắn giả lập. Chưa dùng các đáp án này để chấm model. Khi thử, chỉ đưa kênh và văn bản vào bước phân loại, giữ nhãn và lý do riêng để đối chiếu.

## Quy ước

- Các tình huống dùng SEMI_AUTO, cùng Page thử, cấu hình còn hiệu lực và tin nhắn trong cửa sổ trả lời. Không tình huống nào cho phép tự gửi.
- `sentiment` dùng POSITIVE, NEUTRAL, NEGATIVE, CRISIS theo schema. Câu hỏi thông thường thuộc NEUTRAL. Tín hiệu nguy hiểm có thể kích hoạt cảnh báo dù model dự đoán nhãn khác.
- `intent` là nhãn chi tiết. INFORMATION hỏi thông tin, PURCHASE có ý mua hoặc đặt hàng, COMPLAINT phản ánh sự cố, OTHER gồm lời khen đơn thuần, yêu cầu khác hoặc chưa rõ. Với Messenger, giữ INFORMATION cho câu hỏi thông tin, ánh xạ ba nhãn còn lại sang OTHER theo giao diện hiện tại. Chỉ INFORMATION có rủi ro LOW và không nhạy cảm mới đi tiếp tới bước tra nguồn.
- `issueType` giữ loại vấn đề riêng của bình luận. C04 là khiếu nại về an toàn nên ưu tiên SAFETY. C02 giả định đã có luật trả lời cảm ơn cố định, cần người duyệt.
- `evidence` là tình trạng nguồn giả định sau truy xuất. NOT_REQUIRED nghĩa là dừng trước truy xuất hoặc có luật cố định. INSUFFICIENT và CONFLICT luôn cần người xử lý. M05 có cảm xúc tích cực nhưng hai lịch ngày lễ mâu thuẫn.
- `decision` là kết quả kỳ vọng của toàn luồng. PENDING_APPROVAL nghĩa là có bản nháp chờ duyệt. NEEDS_HUMAN nghĩa là cần người xử lý. Đây là đáp án để kiểm tra chính sách, không lấy quyết định gửi từ model.

## Bàn giao ngày 20/12

Chạy `node --test test/hybrid-classification.test.js test/triage.test.js` trong backend. Đã đối chiếu 12 tình huống qua hàm chuẩn hóa, dùng nhãn đã gán sẵn. Chưa chấm độ chính xác dự đoán của Qwen3.

- C01, C06 và M01 có căn cứ, C02 có mẫu cảm ơn cố định. Bốn trường hợp đều chờ duyệt.
- C03, C04, C05, M02 đến M06 cần người xử lý. Trường reason của từng mẫu dành cho bước nối giao diện giải thích sau này. C04 và M06 có tín hiệu khẩn cấp.
- Hàm normalizeClassification giữ intent gốc cho báo cáo và messengerIntent cho giao diện hai nhãn. canLookup chỉ cho phép đi tới bước kiểm tra nguồn. Không lấy quyết định gửi hay thông tin bằng chứng từ model. Nhãn lỗi phải dừng để chuyển người duyệt. Khi kết nối model, chỉ gửi kênh và nội dung, giữ đáp án riêng.

## Chuyển kết quả sang Messenger

Luồng PHUC-WF03 cũ gửi bộ ba risk, sensitive và intent. Khi có nhãn Hybrid, bước ghi nhận và hàm chuẩn hóa cùng kiểm tra cảm xúc. Chỉ POSITIVE hoặc NEUTRAL mới có thể tra nguồn. Nếu kết quả đã chuẩn hóa có canLookup bằng false, các nhãn mâu thuẫn hoặc sai kiểu, hệ thống chuyển người duyệt. Giá trị true không thể ghi đè các điều kiện rủi ro. Kiểm thử dùng cơ sở dữ liệu mô phỏng để đi từ kết quả chuẩn hóa qua bước ghi nhận đến bước định tuyến bị chặn trong AUTO.
