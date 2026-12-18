# Giám sát Eventra

API ghi log JSON bằng Pino và trả `X-Request-Id` do server tạo. Dùng ID này để tìm bản ghi có cùng request trong stdout hoặc stderr. Bản ghi HTTP chỉ chứa mã yêu cầu, phương thức, mẫu route, mã phản hồi và thời gian xử lý. Mẫu route có dạng `/api/v1/bookings/:id` hoặc `unmatched`, nên slug, ID nghiệp vụ, query, body, cookie và token nằm ngoài log và nhãn metric.

- `/api/v1/health/live` kiểm tra API còn phản hồi. `/api/v1/health/ready` dùng Terminus để kiểm tra PostgreSQL và Redis. Readiness trả 503 khi một trong hai phụ thuộc ngừng đáp ứng. [NestJS Terminus](https://docs.nestjs.com/recipes/terminus)
- Metrics HTTP ghi số lượng và histogram độ trễ theo method, mẫu route và status. Counter giữ vé phân biệt lượt tạo mới, gửi lại cùng khóa, hết vé, vượt giới hạn giữ chỗ, từ chối khác và lỗi xử lý. Counter giữ vé ghi kết quả của request đã đi tới handler.
- Worker báo số job chờ, đang xử lý, trì hoãn và thất bại từ BullMQ. Dashboard lấy thêm trạng thái dependency và số kết nối đang chờ trong pool PostgreSQL.

## Chạy Prometheus và Grafana local

Chuẩn bị database và cấu hình backend theo [hướng dẫn chạy local](../README.md), rồi build. Từ thư mục gốc, tạo hai file secret riêng cho scrape và tài khoản Grafana nếu chưa có.

```powershell
npm --prefix backend ci
npm --prefix backend run build
if (-not (Test-Path .env.metrics-token)) {
  node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))" |
    Set-Content -Encoding ascii -NoNewline .env.metrics-token
}
if (-not (Test-Path .env.grafana-password)) {
  node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))" |
    Set-Content -Encoding ascii -NoNewline .env.grafana-password
}
```

Trong **mỗi** terminal chạy API và worker, nạp cùng token. Docker Desktop truy cập hai cổng scrape qua `host.docker.internal`. Cả hai cổng yêu cầu bearer token. Khi chưa đặt `METRICS_TOKEN`, tiến trình chỉ mở các cổng ứng dụng thông thường. [Docker Desktop networking](https://docs.docker.com/desktop/troubleshoot-and-support/faqs/general/)

```powershell
$env:METRICS_TOKEN = (Get-Content .env.metrics-token -Raw).Trim()
$env:METRICS_HOST = '0.0.0.0'
```

Chạy `npm --prefix backend start` trong terminal API và `npm --prefix backend run start:worker` trong terminal worker. Giữ cổng scrape mặc định 9464 cho API và 9465 cho worker khi dùng cấu hình Prometheus đi kèm.

```powershell
docker compose --profile observability up -d prometheus grafana
docker compose --profile observability run --rm --no-deps --entrypoint /bin/promtool prometheus test rules /etc/prometheus/eventra/alerts.test.yml
```

Mở [dashboard Eventra backend](http://localhost:3030/d/eventra-overview) và đăng nhập `admin` bằng mật khẩu trong `.env.grafana-password`. Prometheus dùng [trang Targets](http://localhost:9096/targets) để hiển thị trạng thái scrape của API và worker. Dashboard và datasource được nạp từ cấu hình của repo. [Grafana provisioning](https://grafana.com/docs/grafana/latest/administration/provisioning/) · [Prometheus scrape configuration](https://prometheus.io/docs/prometheus/latest/configuration/configuration/)

Để thử cảnh báo trên môi trường local, xác nhận hai target đang `UP` rồi dừng worker trong terminal của nó. Trong khoảng một phút, `EventraExporterDown` chuyển sang `firing` ở [Prometheus Alerts](http://localhost:9096/alerts). Chạy lại worker để xác nhận cảnh báo tắt sau lần scrape khỏe tiếp theo. Prometheus cũng có rule cho dependency mất kết nối, HTTP 5xx, pool PostgreSQL có lượt chờ và queue có job thất bại. [Prometheus alerting rules](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/)

Lượt kiểm thử local xác nhận Grafana truy vấn được datasource, Prometheus scrape được cả hai tiến trình và đọc đúng job trì hoãn trong BullMQ. Cảnh báo xuất hiện khi dừng worker và tắt khi chạy lại. Khi Redis mất kết nối, API trả readiness 503 và liveness 200. Kiểm thử backend đối chiếu `X-Request-Id` với log, kiểm tra bearer token và xác nhận counter giữ vé từ request thật.
