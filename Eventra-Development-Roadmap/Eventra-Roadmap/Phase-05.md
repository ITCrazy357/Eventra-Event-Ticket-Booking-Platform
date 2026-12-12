# Phase 05 – Booking

**Thời gian:** 5–7 ngày

**Công nghệ:** Prisma Transaction, PostgreSQL, NestJS Schedule

**Phụ thuộc:** Hoàn thành phase 04.

## Checklist triển khai

- [ ] Tạo booking và items
- [ ] tính giá backend
- [ ] giữ vé 10 phút
- [ ] atomic conditional update
- [ ] hủy và hết hạn
- [ ] giải phóng tồn kho đúng một lần
- [ ] lịch sử đơn

## Tiêu chí nghiệm thu

Transaction rollback khi lỗi; không tồn kho âm; job hết hạn chạy lại an toàn.

## Minh chứng cần lưu

- Commit và hướng dẫn chạy lại.
- Test case, kết quả test và quyết định kỹ thuật.
- Cập nhật README và ghi lại lỗi gặp phải.
