# Benchmark plan
Không có kết quả đo thực tế; các mục tiêu dưới đây là giả thuyết.
- Seed 100k events, 1M tickets, dữ liệu có phân bố thực tế; ghi cấu hình CPU/RAM, DB, pool, dataset, concurrency.
- Baseline GET event detail/list chưa cache; so sánh index và Redis cache, cold/warm riêng; EXPLAIN (ANALYZE, BUFFERS) trên môi trường test.
- k6 chạy cùng dataset và workload trước/sau: warmup 1 phút, đo 5 phút, 3 lần; ghi p50/p95/p99, throughput, error rate, cache hit, DB CPU và query count.
- Mục tiêu minh họa: p95 600ms -> 200ms (giảm 66.7%), không phải kết quả đã đạt.
- Booking contention: 1000 yêu cầu tranh 100 vé, kiểm tra invariant SQL; tách business rejection 409 khỏi lỗi 5xx. Test webhook duplicate, Redis outage, worker restart.
- Dùng Prometheus/Grafana theo dõi latency, queue lag, DB pool, cache hit, inventory reconciliation. Không đưa số giả định lên CV như kết quả thực.
