# Eventra

Backend đặt vé sự kiện theo hạng vé, xây dựng dưới dạng modular monolith với NestJS. PostgreSQL lưu dữ liệu nghiệp vụ và quyết định tồn kho. Redis phục vụ cache và các luồng xử lý nền ở các phase sau.

## Cấu trúc thư mục

```text
Eventra/
├── backend/
│   ├── prisma/                 # Schema, migration và ERD
│   ├── src/
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   │   ├── accounts/   # Đăng ký, xác thực email, đặt lại mật khẩu
│   │   │   │   ├── sessions/   # Đăng nhập, refresh token, đăng xuất
│   │   │   │   └── access/     # JWT, guard và vai trò
│   │   │   ├── organizers/     # Quyền truy cập organizer
│   │   │   └── health/         # Liveness và readiness
│   │   ├── common/http/       # Xử lý lỗi và định dạng phản hồi dùng chung
│   │   ├── config/            # Kiểm tra biến môi trường
│   │   └── database/          # Prisma service, kết nối và seed
│   └── test/                  # Kiểm thử API và tích hợp database
├── frontend/                   # Ứng dụng web
└── compose.yaml                 # PostgreSQL, Redis và Mailpit local
```

Mỗi module giữ controller, service và DTO thuộc cùng nghiệp vụ. `app.module.ts` lắp ghép các module, còn `configure-app.ts` cấu hình HTTP dùng chung. Khi một module cần provider từ module khác, khai báo dependency qua `imports` và `exports` của NestJS. Ví dụ `organizers` dùng guard do `auth` cung cấp. [NestJS Feature Modules](https://docs.nestjs.com/modules#feature-modules)

Các nghiệp vụ Event, Booking và Payment sẽ có module riêng dưới `backend/src/modules/` khi triển khai.

## Chạy Eventra trên máy local

Cần Node.js 22 LTS từ bản 22.12, Git và Docker Desktop với Docker Compose. Chạy từ thư mục gốc Eventra trong PowerShell.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
```

Dùng lệnh dưới đây để tạo secret một lần, rồi điền kết quả vào `AUTH_JWT_SECRET` trong `backend/.env`.

```powershell
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Khởi động các dịch vụ và API từ thư mục gốc.

```powershell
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

Mailpit local dùng cổng SMTP `1026` và [giao diện đọc email](http://127.0.0.1:8026). Khi đổi `MAILPIT_SMTP_PORT`, cập nhật `SMTP_PORT` của backend. Cấu hình SMTP hỗ trợ `SMTP_USER`, `SMTP_PASSWORD` và `SMTP_SECURE`. SMTP có tài khoản yêu cầu TLS khi kết nối.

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

## Xác thực Phase 03

Các đường dẫn dưới đây dùng tiền tố `/api/v1`. Có thể thử trên [Swagger UI](http://127.0.0.1:3000/docs) và lấy mã từ [Mailpit](http://127.0.0.1:8026).

| Endpoint | Nội dung |
| --- | --- |
| `POST /auth/register` | Gửi `email` và `password` để tạo tài khoản `CUSTOMER` và nhận mã xác thực. |
| `POST /auth/resend-verification` | Gửi `email` để yêu cầu mã xác thực mới. |
| `POST /auth/verify-email` | Gửi `token` nhận từ email. Thành công trả `204`. |
| `POST /auth/login` | Gửi `email` và `password` để nhận `data.accessToken` và `data.refreshToken`. |
| `POST /auth/refresh` | Gửi `refreshToken` để nhận cặp token mới. |
| `GET /auth/me`, `POST /auth/logout` | Gửi `Authorization: Bearer <accessToken>` để xem tài khoản hoặc đóng phiên hiện tại. |
| `POST /auth/forgot-password`, `POST /auth/reset-password` | Yêu cầu mã bằng `email`, rồi gửi `token` và `password` mới. Đặt lại thành công trả `204`. |
| `GET /organizers/:organizerId` | Dùng Bearer token. `ORGANIZER` và `STAFF` cần quyền sở hữu hoặc thành viên tại organizer đích. `ADMIN` có quyền đọc các organizer. |

Mật khẩu đăng ký và đặt lại dài 12–128 ký tự và được băm bằng Argon2id. Mã email dùng một lần trong 30 phút. API trả `202` chung cho yêu cầu đăng ký và gửi mã. Email được gửi nền qua SMTP, có thể yêu cầu gửi lại nếu chưa nhận được. Các endpoint xác thực công khai giới hạn số yêu cầu theo IP trên từng tiến trình API. [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) · [OWASP Forgot Password](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)

Access token có hạn 15 phút. Refresh token được lưu dưới dạng băm, thay sau mỗi lần dùng và giữ hạn tối đa 30 ngày tính từ khi đăng nhập. Client cần gửi từng yêu cầu refresh theo thứ tự. Dùng lại refresh token đã bị thay sẽ thu hồi cả phiên. Đặt lại mật khẩu thu hồi mọi phiên của tài khoản. API đọc vai trò và trạng thái phiên từ PostgreSQL khi xác thực mỗi request được bảo vệ.

### Kiểm thử xác thực

Chạy từ thư mục gốc trong terminal test riêng, với các dịch vụ Compose đang hoạt động.

```powershell
docker compose exec -T postgres createdb -U eventra eventra_auth_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_auth_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run test:auth
```

Test gửi email đến Mailpit local và tạo tài khoản cùng organizer trong database test. Nếu đổi cổng Mailpit, đặt `EVENTRA_TEST_SMTP_PORT` và `EVENTRA_TEST_MAILPIT_PORT` cho bộ test.

Ngày 2026-12-12, 7/7 test xác thực pass trên PostgreSQL và Mailpit. Các ca gồm xác thực email một lần, JWT và refresh hết hạn trả `401`, refresh đồng thời, logout, đặt lại mật khẩu, truy cập chéo organizer trả `403` và giới hạn yêu cầu trả `429`. Toàn bộ test Foundation và database cũng pass. Lần audit runtime đầu báo cảnh báo cho Nodemailer và Effect qua Prisma. Sau khi cập nhật Nodemailer và ghim bản vá Effect cho Prisma, `npm audit --omit=dev` báo 0 lỗ hổng. [Nodemailer releases](https://github.com/nodemailer/nodemailer/releases) · [Advisory của Effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw)

## Thiết kế dữ liệu

Xem [ERD và quy tắc dữ liệu của MVP](backend/prisma/README.md). Schema Prisma triển khai mô hình vé theo hạng. Dùng `db:migrate` để khởi tạo database ứng dụng.
