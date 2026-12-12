# Eventra — Database blueprint

PostgreSQL 16+, NestJS, Prisma, Redis, BullMQ. Thiết kế modular monolith.

Ứng dụng Eventra khởi tạo database qua [migration Prisma của MVP](../../backend/prisma/README.md). Hướng dẫn dưới đây dành cho việc thử blueprint trên database riêng.

## Cài đặt
`docker compose up -d`

`docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U eventra -d eventra < sql/full_schema.sql`

Chỉ chạy full_schema trên DB trống; hoặc chạy từng file 01–13 theo thứ tự, không chạy cả hai.

## Prisma
Xem prisma/README.md. SQL là nguồn chuẩn, không dùng db push để thay thế migration.

## Phân phase database
- 01: Auth / RBAC
- 02: Organization / Venue
- 03: Event
- 04: Ticket / Inventory
- 05: Booking
- 06: Waiting Room
- 07: Order / Promotion
- 08: Payment
- 09: E-Ticket
- 10: Refund
- 11: Check-in
- 12: Notification / Outbox
- 13: Analytics / Audit

Đây là cách chia phase database đề xuất, chưa đối chiếu được file roadmap ZIP gốc. Các phase setup, tối ưu, benchmark, deploy không cần bảng riêng.

## Tài liệu
- docs/ERD.md: sơ đồ tổng thể Mermaid
- docs/01.md đến 13.md: bảng và quan hệ theo phase
- docs/business-rules.md: transaction và edge cases
- docs/redis.md: thiết kế Redis/BullMQ
- docs/benchmark.md: kế hoạch đo hiệu năng

SQL chưa được chạy trên PostgreSQL thực tế trong môi trường tạo file. Đây là blueprint, không phải backend đã triển khai.
