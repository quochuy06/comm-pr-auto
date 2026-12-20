# HUY-AI03 · Hợp đồng hỏi đáp Hybrid AI

Bản thiết kế 19/12/2026 cho Huy, Bảo và Phúc. [Yêu cầu và ba kết quả mẫu](../../test/fixtures/hybrid-ai/HUY-AI03.json) dùng tình huống C01 của Phúc, nguồn giờ mở cửa của Hoàng (mẫu `HOANG-AI01.json` trên nhánh `feat/hoang-knowledge-video`) và chế độ SEMI_AUTO. Thời gian trong mẫu là dữ liệu minh họa.

## Cách dùng

1. Backend lấy Page, kênh, chế độ và phiên bản từ bản ghi đã xác thực. `request` là bản chụp công việc `knowledge.answer` theo hợp đồng v1. Giữ `context.requestId` để nối nhật ký, giao diện và kết quả với tin đến. Mỗi lần chỉ thực hiện một trong ba kịch bản.
2. `policy` là cấu hình máy chủ cho bài thử. Giới hạn 15 giây dành cho một lần suy luận local, cần hiệu chỉnh khi đo tải. Không thêm chính sách hay khóa dịch vụ vào `context`. Trường hợp OFF dừng trước khi gọi model.
3. Mẫu mô tả kết quả sau truy xuất, soạn và kiểm tra độc lập. Nguồn và kết quả duyệt do hệ thống xác minh. Với kết quả mẫu đã chọn, ghép `{ ...request, ...response.callback }` trước khi gửi đến `POST /api/webhooks/contract-v1` qua kênh nội bộ đã xác thực. Khi chạy thật, dùng bản chụp của **lần chạy đã nhận việc**, gồm đúng `jobId`, `attemptId` và các phiên bản. Không phát lại ID mẫu.
4. `telemetry` phục vụ dashboard, `expectedDecision` là đáp án kiểm thử. Hai trường này ở ngoài callback. Chỉ chính sách backend được quyết định duyệt/gửi. Kết quả thành công là bản nháp chờ duyệt ở SEMI_AUTO.
5. `provider` và `attemptedModel` ghi đích đã thử. `model` là model thật trả kết quả, để null nếu không có câu trả lời. `latencyMs` tính theo mili giây. Khi có dự phòng, ghi riêng từng lần gọi và lý do chuyển, giữ một mã yêu cầu.

## Xử lý lỗi

| Tình huống | Kết quả dự kiến |
|---|---|
| Mất kết nối trước khi nhận việc | `LOCAL_UNAVAILABLE`, nguồn rỗng, chuyển người nếu không có dự phòng hợp lệ |
| Suy luận quá hạn | `LOCAL_TIMEOUT`, không lấy câu trả lời dang dở, không phát lại yêu cầu gửi |
| Nguồn thiếu hoặc mâu thuẫn | `SUCCEEDED` với kết quả `INSUFFICIENT` hoặc `CONFLICT`, có lý do, không có reply, chuyển người duyệt |
| JSON sai hoặc kiểm tra độc lập không đạt | `FAILED`, không tự duyệt, không lấy câu trả lời lỗi để gửi |
| Đã giao việc nhưng mất xác nhận callback | Đối soát lần chạy cũ, không tạo lần gửi mới. Nguồn hoặc cấu hình thay đổi phải đánh giá lại |

**Quy tắc dự phòng.** Mẫu mặc định tắt cloud. Chỉ thử Gemini một lần khi backend cho phép rõ ràng với tác vụ đó, nội dung được phép chuyển đi, lỗi kết nối đã xác định hoặc suy luận thuần túy đã hết hạn và còn đủ thời gian. Loại dữ liệu nhận dạng, chỉ gửi câu hỏi và đoạn nguồn cần thiết. Không chuyển cloud để vượt qua lỗi chính sách, rủi ro, thiếu nguồn hoặc xung đột. Chỉ một kết quả cuối cùng được ghi nhận. Bỏ kết quả đến muộn. Nếu đã xảy ra lỗi AI, kể cả khi có bản nháp dự phòng, chuyển người duyệt. Trước khi tích hợp AUTO phải bổ sung điều kiện này ở backend vì luồng hiện có có thể tự cho phép gửi khi nguồn và đánh giá đạt.

## Hợp đồng thử ngày 20/12

Dùng `timeoutMs = 15000` cho mỗi lượt suy luận local, tối đa một yêu cầu cùng lúc. Mặc định `allowCloud = false`. Các con số độ trễ trong mẫu là giả lập. UI dùng `requestId`, `telemetry`, `callback.status` và mã lỗi. Bản nháp hợp lệ ở SEMI_AUTO vẫn chờ người duyệt. Không coi câu trả lời của model là quyền gửi.

Kiểm tra bằng `RUN_DB_TESTS=true node --test test/hybrid-ai-contract.test.js test/workflow-contract.test.js` trên PostgreSQL thử đã migrate. Bao gồm nguồn sai Page, callback lặp và nguồn mất hiệu lực. Khi ghép các nhánh, kiểm thử đối chiếu luôn câu hỏi, kênh, quyết định và phiên bản trích dẫn C01 của Phúc và Hoàng. Mẫu dùng chung sẵn sàng cho Bảo và Phúc. Phần triển khai chọn nhà cung cấp và kết nối backend thuộc ngày 21/12.
