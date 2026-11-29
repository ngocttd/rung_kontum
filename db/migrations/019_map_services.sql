-- Nguồn dịch vụ bản đồ WMS / WFS ĐƯỢC CẤP từ các phần mềm hiện có của ngành Kiểm lâm (theo dõi diễn biến rừng,
-- cơ sở dữ liệu tài nguyên rừng, EUDR, phần mềm của Hạt/Chi cục…) để tích hợp vào hệ thống:
--   WMS → lớp ảnh trên Bản đồ WebGIS / MobileGIS (máy chủ này lấy ô ảnh hộ, tài khoản dịch vụ không lộ ra trình duyệt);
--   WFS → tải đối tượng (lô rừng, chủ rừng…) về thành lớp vector bổ sung (chờ duyệt rồi mới công bố).
-- Mỗi nguồn ghi văn bản/căn cứ cấp quyền khai thác. Mật khẩu/khoá truy cập lưu MÃ HOÁ trong data (khoá ở storage/.service-key).
CREATE TABLE IF NOT EXISTS ops.map_services (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('wms', 'wfs', 'both')),
  url text NOT NULL,
  layer text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_by text,
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS store_changed ON ops.map_services;
CREATE TRIGGER store_changed AFTER INSERT OR UPDATE OR DELETE ON ops.map_services FOR EACH STATEMENT EXECUTE FUNCTION ops.notify_store_change();
