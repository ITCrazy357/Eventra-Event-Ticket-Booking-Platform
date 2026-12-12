# Eventra – Event Ticket Booking Platform

Lộ trình backend 15 phase, ước lượng 12–16 tuần (2–3 giờ/ngày, tùy kinh nghiệm). Modular Monolith trước, mở rộng API replicas và worker sau. PostgreSQL là nguồn dữ liệu chính. Phạm vi MVP: vé theo hạng, chưa chọn ghế.

## Mục lục
- [Phase 01 – Foundation](Phase-01.md) — 2–3 ngày
- [Phase 02 – Database Design](Phase-02.md) — 3–4 ngày
- [Phase 03 – Authentication](Phase-03.md) — 4–5 ngày
- [Phase 04 – Event Management](Phase-04.md) — 5–7 ngày
- [Phase 05 – Booking](Phase-05.md) — 5–7 ngày
- [Phase 06 – Payment](Phase-06.md) — 5–7 ngày
- [Phase 07 – QR Ticket](Phase-07.md) — 4–5 ngày
- [Phase 08 – Concurrency](Phase-08.md) — 5–7 ngày
- [Phase 09 – Caching](Phase-09.md) — 4–6 ngày
- [Phase 10 – Queue](Phase-10.md) — 4–5 ngày
- [Phase 11 – Realtime and Security](Phase-11.md) — 4–5 ngày
- [Phase 12 – Testing](Phase-12.md) — 5–7 ngày
- [Phase 13 – Benchmark](Phase-13.md) — 4–6 ngày
- [Phase 14 – Observability](Phase-14.md) — 3–5 ngày
- [Phase 15 – Deployment](Phase-15.md) — 5–7 ngày

## Quy tắc chung

Không dùng Redis cache làm nguồn quyết định tồn kho. Mọi chuyển trạng thái tiền/vé phải có điều kiện và transaction phù hợp. Không ghi kết quả giả định vào CV.
