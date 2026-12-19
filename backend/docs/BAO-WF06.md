# BAO-WF06 · Hiệu quả video

Trong **Chuyển thể & báo cáo → Báo cáo chuyên đề → Hiệu quả video**, ADMIN hoặc EDITOR chọn kỳ theo giờ Việt Nam rồi tạo báo cáo. REVIEWER cũng xem được kết quả và tải CSV. Muốn làm mới số liệu, tạo báo cáo mới. Thử lại chỉ xử lý bộ dữ liệu đã lưu khi chạy lần đầu.

## Dữ liệu và cách tính

- Kỳ tính từ mốc đầu đến trước mốc cuối, yêu cầu ISO 8601 có múi giờ, tối đa 366 ngày. Giới hạn 500 tác vụ và 500 lịch mỗi báo cáo. API trả 422 khi vượt giới hạn để người dùng chia nhỏ kỳ. Mọi truy vấn dùng Page của máy chủ.
- Tác vụ lấy từ `video.generate` theo ngày tạo. Thời gian trung bình dùng `WorkflowJob.updatedAt - createdAt` của tác vụ đã tạo MP4 thành công, gồm thời gian hàng đợi. Không dùng thời điểm duyệt của VideoAsset. Loại mock khỏi tổng và ghi số mẫu riêng.
- Chỉ cộng USD khi duy nhất một attempt có biên nhận trùng jobId và attemptId, với `receipt.billing` chứa providerJobId khớp, receiptId, status CONFIRMED, currency USD và amountMicros nguyên không âm. Các adapter hiện tại chưa cung cấp biên nhận tính phí này. Khi thiếu, chi phí để trống. Không lấy giá ước tính hay tự gọi dịch vụ tính phí.
- Lịch Facebook theo scheduledAt, trạng thái tại lúc chụp, gồm cả MP4 nhập ngoài. Chỉ coi PUBLISHED đã xác minh khi có ID Reel, mốc gửi và mốc xác minh. Ghép bài Facebook cùng Page và externalPostId. Dùng một FacebookMetricSnapshot mới nhất trong kỳ sau xác minh cho mỗi bài. Lượt xem, cảm xúc, bình luận và chia sẻ là số tích lũy, mỗi chỉ số có số mẫu riêng. Ví dụ hai lần ghi 10 và 15 lượt xem cho cùng bài đóng góp 15. Giá trị 0 vẫn được tính, ô trống là thiếu dữ liệu.

## Hợp đồng và các node

1. `POST /api/video-effectiveness-reports` nhận from, to và giữ snapshot trong WorkflowArtifact. Backend gửi jobId, entityId, context qua webhook `video-effectiveness-report` có xác thực. ID triển khai là `commPRVideoMetrics06`.
2. Kiểm tra giới hạn kỳ, kiểu số, trạng thái và dữ liệu thiếu. Dữ liệu chuyển sang workflow không gồm prompt, nội dung, token hay mã tác vụ nhà cung cấp.
3. Tính số tác vụ, nhóm lỗi, thời gian và chi phí có chứng từ.
4. Tính kết quả lịch đăng, tổng từng chỉ số và số bài có dữ liệu.
5. Gắn nguồn, thời điểm, kỳ báo cáo và cách tính.
6. Gửi jobId, entityId, result tới `POST /api/workflow-internal/video-effectiveness-reports/callback`. Backend tính lại từ snapshot, chỉ cho job RUNNING của Page hiện tại hoàn thành một lần. Callback lặp hoặc cũ bị bỏ qua. Lỗi hoặc timeout đưa báo cáo về FAILED.

Danh sách dùng `GET /api/specialty-reports?kind=video-effectiveness`. CSV và thử lại dùng `GET /api/specialty-reports/:id/csv` và `POST /api/specialty-reports/:id/retry`. Không cần migration. Workflow chỉ đọc dữ liệu video và Facebook đã lưu.

## Kiểm thử 15/12/2026

Chạy `node n8n/scripts/build-workflows.mjs` từ gốc. Trong backend với PostgreSQL kiểm thử đã migrate, chạy `RUN_DB_TESTS=true node --test test/video-effectiveness.test.js`. Các ca gồm biên kỳ, tách Page, nhập ngoài, callback đồng thời, số liệu trùng, thiếu chi phí và CSV.

Kiểm thử local dùng PostgreSQL riêng và thực thi JavaScript từ JSON qua trình mô phỏng webhook. 147/147 kiểm thử hồi quy backend đạt. Lint, TypeScript và build frontend đạt. Playwright kiểm tra EDITOR tạo báo cáo và tải CSV ở 1280 px, REVIEWER xem ở 390 px. Dữ liệu mẫu gồm một tác vụ thành công 27 giây, không có biên nhận.
