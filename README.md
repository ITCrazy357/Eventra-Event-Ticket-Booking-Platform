# Eventra

Backend đặt vé sự kiện theo hạng vé, xây dựng dưới dạng modular monolith với NestJS. PostgreSQL lưu dữ liệu nghiệp vụ và quyết định tồn kho. Redis phục vụ cache và các luồng xử lý nền ở các phase sau.

## Cấu trúc thư mục

| Vị trí | Nội dung |
| --- | --- |
| `backend/` | API NestJS, mã nguồn, cấu hình Node.js và kiểm thử |
| `frontend/` | Thư mục dành cho ứng dụng web Eventra |
| `compose.yaml` | PostgreSQL và Redis cho môi trường local |
| `Eventra-Development-Roadmap/` | Lộ trình phát triển |
| `Eventra-Database-Design/` | ERD, SQL và tài liệu thiết kế database |

## Chạy Phase 01 trên máy local

Cần Node.js 22 LTS, Git và Docker Desktop với Docker Compose. Chạy từ thư mục gốc Eventra trong PowerShell.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
npm --prefix backend ci
docker compose up -d --wait
npm --prefix backend run start:dev
```

Mở [Swagger UI](http://127.0.0.1:3000/docs) hoặc [OpenAPI JSON](http://127.0.0.1:3000/docs-json). Để chạy bản build, dùng `npm --prefix backend run build` rồi `npm --prefix backend start`.

| Endpoint | Kết quả |
| --- | --- |
| `GET /api/v1/health/live` | `200` khi API nhận được request |
| `GET /api/v1/health/ready` | `200` khi PostgreSQL chạy được `SELECT 1` và Redis trả `PONG`. `503` kèm trạng thái từng dịch vụ khi một kết nối lỗi |

API trả kết quả trong `data` và lỗi trong `error`. ConfigModule kiểm tra địa chỉ dịch vụ và cổng API ngay khi khởi động. Global ValidationPipe kiểm tra DTO và từ chối các trường ngoài DTO. PostgreSQL và Redis kết nối qua `pg` và `ioredis` cho health check. Prisma, migration và seed thuộc Phase 02.

Compose đọc `.env` ở thư mục gốc. Backend đọc `backend/.env` khi chạy các lệnh npm ở trên. Cổng local của PostgreSQL và Redis mặc định là `5433` và `6380`. Khi đổi thông tin kết nối của Compose, cập nhật `DATABASE_URL` và `REDIS_URL` tương ứng trong `backend/.env`.

Dừng stack bằng `docker compose down`. Volume PostgreSQL được giữ lại để dùng cho lần chạy tiếp theo.

## Kiểm thử Foundation

`npm --prefix backend test` build TypeScript và kiểm tra khởi động với cấu hình lỗi, validation DTO, format phản hồi, versioning, readiness và Swagger. Các test HTTP thay kết quả của health provider để chạy độc lập với Docker.

Để kiểm tra kết nối với hai dịch vụ thật, chạy các lệnh sau trong terminal thứ hai khi API đang hoạt động.

```powershell
docker compose ps
Invoke-RestMethod http://127.0.0.1:3000/api/v1/health/ready | ConvertTo-Json -Depth 5
```

Khi cả hai dịch vụ healthy, phần `checks` phải có `postgres: up` và `redis: up`. Có thể dừng Redis của Eventra bằng `docker compose stop redis`, kiểm tra readiness chuyển sang `503` và liveness vẫn trả `200`, rồi khôi phục bằng `docker compose up -d --wait redis`. Readiness phải trở về `200` mà không cần khởi động lại API.

Nếu `node --version` báo thiếu phiên bản đang hoạt động trên Windows, chạy `nvm list` và `nvm use <phiên-bản-22-đã-cài>` trong terminal của bạn. Nếu Docker báo thiếu named pipe, mở Docker Desktop, đợi engine khởi động rồi kiểm tra bằng `docker version`. Để kiểm tra thiết lập và log của stack, dùng `docker compose config --quiet` và `docker compose logs postgres redis`.

### Kết quả ngày 2026-12-12

| Kiểm tra | Kết quả trên Windows |
| --- | --- |
| Backend test trên Node.js 22 | Build thành công, 7/7 test pass |
| Compose và Swagger | PostgreSQL 16 và Redis 7 healthy, `/docs` và `/docs-json` truy cập được |
| Kết nối thật | Readiness trả `200`, PostgreSQL và Redis đều `up` |
| Dừng từng container | Readiness trả `503` và báo đúng dịch vụ `down`. Liveness vẫn trả `200` |
| Khởi động lại từng container | Readiness tự về `200` mà không cần khởi động lại API |

Ban đầu trình quản lý Node trên Windows chưa có phiên bản active. Lần kiểm thử dùng trực tiếp bản Node.js 22 đã được cài. Docker CLI ban đầu báo thiếu Linux engine pipe và kết nối được sau khi mở Docker Desktop dưới tài khoản Windows hiện tại.

## Roadmap và thiết kế dữ liệu

[Roadmap phát triển](Eventra-Development-Roadmap/Eventra-Roadmap/README.md) định nghĩa 15 phase. [Thiết kế database](Eventra-Database-Design/Eventra-Database/README.md) nhóm SQL theo 13 mảng nghiệp vụ. Nhóm DB 01 là Auth/RBAC. Phase 01 của roadmap là nền tảng chạy ứng dụng.

Phase 02 cần chốt schema MVP dựa trên [ERD](Eventra-Database-Design/Eventra-Database/docs/ERD.md) và [quy tắc nghiệp vụ của roadmap](Eventra-Development-Roadmap/Eventra-Roadmap/Business-Rules.md). Có ba điểm cần đối chiếu trước khi đưa SQL vào migration đầu tiên.

- Roadmap chỉ bán theo hạng vé. Blueprint có thêm ghế gán, sơ đồ ghế, waiting room và promotion.
- Roadmap có trạng thái sự kiện `ON_SALE` và booking `PENDING_PAYMENT`. Blueprint không có `ON_SALE` trong constraint của `events`, dùng `HELD` cho booking và gắn payment vào `orders`.
- Roadmap mô tả `available + reserved + sold = capacity`. Blueprint lưu `held` và `sold`, rồi tính số vé khả dụng bằng `capacity - held - sold`.

Các file SQL gốc được giữ làm tài liệu tham chiếu. Compose khởi tạo PostgreSQL trống cho đến bước migration.
