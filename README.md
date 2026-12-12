# Eventra

Backend đặt vé sự kiện theo hạng vé, xây dựng dưới dạng modular monolith với NestJS. PostgreSQL lưu dữ liệu nghiệp vụ và quyết định tồn kho. Redis phục vụ cache và các luồng xử lý nền ở các phase sau.

## Cấu trúc thư mục

| Vị trí | Nội dung |
| --- | --- |
| `backend/` | API NestJS, Prisma schema, migration, seed và kiểm thử |
| `frontend/` | Thư mục dành cho ứng dụng web Eventra |
| `compose.yaml` | PostgreSQL và Redis cho môi trường local |
| `Eventra-Development-Roadmap/` | Lộ trình phát triển |
| `Eventra-Database-Design/` | ERD, SQL và tài liệu thiết kế database |

## Chạy Eventra trên máy local

Cần Node.js 22 LTS từ bản 22.12, Git và Docker Desktop với Docker Compose. Chạy từ thư mục gốc Eventra trong PowerShell.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
npm --prefix backend ci
docker compose up -d --wait
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run start:dev
```

Mở [Swagger UI](http://127.0.0.1:3000/docs) hoặc [OpenAPI JSON](http://127.0.0.1:3000/docs-json). Để chạy bản build, dùng `npm --prefix backend run build` rồi `npm --prefix backend start`.

| Endpoint | Kết quả |
| --- | --- |
| `GET /api/v1/health/live` | `200` khi API nhận được request |
| `GET /api/v1/health/ready` | `200` khi PostgreSQL chạy được `SELECT 1` và Redis trả `PONG`. `503` kèm trạng thái từng dịch vụ khi một kết nối lỗi |

API trả kết quả trong `data` và lỗi trong `error`. ConfigModule kiểm tra địa chỉ dịch vụ và cổng API ngay khi khởi động. Global ValidationPipe kiểm tra DTO và từ chối các trường ngoài DTO. Prisma và PostgreSQL health check dùng chung một pool `pg`. Redis dùng `ioredis`.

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

## Kiểm thử cơ sở dữ liệu

Từ thư mục gốc, mở terminal PowerShell riêng và tạo database test bên trong PostgreSQL local. Ví dụ dùng thông tin kết nối mặc định của `.env.example`.

```powershell
docker compose exec -T postgres createdb -U eventra eventra_phase2_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_phase2_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run test:db
```

Kiểm thử chạy seed hai lần trên database test. Các fixture kiểm tra ràng buộc được rollback cuối bài test. Có thể dùng lại database test bằng cách chạy từ bước đặt biến môi trường.

| Kiểm tra Phase 02 ngày 2026-12-12 | Kết quả trên PostgreSQL 16 |
| --- | --- |
| Migration trên database trống | Áp dụng thành công. Chạy lại báo không có migration chờ. Prisma diff không phát hiện khác biệt với schema. |
| Seed | Tạo 4 vai trò và 4 danh mục. Chạy lại thêm 0 bản ghi, giữ nguyên ID danh mục. |
| Giá, tồn kho và thời hạn giữ | PostgreSQL chặn số âm, vượt sức chứa và thời hạn khác 10 phút. Giá chụp vẫn giữ nguyên khi giá hạng vé thay đổi. |
| Ràng buộc liên kết và chống trùng | Chặn hạng vé khác sự kiện, payment áp dụng lần hai và check-in trùng. Ghi được khoản thanh toán muộn để đối soát. |
| Backend | 7/7 test Foundation pass. API local trả `200` ở Swagger và readiness. |

## Roadmap và thiết kế dữ liệu

[Roadmap phát triển](Eventra-Development-Roadmap/Eventra-Roadmap/README.md) định nghĩa 15 phase. [Thiết kế database](Eventra-Database-Design/Eventra-Database/README.md) nhóm SQL theo 13 mảng nghiệp vụ. Nhóm DB 01 là Auth/RBAC. Phase 01 của roadmap là nền tảng chạy ứng dụng.

Phase 02 triển khai [ERD và quy tắc dữ liệu của MVP](backend/prisma/README.md). Schema Prisma áp dụng mô hình vé theo hạng và trạng thái từ roadmap. Dùng `db:migrate` để khởi tạo database ứng dụng. Các file SQL trong blueprint phục vụ việc tham khảo thiết kế trên cơ sở dữ liệu riêng.
