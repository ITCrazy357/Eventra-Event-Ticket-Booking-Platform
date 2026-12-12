# Redis / BullMQ
| Key | Type | TTL / policy |
|---|---|---|
| event:detail:{id} | String JSON | 60s, invalidate sau commit |
| events:list:{queryHash} | String JSON | 30s, TTL jitter |
| inventory:view:{typeId} | String JSON | 2–5s, chỉ hiển thị |
| waiting:{sessionId} | ZSET | tới khi kết thúc mở bán |
| waiting:seq:{sessionId} | Counter | tới khi kết thúc mở bán |
| admission:{tokenHash} | String | 2 phút đề xuất |
| rate:{scope}:{subject} | Counter | theo cửa sổ rate limit |

Waiting room dùng INCR lấy sequence và ZADD nguyên tử qua Lua, tránh enqueue trùng; admission worker giới hạn tốc độ, lưu trạng thái admission vào PostgreSQL trước khi cấp token. Kiểm tra token hash, user, session, expiry và consume trong transaction booking. Redis mất dữ liệu: dừng admission, khôi phục từ waiting_room_entries theo created_at/id (thứ tự gần đúng); nếu cần FIFO tuyệt đối bổ sung sequence bền vững. Redis không quyết định tồn kho cuối cùng.

BullMQ queues: booking-expiry (jobId booking ID), payment-webhook (webhook ID), refund, notification, outbox. Retry exponential backoff, dead-letter/failed monitoring; sweeper DB phục hồi job bị mất. Production nên tách Redis cache (eviction) khỏi Redis queue (noeviction, persistence). Socket.IO phát cập nhật sau commit, client reconnect đọc lại API.
