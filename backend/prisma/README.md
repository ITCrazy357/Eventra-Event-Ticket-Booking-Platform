# Cơ sở dữ liệu MVP của Eventra

Schema và migration trong thư mục này triển khai Phase 02. MVP bán vé theo hạng, mỗi sự kiện có một khung giờ và một địa điểm. Sơ đồ ghế, suất diễn, waiting room, khuyến mãi và outbox sẽ có schema riêng khi triển khai.

## ERD

```mermaid
erDiagram
    USER ||--o{ USER_ROLE : has
    ROLE ||--o{ USER_ROLE : assigns
    USER ||--o{ REFRESH_TOKEN : owns
    USER ||--o{ VERIFICATION_TOKEN : owns
    USER ||--o{ ORGANIZER : owns
    USER ||--o{ ORGANIZER_MEMBER : joins
    ORGANIZER ||--o{ ORGANIZER_MEMBER : has
    ORGANIZER ||--o{ VENUE : manages
    ORGANIZER ||--o{ EVENT : organizes
    VENUE ||--o{ EVENT : hosts
    CATEGORY ||--o{ EVENT : classifies
    EVENT ||--o{ TICKET_TYPE : offers
    TICKET_TYPE ||--o| TICKET_INVENTORY : tracks
    USER ||--o{ BOOKING : makes
    EVENT ||--o{ BOOKING : receives
    BOOKING ||--o{ BOOKING_ITEM : contains
    TICKET_TYPE ||--o{ BOOKING_ITEM : priced_as
    BOOKING ||--o{ PAYMENT : attempts
    PAYMENT ||--o| REFUND_REQUEST : initiates
    BOOKING ||--o{ OUTBOX_EVENT : records
    EVENT ||--o{ EVENT_STAFF : assigns
    USER ||--o{ EVENT_STAFF : checks_in_at
    BOOKING_ITEM ||--o{ TICKET : issues
    TICKET ||--o| CHECK_IN : admits
    USER ||--o{ CHECK_IN : performs
    USER o|--o{ AUDIT_LOG : acts
    ORGANIZER o|--o{ AUDIT_LOG : scopes
```

## Giá, tồn kho và thời hạn giữ vé

- Giá hiện tại nằm ở `ticket_types.price`. Khi đặt vé, giá chụp tại thời điểm đó được ghi vào `booking_items.unit_price` và tổng vào `bookings.total_amount` trong cùng transaction. Các số tiền là `bigint` theo đơn vị đồng VND. Khi trả về JSON, chuyển sang chuỗi thập phân để giữ nguyên độ chính xác.
- `ticket_inventory` lưu `capacity`, `reserved` và `sold`. Tính số vé còn lại bằng `capacity - reserved - sold`. PostgreSQL từ chối số âm và tổng giữ cộng bán vượt sức chứa. Service tạo hạng vé và bản ghi tồn kho trong cùng transaction.
- Booking mặc định ở `PENDING_PAYMENT`. PostgreSQL đặt `expires_at = created_at + 10 phút` và kiểm tra cả hai cột bằng `CHECK`. Các chuyển trạng thái giữ, xác nhận, hủy và hết hạn cập nhật booking cùng tồn kho trong một transaction. Giao dịch phối hợp với trạng thái sự kiện khóa event trước, sau đó booking theo ID và tồn kho theo ID hạng vé. Worker hết hạn cập nhật có điều kiện theo trạng thái và thời điểm hết hạn để chạy lại an toàn.
- FK ghép buộc địa điểm thuộc organizer của sự kiện và buộc hạng vé trong booking item thuộc cùng sự kiện với booking. Khóa duy nhất `(user_id, request_key)` hỗ trợ gửi lại yêu cầu. Phase 05 đối chiếu sự kiện và số lượng từng hạng khi gửi lại, rồi tính tổng tiền từ giá được chụp trong giao dịch đặt vé.

## Trạng thái nghiệp vụ

| Đối tượng | Luồng |
| --- | --- |
| Event | `DRAFT → PENDING → PUBLISHED → ON_SALE → COMPLETED`. Có nhánh `REJECTED` và `CANCELLED`. |
| Booking | `PENDING_PAYMENT → CONFIRMED`, `EXPIRED` hoặc `CANCELLED`. Khi hoàn tiền, `CONFIRMED → REFUND_PENDING → REFUNDED`. |
| Payment | `PENDING → SUCCESS`, `FAILED` hoặc `LATE_SUCCESS`. Khoản đã thu có thể đi qua `REFUND_PENDING → REFUNDED`. |
| Ticket | `ISSUED → USED` hoặc `VOID`. |

Enum kiểm tra trạng thái hợp lệ. Service ở các phase nghiệp vụ sẽ kiểm tra trạng thái nguồn và đích trước khi cập nhật. Payment liên kết trực tiếp với booking. Partial unique index chỉ cho một payment có `applied_at` trên mỗi booking, kể cả khi khoản đã áp dụng được hoàn tiền. Khoản đến muộn được ghi riêng với `applied_at` rỗng để đối soát hoặc hoàn tiền. Check-in dùng `ticket_id` làm khóa chính để chặn ghi nhận lần hai. Service kiểm tra quyền staff và trạng thái vé trong cùng transaction.

Phase 04 thêm `refund_requests` để ghi yêu cầu hoàn tiền khi hủy sự kiện. `payment_id` duy nhất và `amount > 0` bảo đảm mỗi payment chỉ có một yêu cầu hoàn tiền. Booking đã trả tiền và payment đi vào `REFUND_PENDING` cùng lúc với việc tạo yêu cầu `PENDING`. Phase 06 dùng hàng này cho cả các khoản thanh toán đến muộn hoặc bị thu hai lần để quản trị viên đối soát.

Phase 06 lưu mã phản hồi và trạng thái giao dịch do VNPay ký. Khoản cần đối soát dùng `REVIEW_REQUIRED`. Khi IPN áp dụng khoản thu vào booking, `outbox_events` nhận bản ghi `BOOKING_CONFIRMED` trong cùng giao dịch với payment, booking và tồn kho. Khóa `(type, booking_id)` bảo đảm Phase 07 có một yêu cầu phát hành cho mỗi booking.

Phase 07 xử lý `BOOKING_CONFIRMED` để phát hành vé theo lô tối đa 200, tiếp tục từ số thứ tự đã lưu khi phải chạy nhiều lượt. Sau khi phát hành đủ, job ghi `TICKETS_EMAIL` cho booking. `available_at` cho phép gửi thử lại và hạn chế nhiều tiến trình gửi cùng một email. `event_staff` khóa duy nhất `(event_id, user_id)` để xác định người phụ trách check-in. Check-in dùng khóa chính `ticket_id` và cập nhật có điều kiện `ISSUED → USED` trong cùng giao dịch với audit.

## Migration và dữ liệu nền

Chạy `npm --prefix backend run db:migrate` từ thư mục gốc để áp dụng migration đã commit. Chạy `npm --prefix backend run db:seed` để thêm bốn vai trò và bốn danh mục. Seed giữ dữ liệu đã có khi chạy lại. Việc tạo tài khoản thuộc Phase 03.

Migration Prisma là cách khởi tạo cơ sở dữ liệu ứng dụng. `CHECK` và partial unique index nằm trong SQL migration. Giữ các ràng buộc này khi tạo migration tiếp theo. `db:migrate` theo dõi lịch sử đã áp dụng, còn thay đổi schema đã triển khai được đưa vào migration mới. Bản migration đầu tiên chạy trong một transaction trên PostgreSQL trống. Nếu có lỗi SQL, PostgreSQL rollback phần DDL trong transaction.
