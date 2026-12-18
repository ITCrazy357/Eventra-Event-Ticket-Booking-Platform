# Eventra

Eventra là backend đặt vé sự kiện theo hạng vé. Người mua có thể tìm sự kiện, giữ chỗ, thanh toán và nhận vé QR. Ban tổ chức quản lý sự kiện, hạng vé và nhân viên check-in. Quản trị viên duyệt sự kiện và theo dõi các giao dịch cần đối soát.

## Tính năng

- **Tài khoản và phân quyền** — đăng ký, xác thực email, đăng nhập, làm mới phiên và đặt lại mật khẩu.
- **Danh mục sự kiện** — tìm kiếm và lọc sự kiện, quản lý địa điểm, banner, hạng vé và lịch mở bán.
- **Đặt vé** — giữ chỗ 10 phút, xử lý yêu cầu đồng thời và nhận diện yêu cầu gửi lại bằng `Idempotency-Key`.
- **Thanh toán và check-in** — tích hợp VNPay Sandbox, xác nhận thanh toán qua IPN, phát hành vé QR và kiểm tra vé tại cổng.
- **Tác vụ nền và cập nhật trực tiếp** — dùng worker để hết hạn giữ chỗ, phát hành vé và gửi email. Socket.IO thông báo khi booking đổi trạng thái.

## Công nghệ và cấu trúc

Backend dùng TypeScript, NestJS và Prisma theo kiến trúc modular monolith. PostgreSQL lưu dữ liệu nghiệp vụ và quyết định tồn kho. Redis phục vụ bộ nhớ đệm, BullMQ và đồng bộ thông báo giữa các API replica.

| Đường dẫn | Nội dung |
| --- | --- |
| `backend/src/` | API, module nghiệp vụ và worker |
| `backend/prisma/` | Schema, migration và ERD |
| `backend/test/` | Kiểm thử và kịch bản k6 |
| `frontend/` | Thư mục dành cho giao diện web |
| `observability/` | Cấu hình Prometheus, Grafana và cảnh báo |
| `deploy/` | Hướng dẫn triển khai, smoke test và backup PostgreSQL |

## Cài đặt và chạy local

Cần Git, Node.js từ **22.22** trong nhánh 22 và Docker Compose v2. Trên Windows, bật Docker Desktop ở chế độ Linux containers và dùng PowerShell.

```powershell
git clone https://github.com/ITCrazy357/Eventra-Event-Ticket-Booking-Platform.git
Set-Location Eventra-Event-Ticket-Booking-Platform
```

### Tạo cấu hình môi trường

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
node -p "require('node:crypto').randomBytes(32).toString('hex')"
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Điền hai giá trị theo thứ tự vào `AUTH_JWT_SECRET` và `TICKET_QR_SECRET` trong `backend/.env` nếu chưa có. Giữ khóa QR ổn định để đọc được vé đã phát hành.

Compose đọc `.env` ở thư mục gốc. Backend đọc `backend/.env`. Cấu hình mẫu dùng PostgreSQL trên cổng `5433`, Redis trên `6380`, Mailpit trên `1026` và S3Mock trên `9095`. Nếu đổi cổng hoặc thông tin đăng nhập, cập nhật biến kết nối tương ứng trong `backend/.env`. Để thử VNPay Sandbox, điền nhóm biến `VNPAY_*` và cấu hình địa chỉ HTTPS công khai cho IPN.

### Khởi động API và worker

```powershell
npm --prefix backend ci
docker compose up -d --wait
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run start:dev
```

- [Swagger UI](http://127.0.0.1:3000/docs) để xem và thử API.
- [Readiness](http://127.0.0.1:3000/api/v1/health/ready) để kiểm tra PostgreSQL và Redis.
- [Mailpit](http://127.0.0.1:8026) để xem mã xác thực và email vé trong môi trường local.

Trong terminal thứ hai, chạy worker xử lý hết hạn giữ chỗ, phát hành vé và gửi email.

```powershell
npm --prefix backend run start:worker
```

Dừng API và worker bằng `Ctrl+C` trong từng terminal. Dừng các dịch vụ Docker bằng `docker compose down`.

## Kiểm thử

Chạy nhanh bằng `npm --prefix backend test`. Để chạy toàn bộ kiểm thử, gồm tích hợp và E2E trên container tạm, bật Docker rồi dùng lệnh sau.

```powershell
npm --prefix backend run test:ci
```

## Tài liệu

- [Schema và ERD](backend/prisma/README.md)
- [Benchmark k6](backend/test/load/README.md)
- [Giám sát với Prometheus và Grafana](observability/README.md)
- [Triển khai Docker, CI/CD và phục hồi dữ liệu](deploy/README.md)
