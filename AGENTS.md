# Quy định làm việc với Eventra

## Trước khi viết hoặc sửa code

- Đọc file này trước mỗi lần triển khai, sửa lỗi hoặc refactor. Đọc thêm `AGENTS.md` trong thư mục đang sửa nếu có.
- Đọc yêu cầu, tiêu chí nghiệm thu và code hiện tại trước khi chọn cách làm. Với công việc theo phase, đối chiếu roadmap và tài liệu thiết kế database local có liên quan.
- Soi xét giả định và lập luận bằng dữ kiện. Chỉ rõ mâu thuẫn hoặc rủi ro ảnh hưởng đến kết quả. Nếu thiếu thông tin quan trọng và không thể xác minh từ code hoặc tài liệu, hỏi lại trước khi quyết định. Tránh khẳng định điều chưa kiểm chứng.

## Tiêu chí chất lượng code

- Viết code gọn, dễ hiểu và đủ để chạy đúng yêu cầu. Ưu tiên luồng xử lý rõ ràng, tên có nghĩa và cấu trúc người khác dễ đọc, dễ sửa.
- Giữ modular monolith theo nghiệp vụ. Đặt controller, service và DTO trong module liên quan. Dùng `common/` cho phần thực sự dùng chung và `database/` cho hạ tầng dữ liệu.
- Tái sử dụng code hiện có khi phù hợp. Chỉ tách hàm, lớp hoặc module khi việc tách giúp hiểu trách nhiệm rõ hơn hoặc bỏ được logic trùng. Tránh thêm tầng, dependency, cấu hình hoặc chỗ mở rộng khi chưa có nhu cầu thực tế.
- Giữ hành vi mà API và dữ liệu hiện có đang dựa vào. Khi thay đổi giá, tồn kho, thanh toán hoặc vé, kiểm tra transaction, điều kiện chuyển trạng thái và hành vi khi retry hoặc chạy đồng thời.
- Sửa trong phạm vi yêu cầu. Khi review một phase, sửa trực tiếp các điểm khó hiểu hoặc lỗi có căn cứ và giữ lại phần đã đáp ứng tiêu chí.

## Trước khi chốt công việc

- Build và chạy các test liên quan. Với luồng dựa vào PostgreSQL hoặc dịch vụ khác, ưu tiên kiểm thử tích hợp khi môi trường có sẵn. Ghi rõ kết quả đã xác minh và phần còn thiếu.
- Khi commit theo phase, dùng tiêu đề tiếng Việt ngắn gọn như `6. Thanh toán qua VNPay Sandbox`, rồi `6.1`, `6.2` cho các phần con. Mô tả ngắn những gì commit đã làm.
- Giữ `Eventra-Development-Roadmap/`, `Eventra-Database-Design/` và file `.env` ở local. Kiểm tra danh sách file được commit trước khi push.
