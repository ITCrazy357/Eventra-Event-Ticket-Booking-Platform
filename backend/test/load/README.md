# Benchmark backend với k6

Dùng Node.js 22 từ bản 22.22, Docker Desktop ở chế độ Linux containers và k6 trên `PATH`. Chạy từ thư mục gốc. Bộ đo khởi động API trên loopback, tạo PostgreSQL 16 và Redis 7 tạm, áp dụng migration và nạp 100.000 sự kiện, trong đó 60.000 sự kiện công khai.

```powershell
npm --prefix backend ci
npm --prefix backend run test:load:phase13 -- smoke
npm --prefix backend run test:load:phase13
```

Mỗi lượt tạo một thư mục kết quả riêng. Khi chưa đặt `EVENTRA_BENCHMARK_OUTPUT`, dữ liệu nằm trong thư mục tạm của hệ điều hành. File `*.raw.json.gz` chứa mẫu k6 gốc. File `*.summary.json` và `*.resources.json` chứa thống kê k6, mẫu CPU/RAM của tiến trình Node và PostgreSQL, cùng số kết nối PostgreSQL. File `queue-*.json` lưu thời gian đến hạn và hoàn tất của từng job.

| Kịch bản | Workload |
| --- | --- |
| Load | Tăng lên 100 VU trong 5 giây, giữ 35 giây và giảm trong 5 giây. |
| Stress | Tăng qua các mức 100, 250 và 500 VU trong 54 giây. |
| Spike | Tăng từ 20 lên 1.000 VU trong 2 giây, giữ 10 giây rồi hạ về 20 VU để quan sát phục hồi. Toàn bài kéo dài 36 giây. |
| Cache | Ba cặp đo cùng truy vấn ở 30 request/giây, luân phiên thứ tự cache hoạt động và PostgreSQL fallback. Mỗi lượt warm-up 15 giây, nghỉ 6 giây rồi đo 30 giây. |
| Queue | Hai lô có cùng 200 job hết hạn giữ chỗ. Một lô có worker chạy sẵn, lô còn lại khởi động worker sau 8 giây. PostgreSQL xác nhận tất cả booking hết hạn và tồn kho được trả đủ. |

Tải HTTP gồm 90% yêu cầu trang đầu catalog và 10% yêu cầu chi tiết sự kiện. Mỗi VU trong load, stress và spike chờ 500 ms sau mỗi request. Ca so sánh cache dùng cùng URL, dataset và số request mỗi giây với cả hai trạng thái. Đặt `BENCH_WARMUP_SECONDS=60` và `BENCH_MEASURE_SECONDS=300` để chạy lượt so sánh dài hơn. [Grafana k6 scenarios](https://grafana.com/docs/k6/latest/using-k6/scenarios/) · [Docker stats](https://docs.docker.com/reference/cli/docker/container/stats/)

Thêm `-- load`, `-- stress` hoặc `-- spike` vào lệnh để đo lại một kịch bản. Runner tắt ghi log HTTP trong tiến trình benchmark. k6 vẫn ghi trạng thái phản hồi và thời gian từng request vào dữ liệu gốc. Smoke, load và so sánh cache kiểm tra lỗi bằng threshold. Stress và spike lưu cả phản hồi lỗi để đo giới hạn của workload.

## Kết quả local ngày 2026-12-17

Máy đo dùng Windows 11 build 26200, Intel Core i7-1165G7 với 4 nhân và 8 luồng, 15,68 GiB RAM. Docker Desktop 29.7.2 có 8 vCPU và 7,59 GiB RAM. API và k6 2.3.0 chạy trên cùng máy với Node.js 22.23.2. RPS tính trên toàn kịch bản và bao gồm các request lỗi.

| Kịch bản | VU tối đa thực đo | Request | RPS | p95 | p99 | Lỗi HTTP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Load | 100 | 7.904 | 173,9 | 19,2 ms | 34,5 ms | 0 |
| Stress | 500 | 22.033 | 405,3 | 391,5 ms | 766,8 ms | 0 |
| Spike | 1.000 | 7.554 | 208,5 | 1.877,3 ms | 2.918,6 ms | 4.004 (53,01%) |

| Kịch bản | CPU Node đỉnh | RAM Node đỉnh | CPU PostgreSQL đỉnh | RAM PostgreSQL đỉnh | Kết nối PostgreSQL đỉnh |
| --- | ---: | ---: | ---: | ---: | ---: |
| Load | 61,3% | 321,5 MiB | 14,5% | 104,6 MiB | 11 |
| Stress | 114,8% | 428,8 MiB | 35,7% | 106,1 MiB | 11 |
| Spike | 143,5% | 461,5 MiB | 98,5% | 106,6 MiB | 11 |

CPU 100% tương đương một CPU logic. Số kết nối lấy từ `pg_stat_activity` của database benchmark, trừ phiên lấy mẫu. Lượt đầy đủ có log lỗi HTTP trên console.

Lượt spike riêng với log tắt ghi nhận 8.775 request, 240,9 RPS, p95 1.980,2 ms và p99 3.027,7 ms. Cả 2.585 lỗi HTTP 500 (29,46%) đều là timeout trong lúc chờ lấy kết nối từ pool PostgreSQL. Sau khi k6 ghi nhận đã hạ về 20 VU, lượt đầy đủ và lượt chẩn đoán lần lượt nhận thêm 422 và 427 phản hồi HTTP 200.

| Đối chiếu cache | Request đo | Trung vị p95 qua ba lượt | Trung vị p99 qua ba lượt | Lượt trang đầu cache hit |
| --- | ---: | ---: | ---: | ---: |
| Đọc PostgreSQL | 2.702 | 73,10 ms | 89,37 ms | 0/2.430 |
| Dùng Redis cache | 2.702 | 7,62 ms | 22,99 ms | 2.424/2.430 |

Ba cặp có cùng 2.702 request đo cho mỗi trạng thái, 0 lỗi HTTP và 0 lượt bị k6 bỏ qua. Trung vị p95 giảm 89,6% với workload catalog này.

| Đối chiếu queue | Job hoàn tất | p95 từ lúc đến hạn | p99 từ lúc đến hạn | Hoàn tất cả lô |
| --- | ---: | ---: | ---: | ---: |
| Worker chạy sẵn | 200/200 | 4,90 giây | 5,05 giây | 5,09 giây |
| Worker khởi động sau 8 giây | 200/200 | 13,70 giây | 13,88 giây | 13,92 giây |

Mỗi lô kết thúc với 200 booking `EXPIRED`, `reserved=0` và `sold=0`. Thời gian xử lý tính từ lúc job đến hạn nên bao gồm khoảng chờ worker.
