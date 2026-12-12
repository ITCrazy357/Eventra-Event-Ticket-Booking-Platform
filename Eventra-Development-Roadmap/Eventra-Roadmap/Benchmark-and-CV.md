# Benchmark và CV

| Metric | Baseline thực tế | Sau tối ưu | Mục tiêu minh họa |
|---|---|---|---|
| Event API p95 | TBD | TBD | 600 → 200 ms |
| Cache hit ratio | TBD | TBD | ≥80% |
| Overselling | TBD | TBD | 0 |
| Duplicate ticket | TBD | TBD | 0 |
| Unexpected error rate | TBD | TBD | <1% |

Đo cùng dữ liệu, phần cứng, số instance, workload, thời gian warmup và thời gian test. Phân biệt 409 hết vé với lỗi hệ thống. Lưu raw k6 results.

## Mẫu CV (điền số đo thật)

- Implemented Redis cache-aside and PostgreSQL indexing, reducing p95 API latency from [X] to [Y] ms under [Z] VUs.
- Prevented ticket overselling using atomic conditional updates and database transactions, validating [N] concurrent booking requests with zero oversold tickets.
- Decoupled email and ticket issuance using BullMQ and transactional outbox, improving API latency by [X]% under a controlled workload.
- Implemented idempotent payment callbacks and atomic QR check-in, preventing duplicate ticket issuance and redemption.
