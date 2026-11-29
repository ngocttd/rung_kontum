-- Nhật ký đo vẽ của khảo sát hiện trường (MobileGIS): cách đo (đi bộ ghi GPS / chạm bản đồ / chỉnh từ ranh vùng nghi vấn),
-- vết GPS kèm sai số và thời điểm từng điểm, các thao tác chỉnh đỉnh, và đối tượng được đo lại (vùng khoanh, vùng biến động).
-- Dùng để truy lại lịch sử đo và để áp ranh đo thực địa vào vùng khoanh sau khi kết quả được duyệt.
ALTER TABLE mobile.field_surveys ADD COLUMN IF NOT EXISTS measure jsonb;
