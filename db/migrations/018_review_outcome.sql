-- Kết quả sinh ra khi duyệt xác minh (điểm cháy, vùng khoanh) ghi trên bản ghi duyệt; bản ghi xác minh là bất biến nên không chứa cột này.
ALTER TABLE mobile.verification_reviews ADD COLUMN IF NOT EXISTS outcome_ref text;
ALTER TABLE mobile.incident_verifications DROP COLUMN IF EXISTS outcome_ref;
