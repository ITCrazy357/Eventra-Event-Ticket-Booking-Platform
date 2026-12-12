# Phase 11 – Realtime and Security

**Thời gian:** 4–5 ngày

**Công nghệ:** Socket.IO, Redis Adapter, Throttler, Helmet

**Phụ thuộc:** Hoàn thành phase 10.

## Checklist triển khai

- [ ] Thông báo trạng thái
- [ ] room authorization
- [ ] rate limit IP/user
- [ ] giới hạn giữ vé
- [ ] CORS
- [ ] audit
- [ ] không log secret

## Tiêu chí nghiệm thu

Spam bị giới hạn; không nhận sự kiện của user khác; dữ liệu realtime chỉ mang tính tham khảo.

## Minh chứng cần lưu

- Commit và hướng dẫn chạy lại.
- Test case, kết quả test và quyết định kỹ thuật.
- Cập nhật README và ghi lại lỗi gặp phải.
