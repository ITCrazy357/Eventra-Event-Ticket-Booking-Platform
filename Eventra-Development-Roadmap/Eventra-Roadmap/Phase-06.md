# Phase 06 – Payment

**Thời gian:** 5–7 ngày

**Công nghệ:** VNPay Sandbox, HMAC, Transaction

**Phụ thuộc:** Hoàn thành phase 05.

## Checklist triển khai

- [ ] Tạo URL
- [ ] xác minh IPN và chữ ký, số tiền, mã đơn
- [ ] idempotency
- [ ] cập nhật payment và booking
- [ ] xử lý thanh toán muộn bằng đối soát/hoàn tiền
- [ ] không tin return URL

## Tiêu chí nghiệm thu

Callback lặp không tạo vé trùng; thanh toán muộn không tự lấy lại vé đã giải phóng.

## Minh chứng cần lưu

- Commit và hướng dẫn chạy lại.
- Test case, kết quả test và quyết định kỹ thuật.
- Cập nhật README và ghi lại lỗi gặp phải.
