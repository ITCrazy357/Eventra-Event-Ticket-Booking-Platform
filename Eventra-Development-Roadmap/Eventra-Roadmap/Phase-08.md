# Phase 08 – Concurrency

**Thời gian:** 5–7 ngày

**Công nghệ:** PostgreSQL locks, Prisma, k6

**Phụ thuộc:** Hoàn thành phase 07.

## Checklist triển khai

- [ ] Tái hiện race condition ở bản test cô lập
- [ ] so sánh pessimistic, optimistic và conditional update
- [ ] retry deadlock có giới hạn
- [ ] thử Redis lock nếu cần

## Tiêu chí nghiệm thu

100 vé, 1000 request mỗi request 1 vé: không oversell; phân loại hết vé và lỗi hạ tầng.

## Minh chứng cần lưu

- Commit và hướng dẫn chạy lại.
- Test case, kết quả test và quyết định kỹ thuật.
- Cập nhật README và ghi lại lỗi gặp phải.
