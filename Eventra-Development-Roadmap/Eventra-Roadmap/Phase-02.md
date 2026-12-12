# Phase 02 – Database Design

**Thời gian:** 3–4 ngày

**Công nghệ:** PostgreSQL, Prisma

**Phụ thuộc:** Hoàn thành phase 01.

## Checklist triển khai

- [x] Thiết kế ERD User, Organizer, Event, Category, TicketType, Booking, BookingItem, Payment, Ticket, CheckIn, RefreshToken, AuditLog
- [x] migration, seed, constraint
- [x] lưu giá tại lúc đặt
- [x] quy định trạng thái và thời gian giữ vé

## Tiêu chí nghiệm thu

Migration chạy trên DB trống; constraint chặn tồn kho âm; seed tái lập được.

## Minh chứng cần lưu

- Commit và hướng dẫn chạy lại.
- Test case, kết quả test và quyết định kỹ thuật.
- Cập nhật README và ghi lại lỗi gặp phải.

Xem [ERD và quyết định thiết kế MVP](../../backend/prisma/README.md) và [hướng dẫn chạy lại cùng kết quả kiểm thử](../../README.md#kiểm-thử-cơ-sở-dữ-liệu).
