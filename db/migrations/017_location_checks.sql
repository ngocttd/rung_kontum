-- Nhiệm vụ kiểm tra tại một VỊ TRÍ do cán bộ chọn (không gắn điểm nóng/vùng biến động/phản ánh có sẵn):
--   fire_check   – kiểm tra cháy rừng tại vị trí (tin báo, quan sát từ chòi canh…)
--   change_check – kiểm tra biến động / mất rừng tại vị trí (tin báo phá rừng, quan sát trên ảnh…)
-- (khảo sát hiện trạng rừng tại vị trí đã có: kind 'survey'). Kết quả xác minh của hai loại này ghi alert_kind = kind, alert_id = mã nhiệm vụ.
ALTER TABLE mobile.field_assignments DROP CONSTRAINT IF EXISTS field_assignments_kind_check;
ALTER TABLE mobile.field_assignments ADD CONSTRAINT field_assignments_kind_check CHECK (kind IN ('hotspot','candidate','report','survey','fire_check','change_check'));
ALTER TABLE mobile.incident_verifications DROP CONSTRAINT IF EXISTS incident_verifications_alert_kind_check;
ALTER TABLE mobile.incident_verifications ADD CONSTRAINT incident_verifications_alert_kind_check CHECK (alert_kind IN ('hotspot','candidate','report','fire_check','change_check'));
-- đối tượng sinh ra khi kết quả được duyệt (điểm cháy CH-…, vùng khoanh KV-…) – ghi trên BẢN GHI DUYỆT vì bản ghi xác minh là bất biến
ALTER TABLE mobile.verification_reviews ADD COLUMN IF NOT EXISTS outcome_ref text;
