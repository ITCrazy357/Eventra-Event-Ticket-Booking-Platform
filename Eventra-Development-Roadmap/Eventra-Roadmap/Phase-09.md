# Phase 09 – Caching

**Thời gian:** 4–6 ngày

**Công nghệ:** Redis, PostgreSQL Index, k6

**Phụ thuộc:** Hoàn thành phase 08.

## Checklist triển khai

- [ ] Đo baseline
- [ ] EXPLAIN ANALYZE
- [ ] index, N+1, cursor pagination
- [ ] cache-aside, TTL, invalidation, stampede protection
- [ ] cache hit ratio

## Tiêu chí nghiệm thu

So sánh p95 cùng workload; DB là nguồn tồn kho chính; cache lỗi không làm sai nghiệp vụ.

## Minh chứng cần lưu

- Commit và hướng dẫn chạy lại.
- Test case, kết quả test và quyết định kỹ thuật.
- Cập nhật README và ghi lại lỗi gặp phải.
