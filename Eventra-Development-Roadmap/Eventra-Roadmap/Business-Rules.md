# Quy tắc nghiệp vụ

- Event: DRAFT → PENDING → PUBLISHED → ON_SALE → COMPLETED; REJECTED và CANCELLED là nhánh riêng.
- Booking: PENDING_PAYMENT → CONFIRMED hoặc EXPIRED/CANCELLED. Đơn xác nhận có thể đi qua REFUND_PENDING → REFUNDED.
- Payment: PENDING → SUCCESS/FAILED; SUCCESS → REFUND_PENDING → REFUNDED.
- Ticket: ISSUED → USED hoặc VOID.
- Tồn kho: available + reserved + sold = capacity; mỗi chuyển trạng thái cập nhật cùng transaction.
- Hết hạn và thanh toán tranh chấp: khóa hoặc conditional transition cùng booking; thanh toán muộn cần đối soát/hoàn tiền, không tự xác nhận.
- Giá lưu theo đơn, tiền VND dùng số nguyên; callback xác minh theo đơn vị của gateway.
- Outbox lưu cùng transaction; worker xử lý ít nhất một lần, consumer phải idempotent.
- QR token khó đoán; check-in kiểm tra quyền staff, sự kiện và trạng thái vé.
- MVP vé theo hạng, không chọn ghế; refund thực tế tùy quyền sandbox.
