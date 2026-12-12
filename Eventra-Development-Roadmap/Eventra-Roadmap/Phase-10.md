# Phase 10 – Queue

**Thời gian:** 4–5 ngày

**Công nghệ:** BullMQ, Redis, Bull Board

**Phụ thuộc:** Hoàn thành phase 09.

## Checklist triển khai

- [ ] Email queue, ticket issuance, delayed expiry
- [ ] retry/backoff
- [ ] failed jobs
- [ ] transactional outbox
- [ ] worker riêng
- [ ] idempotent consumer
- [ ] reconciliation job

## Tiêu chí nghiệm thu

Worker chết rồi chạy lại không mất tác vụ hoặc phát hành trùng vé.

## Minh chứng cần lưu

- Commit và hướng dẫn chạy lại.
- Test case, kết quả test và quyết định kỹ thuật.
- Cập nhật README và ghi lại lỗi gặp phải.
