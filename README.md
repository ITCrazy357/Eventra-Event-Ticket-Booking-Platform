# Eventra

Backend đặt vé sự kiện theo hạng vé, xây dựng dưới dạng modular monolith với NestJS. PostgreSQL lưu dữ liệu nghiệp vụ và quyết định tồn kho. Redis phục vụ cache và hàng đợi BullMQ.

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
│   │   │   ├── categories/     # Danh mục sự kiện
│   │   │   ├── venues/         # Địa điểm theo organizer
│   │   │   ├── events/         # Sự kiện, duyệt, banner và hạng vé
│   │   │   ├── bookings/       # Giữ vé, lịch sử, hủy và job hết hạn
│   │   │   ├── payments/       # VNPay Sandbox, IPN và đối soát
│   │   │   ├── tickets/        # Phát hành vé QR, email và check-in
│   │   │   └── health/         # Liveness và readiness
│   │   ├── common/http/       # Xử lý lỗi và định dạng phản hồi dùng chung
│   │   ├── config/            # Kiểm tra biến môi trường
│   │   ├── queue/             # Worker, đối soát outbox và Bull Board
│   │   └── database/          # Prisma service, kết nối và seed
│   └── test/                  # Kiểm thử API và tích hợp database
├── frontend/                   # Ứng dụng web
└── compose.yaml                 # PostgreSQL, Redis, Mailpit và S3Mock local
```

Mỗi module giữ controller, service và DTO thuộc cùng nghiệp vụ. `app.module.ts` lắp ghép các module, còn `configure-app.ts` cấu hình HTTP dùng chung. Khi một module cần provider từ module khác, khai báo dependency qua `imports` và `exports` của NestJS. Ví dụ `organizers` dùng guard do `auth` cung cấp. [NestJS Feature Modules](https://docs.nestjs.com/modules#feature-modules)

## Chạy Eventra trên máy local

Cần Node.js 22 LTS từ bản 22.12, Git và Docker Desktop với Docker Compose. Chạy từ thư mục gốc Eventra trong PowerShell.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
```

Dùng lệnh dưới đây hai lần để tạo hai khóa riêng. Điền vào `AUTH_JWT_SECRET` và `TICKET_QR_SECRET` trong `backend/.env`. Nếu đã có `AUTH_JWT_SECRET`, chỉ tạo thêm khóa QR. Giữ khóa QR ổn định để tải lại ảnh của các vé đã phát hành.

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

Mở terminal riêng và chạy `npm --prefix backend run start:worker` để xử lý hết hạn giữ chỗ, phát hành vé và gửi email vé. Worker dùng bản build trong `backend/dist`.

| Endpoint | Kết quả |
| --- | --- |
| `GET /api/v1/health/live` | `200` khi API nhận được request |
| `GET /api/v1/health/ready` | `200` khi PostgreSQL chạy được `SELECT 1` và Redis trả `PONG`. `503` kèm trạng thái từng dịch vụ khi một kết nối lỗi |

API trả kết quả trong `data` và lỗi trong `error`. ConfigModule kiểm tra địa chỉ dịch vụ và cổng API ngay khi khởi động. Global ValidationPipe kiểm tra DTO và từ chối các trường ngoài DTO. Prisma và PostgreSQL health check dùng chung một pool `pg`. Redis dùng `ioredis`.

Compose đọc `.env` ở thư mục gốc. Backend đọc `backend/.env` khi chạy các lệnh npm ở trên. Cổng local của PostgreSQL và Redis mặc định là `5433` và `6380`. Khi đổi thông tin kết nối của Compose, cập nhật `DATABASE_URL` và `REDIS_URL` tương ứng trong `backend/.env`.

Mailpit local dùng cổng SMTP `1026` và [giao diện đọc email](http://127.0.0.1:8026). Khi đổi `MAILPIT_SMTP_PORT`, cập nhật `SMTP_PORT` của backend. Cấu hình SMTP hỗ trợ `SMTP_USER`, `SMTP_PASSWORD` và `SMTP_SECURE`. SMTP có tài khoản yêu cầu TLS khi kết nối.

S3Mock local dùng `http://127.0.0.1:9095` và bucket `eventra-media` theo mặc định. Cập nhật `S3_ENDPOINT` và `S3_BUCKET` của backend nếu đổi `S3MOCK_PORT` hoặc `S3MOCK_BUCKET`. Nếu đã có `backend/.env` từ phase trước, thêm các biến `S3_*` từ `backend/.env.example`. [S3Mock](https://github.com/adobe/S3Mock)

Dừng stack bằng `docker compose down`. Volume PostgreSQL và S3Mock dùng lại được ở lần chạy tiếp theo.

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

## Quản lý sự kiện Phase 04

Các đường dẫn dưới đây dùng tiền tố `/api/v1`. Quản trị viên có quyền sửa danh mục và duyệt sự kiện. Chủ organizer và thành viên `MANAGER` có vai trò `ORGANIZER` quản lý sự kiện, địa điểm và hạng vé trong organizer của mình.

Tài khoản mới nhận vai trò `CUSTOMER`. Khi thử trên local, gán vai trò `ADMIN` hoặc `ORGANIZER` cho tài khoản đã xác thực trong `user_roles`. Tạo bản ghi `organizers` với `owner_id` là ID tài khoản phụ trách. Bộ kiểm thử tự chuẩn bị các tài khoản và organizer riêng.

| Endpoint | Nội dung |
| --- | --- |
| `GET /events`, `GET /events/:slug` | Danh mục sự kiện đã công bố. Hỗ trợ `q`, `categoryId`, `status`, `from`, `to`, `page`, `limit`. Khoảng `from` và `to` lọc theo giờ bắt đầu. |
| `/categories`, `/categories/:id` | Đọc công khai, tạo, sửa và xóa qua tài khoản `ADMIN`. |
| `/organizers/:organizerId/venues`, `/organizers/:organizerId/venues/:id` | Danh sách, chi tiết, tạo, sửa và xóa địa điểm theo organizer. |
| `/organizers/:organizerId/events`, `/organizers/:organizerId/events/:eventId` | Danh sách, chi tiết, tạo, sửa và xóa sự kiện theo organizer. |
| `POST /organizers/:organizerId/events/:eventId/{submit,open-sales,complete,cancel}` | Gửi duyệt, mở bán, hoàn tất sau giờ kết thúc hoặc hủy trước giờ bắt đầu. |
| `GET /admin/events`, `POST /admin/events/:eventId/review` | Danh sách chờ duyệt và quyết định `approve` hoặc `reject`. Từ chối yêu cầu `reason`. |
| `/organizers/:organizerId/events/:eventId/ticket-types` | Tạo hạng vé bằng `POST`. Sửa hoặc xóa theo ID hạng vé. Chi tiết sự kiện trả danh sách các hạng vé. |
| `PUT /organizers/:organizerId/events/:eventId/banner` | Gửi multipart với trường `file`. API nhận PNG, JPEG hoặc WebP tối đa 2 MiB. Chi tiết sự kiện công khai trả `bannerUrl`. |

Sửa hoặc xóa sự kiện và hạng vé ở trạng thái `DRAFT` hoặc `REJECTED`. Sự kiện gửi duyệt cần thời điểm bắt đầu trong tương lai và ít nhất một hạng vé có sức chứa cùng khung bán còn hiệu lực. Dùng chuỗi số nguyên VND cho `price` và giờ ISO 8601 có múi giờ cho các mốc thời gian. Giờ kết thúc bán muộn nhất là giờ bắt đầu sự kiện. `canBook` là thông tin hiển thị tại thời điểm đọc. API đặt vé kiểm tra lại trạng thái, thời gian và tồn kho trong giao dịch giữ vé.

Hủy sự kiện giải phóng vé đang giữ, thu hồi vé đã phát hành còn hiệu lực, và tạo một `refund_requests` cho mỗi khoản thanh toán đã áp dụng cần hoàn. PostgreSQL thực hiện các thay đổi trong cùng giao dịch. Nếu tồn kho hoặc thanh toán cần đối soát, API trả `409` và rollback. Phase 06 cho quản trị viên xem các yêu cầu để xử lý qua cổng VNPay theo quyền merchant.

### Kiểm thử quản lý sự kiện

Mở terminal PowerShell riêng khi PostgreSQL và S3Mock local đang chạy. Dùng database test riêng để kiểm tra API, phân quyền và ghi dữ liệu.

```powershell
docker compose exec -T postgres createdb -U eventra eventra_events_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_events_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run test:events
```

Bộ kiểm thử dùng bucket S3Mock riêng và dọn bucket sau khi chạy. Nếu dùng cổng khác, đặt `EVENTRA_TEST_S3_PORT`.

Ngày 2026-12-12, kiểm thử quản lý sự kiện pass 6/6 trên PostgreSQL và S3Mock. Các ca kiểm tra quyền organizer, CRUD, duyệt, tìm kiếm và phân trang, banner, khung bán, hoàn tất sự kiện, rollback khi hủy và chống tạo yêu cầu hoàn tiền trùng. S3Mock giữ được tệp thử nghiệm sau khi khởi động lại. Cảnh báo Prisma adapter khi đọc danh sách được xử lý bằng cách chạy truy vấn danh sách và đếm qua pool, bỏ transaction đọc dùng chung một kết nối.

## Đặt vé Phase 05

Gửi Bearer token khi gọi các endpoint dưới tiền tố `/api/v1`. `POST /bookings` cần thêm header `Idempotency-Key` từ 1 đến 128 ký tự thuộc nhóm chữ cái ASCII, chữ số, `.`, `_`, `:` hoặc `-`.

| Endpoint | Kết quả |
| --- | --- |
| `POST /bookings` | Gửi `eventId` và `items` gồm `ticketTypeId`, `quantity`. Tạo đơn giữ vé trả `201`. |
| `GET /bookings` | Lịch sử của tài khoản hiện tại. Hỗ trợ `status`, `page` và `limit`. |
| `GET /bookings/:id` | Chi tiết đơn và giá của từng hạng vé. |
| `POST /bookings/:id/cancel` | Hủy đơn đang chờ thanh toán và trả lại số vé đã giữ. Gọi lại trả trạng thái đã ghi. |

Mỗi hạng vé xuất hiện một lần trong `items` và số lượng phải nằm trong giới hạn của hạng vé. Backend đọc giá từ database và trả các số tiền VND dưới dạng chuỗi. Gửi lại cùng key, sự kiện và số lượng từng hạng trả `200` với đơn đã có, kể cả khi thứ tự các dòng thay đổi. Dùng lại key với nội dung khác trả `409`. Mỗi tài khoản có phạm vi key riêng.

Giao dịch đặt vé khóa theo tài khoản và key để xử lý retry, giữ khóa chia sẻ trên sự kiện và cập nhật tồn kho theo thứ tự ID hạng vé. Mỗi lần giữ vé cần thỏa `capacity - reserved - sold >= quantity`. API kiểm tra giờ bán theo đồng hồ PostgreSQL sau khi chờ khóa và chốt `expiresAt` đúng 10 phút kể từ `createdAt`. [PostgreSQL row-level locks](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS) · [PostgreSQL date and time functions](https://www.postgresql.org/docs/16/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT)

Worker nhận job hết hạn từ BullMQ rồi kiểm tra thời hạn và trạng thái booking bằng PostgreSQL. Hủy hoặc hết hạn khóa đơn rồi cập nhật trạng thái và trả tồn kho trong cùng giao dịch. Khi worker nhận lại một đơn đã xử lý, số vé chỉ được trả một lần. [BullMQ delayed jobs](https://docs.bullmq.io/guide/jobs/delayed)

### Kiểm thử đặt vé

Chạy từ thư mục gốc trong một terminal test riêng, với PostgreSQL và Redis local đang hoạt động.

```powershell
docker compose exec -T postgres createdb -U eventra eventra_bookings_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_bookings_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run test:bookings
```

Ngày 2026-12-12, 6/6 ca đặt vé và 27/27 kiểm thử hồi quy pass. Các ca xác nhận giá chụp, retry cùng key, rollback khi thiếu vé, giới hạn tồn kho khi đặt đồng thời, giờ bán kết thúc trong lúc chờ khóa, quyền xem đơn, và chống trả vé hai lần. Một lượt cron tự chạy đã chuyển đơn thử nghiệm sang `EXPIRED` và giải phóng số vé đang giữ. `npm audit --omit=dev` báo 0 lỗ hổng trong dependency runtime.

## Thanh toán Phase 06

Điền `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` và `VNPAY_RETURN_URL` từ merchant Sandbox vào `backend/.env`. Đặt Return URL tới `/api/v1/payments/vnpay/return` và đăng ký IPN HTTPS công khai tới `/api/v1/payments/vnpay/ipn` trên cổng merchant. Giá trị `VNPAY_RETURN_URL` và tài khoản Sandbox phải khớp cấu hình ở VNPay. Trong môi trường local dùng secret thử nghiệm, test tạo callback có chữ ký và gửi tới IPN của Eventra. [Đặc tả thanh toán VNPay](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html)

| Endpoint | Nội dung |
| --- | --- |
| `POST /api/v1/bookings/:bookingId/payments/vnpay` | Chủ đơn đang còn lượt giữ vé nhận `paymentUrl` Sandbox. Gọi lại khi giao dịch còn chờ sẽ dùng cùng mã giao dịch. |
| `GET /api/v1/bookings/:bookingId/payments` | Chủ đơn xem trạng thái giao dịch do Eventra lưu. |
| `GET /api/v1/payments/vnpay/ipn` | Callback server-to-server. Trả JSON `RspCode` và `Message` theo VNPay. |
| `GET /api/v1/payments/vnpay/return` | Xác minh chữ ký và đọc trạng thái trong database để hiển thị kết quả. |
| `GET /api/v1/admin/payments/{review,refund-requests}` | Quản trị viên xem khoản cần đối soát và yêu cầu hoàn tiền đang chờ. |

Giá lấy từ booking và được nhân 100 khi gửi VNPay. Đơn thanh toán qua VNPay cần tối thiểu 5.000 VND. IPN xác minh HMAC SHA-512, mã merchant, mã giao dịch và số tiền. Giao dịch thành công hợp lệ trước hạn chuyển booking sang `CONFIRMED`, chuyển tồn kho `reserved` sang `sold` và ghi một bản ghi `BOOKING_CONFIRMED` trong outbox. Job phát hành vé QR xử lý bản ghi này. [VNPay FAQ](https://sandbox.vnpayment.vn/apis/docs/faqs/) · [Đặc tả IPN](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html)

Khoản thanh toán được ghi nhận sau hạn hoặc sau khi đơn đã hủy được đưa vào hàng hoàn tiền. Hệ thống giữ nguyên trạng thái và tồn kho của đơn đã hết hạn hoặc đã hủy. Nếu IPN đến sau hạn khi booking vẫn ở trạng thái `PENDING_PAYMENT`, IPN giải phóng lượt giữ trong cùng giao dịch. Khoản thu lần hai cho đơn đã thanh toán chỉ tạo thêm yêu cầu hoàn tiền. Các kết quả VNPay có dấu hiệu sai lệch hoặc nghi ngờ được ghi `REVIEW_REQUIRED` để đối soát. Thao tác hoàn tiền trên VNPay do quản trị viên xử lý theo quyền merchant Sandbox. [Mã trạng thái VNPay](https://sandbox.vnpayment.vn/apis/docs/bang-ma-loi/)

### Kiểm thử thanh toán

Mở terminal PowerShell riêng từ thư mục gốc khi PostgreSQL và Redis local đang chạy.

```powershell
docker compose exec -T postgres createdb -U eventra eventra_payments_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_payments_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run test:payments
```

Ngày 2026-12-12, 8/8 ca thanh toán và 33/33 kiểm thử hồi quy pass trên PostgreSQL với callback VNPay có chữ ký thử nghiệm. Kiểm thử xác nhận Return URL giữ nguyên dữ liệu, IPN lặp chỉ xác nhận một lần, thanh toán đến muộn giữ nguyên phần tồn kho đã cấp lại, và lỗi khi chuyển tồn kho rollback cả booking lẫn payment. Bộ test cũng kiểm tra giao dịch cần đối soát và IPN chạy cùng lúc với hủy sự kiện.

## Vé QR và check-in Phase 07

Worker phát hành vé cho booking có khoản thanh toán đã áp dụng. Mỗi suất vé ứng với một cặp `booking_item_id`, `sequence`. Worker ghi yêu cầu gửi email khi phát hành đủ vé. Đơn có tối đa 20 vé nhận ảnh QR đính kèm. Đơn lớn hơn nhận email xác nhận và lấy ảnh qua API vé. Người dùng có thể nhận email trùng nếu tiến trình dừng sau khi SMTP nhận thư và trước khi database ghi nhận hoàn tất. Các lần gửi lại dùng cùng vé.

Ảnh QR mã hóa token được tạo từ ID vé và `TICKET_QR_SECRET` bằng HMAC SHA-256. Database lưu hash để tra cứu khi quét. Giữ token và ảnh QR riêng tư. [Thư viện QRCode](https://github.com/soldair/node-qrcode) · [Nodemailer attachments](https://nodemailer.com/message/attachments)

Các endpoint dưới đây yêu cầu Bearer token, với tiền tố `/api/v1`.

| Endpoint | Nội dung |
| --- | --- |
| `GET /tickets` | Liệt kê vé của tài khoản hiện tại, hỗ trợ `page` và `limit`. |
| `GET /tickets/:id/qr` | Chủ vé tải ảnh PNG của vé còn hiệu lực. |
| `GET /organizers/:organizerId/events/:eventId/staff` | Người quản lý organizer xem danh sách staff đã phân công. |
| `PUT` hoặc `DELETE /organizers/:organizerId/events/:eventId/staff/:staffId` | Phân công hoặc gỡ phân công staff cho sự kiện. |
| `POST /events/:eventId/check-ins` | Staff gửi JSON có `token` đọc từ QR. Nếu thành công, API trả `201` với mã vé, staff và thời điểm check-in. |

Staff cần tài khoản đã xác thực, vai trò `STAFF`, membership `STAFF` trong organizer và phân công vào đúng sự kiện. Với sự kiện `ON_SALE`, cửa sổ check-in mở 2 giờ trước giờ bắt đầu và đóng vào giờ kết thúc. Mỗi lần quét thành công chuyển `ISSUED → USED` và tạo check-in cùng audit trong một giao dịch. Vé đã dùng, bị vô hiệu hóa hoặc thuộc đơn hết hiệu lực bị từ chối. Audit chỉ ghi kết quả và ID liên quan.

### Kiểm thử vé QR

Mở terminal PowerShell riêng từ thư mục gốc khi PostgreSQL, Redis và Mailpit local đang chạy.

```powershell
docker compose exec -T postgres createdb -U eventra eventra_tickets_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_tickets_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run test:tickets
```

Ngày 2026-12-12, 7 ca vé QR và 41 bài hồi quy pass trên PostgreSQL với IPN có chữ ký thử nghiệm và Mailpit local. Hai lượt check-in đồng thời chỉ ghi một check-in. Vé `VOID` bị từ chối. Kiểm thử cũng xác nhận quyền xem vé, gửi lại email, phát hành từng lô và một lượt cron tự chạy. Kiểm tra migration trên database trống khớp schema Prisma.

## Tranh chấp tồn kho Phase 08

PostgreSQL giữ vé bằng một lệnh `UPDATE` có điều kiện `capacity - reserved - sold >= quantity`, trong cùng giao dịch với bản ghi booking. Ở mức cô lập `Read Committed`, PostgreSQL kiểm tra lại điều kiện trên phiên bản mới nhất của hàng sau khi chờ giao dịch khác. Khi cần khóa nhiều hạng vé, luồng đặt và giải phóng vé duyệt theo ID hạng vé. Kết quả thử tải bên dưới đủ để chọn PostgreSQL làm nơi xử lý tranh chấp trong phase này. [PostgreSQL Read Committed](https://www.postgresql.org/docs/16/transaction-iso.html#XACT-READ-COMMITTED)

Các giao dịch tạo booking, giải phóng lượt giữ, ghi nhận IPN và cập nhật sự kiện của organizer thử tối đa ba lần khi PostgreSQL hủy giao dịch do deadlock hoặc xung đột ghi. Mỗi lần thử chạy lại cả giao dịch sau một khoảng chờ ngắn có ngẫu nhiên. Luồng đặt vé trả `409` với `error.code: SOLD_OUT` khi hạng vé thiếu tồn kho. Bài tải đếm riêng kết quả này, lỗi hạ tầng (timeout, lỗi kết nối hoặc HTTP `5xx`) và các phản hồi bất thường khác. [PostgreSQL deadlocks](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-DEADLOCKS) · [Mã lỗi Prisma](https://www.prisma.io/docs/orm/v7/reference/error-reference#p2034)

### Chạy lại kiểm thử

Từ thư mục gốc, mở PowerShell với Docker Compose và k6 trên `PATH`. Dùng database test riêng. Nếu đã tùy chỉnh cấu hình Compose, điền tài khoản và cổng PostgreSQL tương ứng vào URL.

```powershell
docker compose up -d --wait
docker compose exec -T postgres createdb -U eventra eventra_concurrency_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_concurrency_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run test:concurrency
npm --prefix backend run test:load:bookings
```

Bài tải tự tạo hạng vé 100 suất, khởi động API riêng trên `127.0.0.1` và đăng nhập bằng tài khoản test. k6 dùng 20 VU chạy tổng cộng 1.000 lượt `POST /api/v1/bookings`, mỗi lượt giữ một vé với một key riêng. Script kiểm tra lại PostgreSQL sau khi k6 kết thúc. [k6 shared iterations](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/shared-iterations/) · [k6 thresholds](https://grafana.com/docs/k6/latest/using-k6/thresholds/)

### Kết quả ngày 2026-12-13

Thử nghiệm cô lập tái hiện lỗi đọc rồi ghi từ dữ liệu cũ. Cả 8 giao dịch cùng chấp nhận lượt giữ cho một suất, trong khi bộ đếm tồn kho chỉ ghi nhận một. Với 1.000 yêu cầu, 10 worker và 100 suất trên cùng một hàng PostgreSQL, kết quả một lượt đo là

| Cách giữ vé | Giữ thành công | Hết vé | Chạm giới hạn thử lại | Thời gian |
| --- | ---: | ---: | ---: | ---: |
| Khóa hàng bằng `SELECT FOR UPDATE` | 100 | 900 | 0 | 3.017 ms |
| So khớp `version`, tối đa 10 lần thử | 100 | 868 | 32 | 993 ms |
| `UPDATE` có điều kiện | 100 | 900 | 0 | 389 ms |

Bài thử hàng tồn kho đo riêng các thao tác SQL. Chênh lệch thời gian giữa các cách phụ thuộc vào số lần gửi truy vấn và mức tranh chấp của lượt chạy.

Với API local, k6 2.3.0 gửi đủ 1.000 yêu cầu ở 20 VU. API trả 100 lượt `201`, 900 lượt `409 SOLD_OUT`, 0 lỗi hạ tầng và 0 phản hồi bất thường. PostgreSQL ghi đúng 100 booking chờ thanh toán, mỗi booking một vé, với `reserved=100` và `sold=0`. Lượt chạy mất khoảng 8 giây và có p95 HTTP 323 ms, tính trên cả phản hồi tạo đơn và hết vé.

Build và 52 ca kiểm thử đều qua. Ca deadlock thật kiểm tra hai giao dịch khóa cùng hai hàng theo thứ tự ngược nhau. Với truy vấn SQL thô, Prisma 7.10.1 báo `P2010` và đặt SQLSTATE trong lỗi của adapter PostgreSQL. Test xác nhận giao dịch bị hủy được thử lại toàn bộ, lỗi lặp lại dừng ở lần thứ ba và lỗi SQL khác được trả ngay.

## Danh mục sự kiện và Redis Phase 09

`GET /api/v1/events` vẫn hỗ trợ `page`, `limit` và trả tổng số sự kiện theo bộ lọc. Để dùng cursor, gửi `?cursor=start&limit=20`, rồi truyền `nextCursor` vào yêu cầu kế tiếp với cùng bộ lọc. Cursor đi theo cặp `startsAt, id`, trả `items`, `limit` và `nextCursor`, kết thúc khi `nextCursor` là `null`. PostgreSQL dùng index ghép cho thứ tự này. Prisma tải thông tin organizer, category và venue theo lô. [PostgreSQL B-tree và ORDER BY](https://www.postgresql.org/docs/16/indexes-ordering.html)

Redis cache danh sách công khai ở trang đầu với `limit=20` và bộ lọc trạng thái tùy chọn. TTL dao động từ 25 đến 35 giây. Khi nhiều yêu cầu cùng gặp cache miss, mỗi tiến trình API gộp chúng thành một lượt đọc PostgreSQL cho cùng key. Header `X-Catalog-Cache` cho biết `HIT`, `MISS`, `COALESCED` hoặc `BYPASS`. [Redis cache-aside](https://redis.io/docs/latest/develop/use-cases/cache-aside/)

Mỗi thay đổi danh mục tạo revision mới trong cùng giao dịch PostgreSQL. API đọc revision đó khi tra Redis, nên các key cũ hết hiệu lực ngay sau commit và sẽ tự hết TTL. Cách này tốn một truy vấn revision ngay cả khi cache hit, đổi lại cache phục hồi sau sự cố Redis vẫn trả dữ liệu của revision hiện tại. Trang chi tiết sự kiện và luồng giữ vé đọc tồn kho trực tiếp từ PostgreSQL. Khi Redis lỗi, danh sách cũng đọc từ PostgreSQL.

### Chạy lại benchmark danh mục

Từ thư mục gốc, dùng PowerShell với Docker Compose, Node.js và k6. Ví dụ dưới đây tạo database riêng với 100.000 sự kiện, trong đó có 60.000 sự kiện công khai.

```powershell
docker compose up -d --wait
docker compose exec -T postgres createdb -U eventra eventra_catalog_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_catalog_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
Get-Content -Raw backend/test/load/catalog-fixture.sql | docker compose exec -T postgres psql -X -U eventra -d eventra_catalog_test
Get-Content -Raw backend/test/load/catalog-plan.sql | docker compose exec -T postgres psql -X -U eventra -d eventra_catalog_test
npm --prefix backend run test:load:catalog
```

Để đo baseline, dùng mã từ commit `e0f31b3` với các script `backend/test/load/catalog*` và khởi tạo database bằng migration ở commit đó. Sau khi đo baseline, áp dụng migration Phase 09 trên cùng database rồi đo lại. Mỗi phiên bản chạy ba lượt. Mỗi lượt khởi động tải 5 giây, sau đó đo 20 giây ở 10 yêu cầu/giây. Workload gồm 90% trang đầu và 10% trang offset 2.000, giữ nguyên URL giữa hai phiên bản. Bài tải báo p50, p95, p99, lỗi, lượt bỏ qua và tỷ lệ cache hit ở trang đầu. [k6 constant arrival rate](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/)

### Kết quả ngày 2026-12-15

k6 2.3.0 đo trên Windows với PostgreSQL 16 và Redis 7 chạy trong Docker. Mỗi phiên bản hoàn thành 602 yêu cầu trong ba khoảng đo, với 0 lỗi HTTP và 0 lượt bị bỏ qua. Bảng lấy trung vị của các số đo từ ba lượt.

| Chỉ số HTTP | Trước tối ưu | Sau tối ưu |
| --- | ---: | ---: |
| p50 toàn bộ | 60,97 ms | 6,20 ms |
| p95 toàn bộ | 133,70 ms | 44,06 ms |
| p99 toàn bộ | 170,56 ms | 66,61 ms |
| p95 trang đầu | 127,02 ms | 7,80 ms |
| p95 trang offset 2.000 | 133,70 ms | 75,37 ms |

Trang đầu có **538/540 lượt cache hit (99,63%)** sau warm-up. Lần đọc trang đầu trước warm-up mất 65,4 ms ở baseline và 101,4 ms khi cache miss. Các lần dò tải ở 40 và 15 yêu cầu/giây có lượt bị k6 bỏ qua nên số liệu so sánh lấy từ mức 10 yêu cầu/giây.

`EXPLAIN (ANALYZE, BUFFERS)` cho truy vấn chọn ID và thời gian của sự kiện công khai cho thấy trang đầu giảm từ 21,012 xuống 0,055 ms nhờ index. Truy vấn offset sâu giảm từ 35,866 xuống 22,813 ms nhưng vẫn duyệt 40.000 kết quả công khai. Truy vấn cursor tại cùng vị trí mất 0,132 ms và lấy 21 dòng để xác định còn trang kế tiếp. Đo riêng các trang ngoài cache ghi nhận 5 truy vấn PostgreSQL cho cả 1 và 25 sự kiện, gồm cả truy vấn đếm tổng và tải quan hệ. [PostgreSQL EXPLAIN](https://www.postgresql.org/docs/16/using-explain.html)

Build, kiểm tra schema migration và 55 ca kiểm thử đều qua. Khi đổi endpoint Redis sang cổng không lắng nghe, 6 ca hồi quy đặt vé tiếp tục qua. k6 gửi 1.000 yêu cầu cho 100 suất và nhận 100 booking, 900 phản hồi `SOLD_OUT` cùng 0 lỗi hạ tầng. PostgreSQL ghi đúng 100 suất đang giữ.

## Hàng đợi và worker Phase 10

| Hàng đợi | Tác vụ |
| --- | --- |
| `booking-expiry` | Giải phóng vé của booking còn chờ thanh toán khi tới `expiresAt`. |
| `ticket-issuance` | Phát hành tối đa 200 vé trong mỗi giao dịch và tiếp tục từ số thứ tự vé đã lưu. |
| `ticket-email` | Gửi email khi đã phát hành đủ vé. PostgreSQL giữ lease gửi thư trong tối đa 60 giây để xử lý worker bị dừng. |

Booking, xác nhận thanh toán và lần phát hành cuối cùng ghi outbox trong cùng giao dịch với thay đổi nghiệp vụ tương ứng. Migration bổ sung yêu cầu hết hạn cho các booking cũ còn chờ thanh toán. Worker quét tối đa 100 bản ghi outbox mỗi giây, dùng UUID của bản ghi làm job ID và kiểm tra lại tác vụ chưa hoàn tất sau 30 giây. Nếu Redis mất một job, lần đối soát tiếp theo có thể đưa job đó trở lại. BullMQ giao lại job đang xử lý khi worker mất khóa. [BullMQ job IDs](https://docs.bullmq.io/guide/jobs/job-ids) · [BullMQ stalled jobs](https://docs.bullmq.io/guide/workers/stalled-jobs)

Job thử tối đa 5 lần khi xử lý lỗi, với backoff lần lượt 1, 2, 4 và 8 giây. BullMQ giữ job ở trạng thái `failed` để tra nguyên nhân và lấy job ID trong Bull Board. Cả ba queue chỉ lưu ID outbox và metadata của job. Email xác thực tài khoản và đặt lại mật khẩu dùng luồng SMTP của module auth. [BullMQ retries](https://docs.bullmq.io/guide/retrying-failing-jobs)

### Vận hành local

Chạy build và migration từ thư mục gốc, rồi dùng terminal riêng cho worker và Bull Board.

```powershell
npm --prefix backend run build
npm --prefix backend run db:migrate
npm --prefix backend run start:worker
```

```powershell
npm --prefix backend run start:board
```

Bull Board chạy ở chế độ chỉ đọc trên loopback. Cổng mặc định là `3001`, có thể đặt `QUEUE_BOARD_PORT`. Worker và Bull Board dùng `QUEUE_REDIS_URL` nếu có, hoặc dùng `REDIS_URL`. Cấu hình cùng `DATABASE_URL` cho worker và dashboard để chúng dùng cùng namespace. [Bull Board local](http://127.0.0.1:3001/queues/) · [BullMQ Redis configuration](https://docs.bullmq.io/guide/connections)

Sau khi sửa nguyên nhân lỗi, dùng tên hàng đợi và job ID lấy từ Bull Board để chạy lại.

```powershell
$jobId = 'dien-uuid-job-tu-bull-board'
npm --prefix backend run queue:retry -- ticket-email $jobId
```

### Kiểm thử phục hồi

Chạy với PostgreSQL, Redis và Mailpit local cùng một database test mới. Test tự mở API và các worker con, sau đó dọn queue thuộc database đó.

```powershell
docker compose exec -T postgres createdb -U eventra eventra_queue_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_queue_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run test:queue
```

Ngày 2026-12-16, build, kiểm tra schema và 56 ca kiểm thử đều qua với BullMQ 6. Đóng cưỡng bức worker sau lô 200 vé rồi mở lại cho kết quả 201 vé, giữ nguyên 200 mã vé đã cấp và gửi một email. Bài thử xóa sớm một job hết hạn khỏi Redis xác nhận nó được dựng lại từ outbox và tồn kho được trả đúng một lần. Khi SMTP ngắt, Bull Board hiển thị job lỗi sau 5 lần thử. Sau khi khôi phục SMTP, lệnh retry gửi đúng một email trong bài thử.

Bài tải giữ vé gửi đủ 1.000 yêu cầu khi endpoint Redis dành cho queue không kết nối được. PostgreSQL ghi đúng 100 booking cho 100 suất. API trả 900 lượt hết vé và 0 lỗi hạ tầng. `npm audit --omit=dev` ghi nhận 0 lỗ hổng runtime.

## Realtime và bảo mật Phase 11

Socket.IO nhận access token trong `auth.token` và kiểm tra phiên đăng nhập bằng cùng cơ chế với HTTP. Server tự đưa socket vào phòng của tài khoản đã xác thực. Khi booking đổi trạng thái, client của chủ đơn nhận `booking.updated` với `bookingId` và `status`. PostgreSQL phát tín hiệu sau commit, kể cả khi worker hết hạn giữ chỗ. Redis Adapter chuyển sự kiện giữa các tiến trình API. Khi mất Redis, mỗi tiến trình vẫn có thể phát đến các socket local. [Socket.IO rooms](https://socket.io/docs/v4/rooms/) · [Redis Adapter](https://socket.io/docs/v4/redis-adapter/) · [PostgreSQL NOTIFY](https://www.postgresql.org/docs/16/sql-notify.html)

```js
import { io } from 'socket.io-client';

const socket = io('http://127.0.0.1:3000', {
  transports: ['websocket'],
  auth: { token: accessToken },
});
socket.on('booking.updated', ({ bookingId }) => {
  // Refresh GET /api/v1/bookings/:id using the active access token.
});
```

Đọc lại API khi kết nối lại hoặc nhận sự kiện. Socket ngắt khi JWT hết hạn, tài khoản mất quyền truy cập hoặc phiên bị thu hồi. Khi đổi access token, tạo lại kết nối với token vừa nhận. API booking và PostgreSQL là nguồn xác nhận trạng thái cuối cùng.

| Phạm vi | Giới hạn |
| --- | --- |
| Tạo booking | 1.200 yêu cầu/phút theo IP và 25 yêu cầu/phút theo tài khoản trên mỗi tiến trình API. Vượt giới hạn trả `429`. |
| Kết nối Socket.IO | 30 handshake/phút theo IP và 8 lần xác thực/phút theo tài khoản trên mỗi tiến trình API. |
| Giữ chỗ | 3 booking `PENDING_PAYMENT` chưa hết hạn cho mỗi tài khoản trên mỗi sự kiện. Vượt giới hạn trả `409 HOLD_LIMIT`. |

PostgreSQL khóa theo cặp tài khoản và sự kiện khi tạo lượt giữ. Gửi lại cùng `Idempotency-Key` vẫn trả booking đã tạo khi request nằm trong hạn mức API. Audit ghi mã booking và chuyển đổi trạng thái trong cùng giao dịch. Giá trị token, header ủy quyền và query thanh toán nằm ngoài dữ liệu audit và log lỗi HTTP. Các giới hạn IP dùng địa chỉ kết nối trực tiếp. [NestJS Throttler](https://docs.nestjs.com/security/rate-limiting)

`CORS_ORIGINS` là danh sách origin HTTP/HTTPS chính xác, cách nhau bằng dấu phẩy. App dùng allowlist này cho HTTP và WebSocket. Helmet thêm header bảo mật cho API và Swagger. [NestJS Helmet](https://docs.nestjs.com/security/helmet) · [Socket.IO CORS](https://socket.io/docs/v4/handling-cors/)

### Chạy lại kiểm thử

Dùng PostgreSQL và Redis local, rồi chạy các lệnh sau từ thư mục gốc. Điền cổng PostgreSQL đang dùng vào URL.

```powershell
docker compose exec -T postgres createdb -U eventra eventra_realtime_test
$env:EVENTRA_TEST_DATABASE_URL = 'postgresql://eventra:eventra_local_only@127.0.0.1:5433/eventra_realtime_test'
$env:DATABASE_URL = $env:EVENTRA_TEST_DATABASE_URL
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run test:realtime
npm --prefix backend run test:load:bookings
```

Kiểm thử tích hợp mở hai API dùng chung Redis và xác nhận sự kiện đi qua Redis Adapter. Token sai và origin ngoài allowlist bị từ chối. Chỉ chủ booking nhận thông báo, rollback không phát sự kiện và logout ngắt các socket của phiên. Trong 8 request đồng thời của cùng tài khoản, PostgreSQL giữ đúng 3 booking. Sau khi hủy một booking, tài khoản có thể giữ suất mới.

Bài tải k6 dùng 60 tài khoản test với phiên hợp lệ để đo tranh chấp tồn kho trong giới hạn mỗi tài khoản. Với 1.000 yêu cầu mua một vé, API trả 100 lượt tạo booking, 900 lượt `SOLD_OUT` và 0 lỗi hạ tầng. PostgreSQL ghi đúng 100 suất đang giữ trên 100 suất.

Build, kiểm tra schema và 59 ca kiểm thử đều qua trên PostgreSQL 16, Redis 7 và Mailpit local. Lượt hồi quy đầu phát hiện test Foundation cần cập nhật kỳ vọng cho cấu hình CORS mặc định. Lượt chạy lại toàn bộ đã qua. `npm audit --omit=dev` ghi nhận 0 lỗ hổng runtime.

## Kiểm thử backend Phase 12

Cài Node.js 22.22 trở lên trong nhánh 22 LTS và bật Docker Desktop ở chế độ Linux containers. Chạy từ thư mục gốc.

```powershell
npm --prefix backend ci
npm --prefix backend run test:ci
```

Lệnh chạy TypeScript build và kiểm thử nhanh trước. Sau đó Testcontainers khởi tạo PostgreSQL 16, Redis 7, Mailpit và S3Mock trên các cổng riêng, áp dụng migration, kiểm tra schema và nạp seed. Các suite dùng dịch vụ tạm và tự dọn container khi kết thúc. Không cần tạo `.env` hay chạy Docker Compose trước. [Testcontainers for Node.js](https://node.testcontainers.org/quickstart/usage/)

| Bộ kiểm thử | Phạm vi |
| --- | --- |
| Jest unit | Số tiền, thời điểm và kết quả giao dịch VNPay. |
| Foundation | Khởi động, validation, readiness, Swagger và đóng kết nối khi Redis mất kết nối. |
| Integration | Auth, schema, catalog, tồn kho đồng thời, callback lặp, hết hạn giữ chỗ, check-in đồng thời, worker retry và phục hồi sau khi Redis mất job. |
| Supertest E2E | Đăng nhập, giữ vé cuối, thử mua khi đã hết vé, từ chối callback sai số tiền, xử lý hai callback hợp lệ cùng lúc và kiểm tra tồn kho, thanh toán, outbox trong PostgreSQL. |

`npm --prefix backend test` chỉ build và chạy Jest unit cùng Foundation, phù hợp khi chưa bật Docker. Workflow **Backend CI** chạy toàn bộ suite khi push vào `main` và khi có pull request. [Jest](https://jestjs.io/docs/getting-started) · [GitHub Actions cho Node.js](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs)

Kiểm thử khi Redis không kết nối được phát hiện promise đăng ký và hủy đăng ký kênh của Socket.IO có thể bị từ chối mà chưa được xử lý. Redis Adapter giữ lệnh đăng ký chờ kết nối và xử lý các promise bị từ chối khi đóng ứng dụng.

Ca Supertest dùng runner `node:test` để Prisma tải module động như khi API chạy thật. Jest chạy các ca unit của thanh toán.

## Thiết kế dữ liệu

Xem [ERD và quy tắc dữ liệu của MVP](backend/prisma/README.md). Schema Prisma triển khai mô hình vé theo hạng. Dùng `db:migrate` để khởi tạo database ứng dụng.
