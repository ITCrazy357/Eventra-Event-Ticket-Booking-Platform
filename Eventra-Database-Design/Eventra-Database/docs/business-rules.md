# Business rules & transaction design

## Booking / inventory
- Mọi thao tác ghi tồn kho dùng transaction PostgreSQL. Khóa booking trước, rồi inventory theo thứ tự ticket_type_id, rồi session_seats theo ID; retry deadlock có giới hạn. Không gọi gateway trong transaction.
- Kiểm tra event PUBLISHED, thời gian mở bán, session và ticket type cùng session, ghế thuộc venue của event, mode ASSIGNED có đúng số ghế, GENERAL không có ghế, giới hạn mua và currency đồng nhất. Các quan hệ chéo này do service kiểm tra trong transaction; FK đơn lẻ không đủ.
- Giữ vé: tạo booking + items, cập nhật inventory có điều kiện (ví dụ dưới), chuyển ghế AVAILABLE -> HELD, thêm booking_seats. Nếu bất kỳ bước nào thất bại rollback toàn bộ. Request key trùng trả booking cũ nếu payload tương đương, khác payload trả 409.
```sql
UPDATE ticket_inventory SET held=held+$2
WHERE ticket_type_id=$1 AND capacity-held-sold >= $2
RETURNING id;
```
- Booking hết hạn sau 10 phút theo đồng hồ DB. Worker BullMQ và sweeper định kỳ khóa booking, kiểm tra HELD và expires_at <= now(), giảm held, giải phóng ghế và booking_seats.released_at, hủy order pending, release promotion. Job lặp lại không được giảm held lần nữa.
- Khi thanh toán hợp lệ trước hạn: khóa booking/order, kiểm tra trạng thái, chuyển held sang sold, ghế SOLD, booking CONFIRMED, order PAID, phát hành tickets và outbox trong cùng transaction. Giữ booking_seats active cho đến khi vé bị thu hồi và ghế được phép bán lại.
- Không cho chỉnh capacity dưới held+sold, không sửa sơ đồ ghế đang có booking. Đối soát inventory với booking/ticket định kỳ.

## Payment / refund
- Giá và currency chụp tại booking, order lưu snapshot; tiền là bigint theo đơn vị nhỏ nhất (VND là đồng), serialize thành string khi trả JSON. Không dùng float.
- Promotion: khóa promotion, đếm RESERVED + USED toàn hệ thống và theo user, kiểm tra scope/thời hạn, tạo redemption; khi thanh toán chuyển USED. Giảm giá không vượt subtotal. Chuẩn hóa code/email trước khi ghi.
- Gateway webhook: xác minh chữ ký trên raw body, merchant, amount, currency, order reference. Ghi webhook với unique provider/event ID; chỉ trả thành công sau khi lưu bền vững. Worker khóa record, xử lý idempotent, cập nhật processed cùng transaction. Không tin redirect từ browser.
- Nếu thanh toán sau hạn hoặc đã có payment áp dụng: ghi LATE_SUCCESS, không cấp vé, tạo yêu cầu hoàn tiền idempotent. Không bỏ qua giao dịch thực đã thu tiền. Payment provider ID phải có khi thành công.
- Refund: khóa payment, ticket và order; tổng refund đang xử lý/thành công không vượt tiền đã thu; ticket phải chưa check-in, chuyển REFUND_PENDING. Gateway gọi ngoài transaction với idempotency key. Khi xác nhận thành công chuyển REFUNDED, cập nhật order và audit. Khi thất bại cuối cùng trả ticket VALID. Mặc định không mở bán lại vé đã refund (sold giữ nguyên); nếu thêm tính năng bán lại cần giảm sold và giải phóng seat/hold trong cùng transaction. Phân bổ discount vào từng vé bằng quy tắc làm tròn xác định để tổng refund không vượt total.

## Check-in / security
- QR chứa token ngẫu nhiên đủ entropy, DB chỉ lưu hash. Kiểm tra staff thuộc organization, đúng session, cửa sổ check-in, ticket VALID. Khóa ticket, update CHECKED_IN, insert check_ins trong một transaction; unique ticket_id chặn quét trùng. Log attempt thất bại riêng sau rollback.
- Không lưu dữ liệu thẻ, secret, raw token trong log. Webhook payload cần lọc dữ liệu nhạy cảm và retention. Mọi query organizer phải scope organization; global role không thay thế kiểm tra membership.
- Outbox ghi cùng transaction nghiệp vụ, worker dùng FOR UPDATE SKIP LOCKED hoặc lease; consumer dedupe theo event ID. BullMQ có thể giao lại job.
- Analytics rebuild từ payment/refund/ticket, nhóm theo ngày timezone event và currency; không cộng nhiều currency. Audit append-only bằng quyền DB riêng khi triển khai.

## Acceptance tests
1. 1000 request tranh 100 vé: không quá 100 vé held + sold; không có counter âm.
2. Hai user cùng ghế: chỉ một thành công. Booking retry không giữ thêm vé.
3. Expiry và webhook chạy đồng thời: chỉ một transition hợp lệ; late payment được refund.
4. Webhook lặp 20 lần: một order paid và đúng số ticket.
5. Hai refund đồng thời không vượt số tiền; refund và check-in không cùng thành công.
6. Quét cùng QR 20 lần: một check-in. Organizer khác không đọc/sửa dữ liệu.
