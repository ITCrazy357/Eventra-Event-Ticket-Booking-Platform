# ERD tổng thể
```mermaid
erDiagram
  users ||--o{ user_roles : user_id
  roles ||--o{ user_roles : role_id
  roles ||--o{ role_permissions : role_id
  permissions ||--o{ role_permissions : permission_id
  users ||--o{ refresh_tokens : user_id
  users ||--o{ verification_tokens : user_id
  users ||--o{ organizations : owner_id
  organizations ||--o{ organization_members : organization_id
  users ||--o{ organization_members : user_id
  organizations ||--o{ venues : organization_id
  venues ||--o{ venue_sections : venue_id
  venue_sections ||--o{ seats : section_id
  organizations ||--o{ events : organization_id
  venues ||--o{ events : venue_id
  categories ||--o{ events : category_id
  events ||--o{ event_sessions : event_id
  events ||--o{ event_reviews : event_id
  users ||--o{ event_reviews : reviewer_id
  event_sessions ||--o{ ticket_types : session_id
  event_sessions ||--o{ session_seats : session_id
  seats ||--o{ session_seats : seat_id
  ticket_types ||--o{ session_seats : ticket_type_id
  users ||--o{ bookings : user_id
  event_sessions ||--o{ bookings : session_id
  bookings ||--o{ booking_items : booking_id
  ticket_types ||--o{ booking_items : ticket_type_id
  booking_items ||--o{ booking_seats : booking_item_id
  session_seats ||--o{ booking_seats : session_seat_id
  event_sessions ||--o{ waiting_room_entries : session_id
  users ||--o{ waiting_room_entries : user_id
  organizations ||--o{ promotions : organization_id
  events ||--o{ promotions : event_id
  users ||--o{ orders : user_id
  orders ||--o{ order_items : order_id
  ticket_types ||--o{ order_items : ticket_type_id
  promotions ||--o{ promotion_redemptions : promotion_id
  users ||--o{ promotion_redemptions : user_id
  orders ||--o{ payments : order_id
  order_items ||--o{ tickets : order_item_id
  session_seats ||--o{ tickets : session_seat_id
  payments ||--o{ refunds : payment_id
  users ||--o{ refunds : requested_by
  refunds ||--o{ refund_items : refund_id
  tickets ||--o{ refund_items : ticket_id
  users ||--o{ check_ins : staff_id
  tickets ||--o{ check_in_attempts : ticket_id
  users ||--o{ check_in_attempts : staff_id
  users ||--o{ notifications : user_id
  notifications ||--o{ notification_deliveries : notification_id
  users ||--o{ audit_logs : actor_id
  organizations ||--o{ audit_logs : organization_id
  events ||--o{ event_daily_metrics : event_id
```
Quan hệ trong sơ đồ là quan hệ FK khái quát; UNIQUE và nullable xem SQL.
