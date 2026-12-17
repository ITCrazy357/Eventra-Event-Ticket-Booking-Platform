# Triển khai Eventra

Stack này triển khai backend Eventra trên Docker Linux. Nginx nhận HTTP và WebSocket, hai API replica dùng chung PostgreSQL và Redis, worker đọc outbox và xử lý BullMQ. Migration áp dụng schema và seed dữ liệu tham chiếu trước khi API và worker khởi động.

```mermaid
flowchart LR
    Client --> Gateway[Nginx]
    Gateway --> API1[API replica 1]
    Gateway --> API2[API replica 2]
    API1 --> DB[(PostgreSQL)]
    API2 --> DB
    API1 --> Redis[(Redis)]
    API2 --> Redis
    Worker --> DB
    Worker --> Redis
    Worker --> SMTP[SMTP]
    Migration --> DB
```

## Chạy từ source

Dùng Bash, Docker Engine với Compose v2, OpenSSL và curl. Trên Windows, lệnh dưới chạy trong Git Bash với Docker Desktop ở chế độ Linux containers.

```bash
bash deploy/init-secrets.sh
docker build --target runtime -t eventra-api:local backend
docker build --target migration -t eventra-migrate:local backend
docker compose -f compose.deploy.yaml up -d --wait gateway worker
curl -fsS http://127.0.0.1:8080/api/v1/health/ready
```

[Swagger](http://127.0.0.1:8080/docs) đi qua Nginx. Chỉ cổng gateway được publish và mặc định bind loopback. Đặt `EVENTRA_PORT` và `EVENTRA_CORS_ORIGINS` để đổi cổng và origin của giao diện. Khi phục vụ qua Internet, đặt đầu cuối HTTPS trước gateway và dùng origin HTTPS của ứng dụng.

Nginx ghi đè `X-Forwarded-For`, `X-Forwarded-Host` và `X-Forwarded-Proto`. API tin một hop vì cổng API nằm trong mạng Compose. Socket.IO dùng WebSocket qua Nginx. Log Nginx chỉ giữ status, thời gian và request ID do API sinh ra. [Express behind proxies](https://expressjs.com/guide/behind-proxies/) · [Nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html)

`deploy/init-secrets.sh` sinh bốn secret độc lập trong thư mục local `deploy/.secrets/` với quyền thư mục hạn chế. File được mount chỉ đọc để tiến trình trong container đọc theo vai trò. PostgreSQL dùng một mật khẩu quản trị và một tài khoản `eventra` riêng sở hữu database ứng dụng. Sao chép `deploy/.env.example` sang `deploy/.env.runtime` để cấu hình SMTP, S3 và VNPay Sandbox cho môi trường cần các dịch vụ đó. Giữ bản sao các khóa JWT/QR cùng cấu hình phục hồi được bảo vệ. Đổi khóa QR sẽ ảnh hưởng vé đã phát hành.

Để thử toàn bộ stack bằng dữ liệu dùng một lần, chạy:

```bash
bash deploy/smoke.sh
```

Script tạo tên project riêng và cổng động, xác minh hai replica nhận traffic, Nginx nâng cấp WebSocket, worker trả vé khi quá hạn và API đọc được database vừa restore. Khi kết thúc, Compose dọn container và volume thuộc project thử.

## Cập nhật bằng image từ CI/CD

GitHub Actions chạy hồi quy trước, sau đó build hai image Linux, dựng stack thử và kiểm tra restore. Job trên `main` công bố cặp image đã kiểm thử lên GHCR với tag SHA đầy đủ. [GitHub Actions và GHCR](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images)

```bash
release_sha='<sha-40-ky-tu>'
release_repository=ghcr.io/itcrazy357/eventra-event-ticket-booking-platform
export EVENTRA_API_IMAGE="$release_repository/api:$release_sha"
export EVENTRA_MIGRATION_IMAGE="$release_repository/migrate:$release_sha"
docker login ghcr.io
docker compose -f compose.deploy.yaml pull api worker migrate
docker compose -f compose.deploy.yaml up -d --wait gateway worker
```

Dùng tài khoản có quyền đọc package khi đăng nhập registry. Lưu SHA trước và tạo backup trước khi cập nhật. Quay lại cặp image SHA trước nếu schema còn tương thích. Nếu migration thay đổi schema theo cách không tương thích, phục hồi bản sao vào database riêng và xác minh dữ liệu trước khi chuyển traffic.

## Backup và restore PostgreSQL

```bash
archive=$(bash deploy/database.sh backup)
bash deploy/database.sh restore "$archive" eventra_restore_validation
docker compose -f compose.deploy.yaml exec -T postgres \
  psql -U eventra -d eventra_restore_validation -c 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL'
```

Script dùng archive định dạng custom và restore trong một transaction. Đích phải là database mới có tên bắt đầu bằng `eventra_restore_`. Lần restore trùng tên sẽ dừng ở bước tạo database. File backup mặc định nằm ở `deploy/backups/` và cần được lưu ở nơi có quyền truy cập hạn chế. Archive chứa dữ liệu PostgreSQL, bao gồm outbox và lịch sử migration. Khi phục hồi toàn hệ thống, cấu hình lại SMTP, S3, khóa ứng dụng, dữ liệu đối tượng và môi trường Redis của bản khôi phục. [pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html) · [pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html)

## Luồng giữ vé, thanh toán và phát hành

```mermaid
sequenceDiagram
    participant Buyer as Người mua
    participant API as API qua Nginx
    participant DB as PostgreSQL
    participant VNPay
    participant Worker
    participant Queue as Redis/BullMQ
    Buyer->>API: Tạo booking với Idempotency-Key
    API->>DB: Giữ chỗ và ghi outbox hết hạn trong transaction
    API-->>Buyer: Booking chờ thanh toán
    Buyer->>API: Tạo yêu cầu thanh toán
    API-->>Buyer: URL VNPay có chữ ký
    Buyer->>VNPay: Thanh toán
    VNPay->>API: IPN có chữ ký
    API->>DB: Xác nhận thanh toán, tồn kho và outbox phát hành
    API-->>VNPay: Mã xác nhận IPN
    Worker->>DB: Đối soát outbox chưa xử lý
    Worker->>Queue: Xếp job theo ID outbox
    Queue-->>Worker: Giao job
    Worker->>DB: Phát hành vé theo lô và ghi outbox email
```

ERD và ràng buộc tồn kho nằm trong [tài liệu schema](../backend/prisma/README.md). Workload, cấu hình máy và số đo p95/p99 nằm trong [benchmark Phase 13](../README.md#benchmark-backend-phase-13).

## Mục mô tả dự án cho CV

**Eventra | Event Ticket Booking Backend** · NestJS, PostgreSQL, Prisma, Redis, BullMQ, Docker, Nginx

- Implemented transactional ticket reservations, idempotent payment callbacks and outbox-driven ticket issuance. A local k6 run sent 1,000 booking requests for 100 tickets and recorded exactly 100 holds in PostgreSQL.
- Containerized two API replicas and a background worker behind Nginx and added GitHub Actions for backend tests and Docker builds.
