// TÍCH HỢP DỮ LIỆU TỪ PHẦN MỀM HIỆN CÓ CỦA KIỂM LÂM qua dịch vụ chuẩn OGC WMS / WFS (GeoServer, MapServer, ArcGIS Server…).
// Quản trị đăng ký từng nguồn ĐƯỢC CẤP (ghi văn bản/căn cứ cấp quyền, tài khoản nếu có):
//   • WMS  → lớp ảnh trong danh mục lớp (Bản đồ WebGIS, MobileGIS). Máy chủ này lấy ô ảnh hộ (proxy + bộ đệm), nên tài khoản
//            dịch vụ không lộ ra trình duyệt và máy chủ nguồn không bị gọi lặp. Phạm vi hiển thị: công khai / chỉ cán bộ đăng nhập.
//   • WFS  → tải đối tượng (lô rừng, chủ rừng, ranh giới…) về thành LỚP VECTOR BỔ SUNG ở trạng thái “Chờ duyệt”; tải theo từng
//            trang nhỏ, có giãn cách giữa các lần gọi, tiếp tục được khi bị ngắt; quản trị kiểm tra rồi mới công bố.
// Mật khẩu / khoá truy cập lưu MÃ HOÁ (AES-256-GCM, khoá ở biến môi trường SERVICE_SECRET_KEY hoặc storage/.service-key), không hiện lại.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT, paths } = require('../config');
const store = require('../data/store');
const db = require('../db/pool');

const COL = 'map_services';
const AOI = [107.33, 13.91, 108.56, 15.43]; // vùng phục vụ (Kon Tum cũ) – chỉ lấy ô ảnh trong vùng này
const UA = 'WebGIS-Kiem-lam-Kon-Tum/1.0 (tich hop du lieu duoc cap)';
const err = (m, status = 400) => Object.assign(new Error(m), { status });
// dịch vụ theo workspace (…/geoserver/<ws>/ows) liệt kê tên lớp không kèm tiền tố "ws:"
const sameLayer = (a, b) => a === b || String(a).split(':').pop() === String(b).split(':').pop();

// ---------- mã hoá bí mật dịch vụ ----------
let KEY = null;
function key() {
  if (KEY) return KEY;
  let raw = process.env.SERVICE_SECRET_KEY;
  if (!raw) {
    const f = path.join(ROOT, 'storage', '.service-key');
    try { raw = fs.readFileSync(f, 'utf8').trim(); } catch { raw = crypto.randomBytes(32).toString('hex'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, raw, { mode: 0o600 }); }
  }
  KEY = crypto.createHash('sha256').update(raw).digest();
  return KEY;
}
function seal(text) {
  if (!text) return null;
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}
function open(box) {
  if (!box) return null;
  try {
    const [, iv, tag, ct] = String(box).split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64')); d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
  } catch { return null; } // khoá đổi → phải nhập lại mật khẩu
}

// ---------- bản ghi ----------
const DISPLAY = { public: 'Công khai (mọi người xem)', internal: 'Chỉ cán bộ đăng nhập (WebGIS, MobileGIS)', off: 'Không hiển thị (chỉ dùng tải WFS)' };
const AUTH = { none: 'Không cần tài khoản', basic: 'Tài khoản + mật khẩu (HTTP Basic)', header: 'Khoá trong tiêu đề HTTP (vd Authorization: Bearer …)', query: 'Khoá trong tham số URL (vd authkey=…)' };
const str = (v, n = 300) => String(v ?? '').trim().slice(0, n);
const int = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.min(hi, Math.max(lo, n)) : def; };
function cleanUrl(u) {
  let x; try { x = new URL(str(u, 600)); } catch { throw err('Địa chỉ dịch vụ không hợp lệ (cần dạng https://máy-chủ/geoserver/.../wms).'); }
  if (!/^https?:$/.test(x.protocol)) throw err('Chỉ hỗ trợ dịch vụ http/https.');
  if (x.username || x.password) throw err('Không ghi tài khoản trong địa chỉ – nhập ở mục Tài khoản truy cập (được mã hoá).');
  for (const k of [...x.searchParams.keys()]) if (/^(service|request|version|layers|typenames?|bbox|width|height|format|outputformat|srs|crs)$/i.test(k)) x.searchParams.delete(k);
  return x.toString();
}
function list() { return store.all(COL).slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))); }
function get(id) { return store.get(COL, id); }
// bản ghi để hiển thị – không bao giờ trả bí mật
function view(s) {
  const a = s.auth || {};
  return { ...s, auth: { type: a.type || 'none', username: a.username || '', header: a.header || '', param: a.param || '', has_secret: Boolean(a.secret) } };
}
function save(user, id, b) {
  const old = id ? get(id) : null;
  if (id && !old) throw err('Không tìm thấy nguồn dịch vụ', 404);
  const kind = ['wms', 'wfs', 'both'].includes(b.kind) ? b.kind : 'wms';
  const title = str(b.title, 160); if (!title) throw err('Nhập tên nguồn dữ liệu.');
  const grant = { doc: str(b.grant_doc, 200), date: str(b.grant_date, 20), by: str(b.grant_by, 200), note: str(b.grant_note, 500) };
  if (!grant.doc && !grant.by) throw err('Ghi căn cứ được cấp quyền khai thác (số văn bản / thoả thuận, đơn vị cấp) trước khi tích hợp.');
  const oldA = (old && old.auth) || {};
  const type = AUTH[b.auth_type] ? b.auth_type : 'none';
  const auth = { type, username: type === 'basic' ? str(b.auth_username, 120) : '', header: type === 'header' ? str(b.auth_header, 60) || 'Authorization' : '', param: type === 'query' ? str(b.auth_param, 60) || 'authkey' : '',
    secret: type === 'none' ? null : (b.auth_secret ? seal(String(b.auth_secret).slice(0, 2000)) : (b.auth_clear === '1' ? null : oldA.secret || null)) };
  const rec = {
    title, kind, url: cleanUrl(b.url), layer: str(b.layer, 200) || null, status: b.status === 'disabled' ? 'disabled' : 'active',
    provider: str(b.provider, 200), grant, auth,
    wms: { style: str(b.wms_style, 120), cql: str(b.wms_cql, 1000), version: b.wms_version === '1.3.0' ? '1.3.0' : '1.1.1', format: b.wms_format === 'image/jpeg' ? 'image/jpeg' : 'image/png',
      display: DISPLAY[b.display] ? b.display : 'internal', opacity: Math.min(1, Math.max(0.1, Number(b.opacity) || 0.85)), minzoom: int(b.minzoom, 3, 18, 6), maxzoom: int(b.maxzoom, 8, 22, 19), cache_hours: int(b.cache_hours, 0, 720, 24) },
    wfs: { cql: str(b.wfs_cql, 1000), id_field: str(b.wfs_id_field, 60).replace(/[^\w.]/g, ''), page: int(b.wfs_page, 50, 5000, 500), delay_ms: int(b.wfs_delay, 200, 60000, 1500) },
    updated_by: user.username,
  };
  if (/[;]|--/.test(rec.wms.cql + rec.wfs.cql)) throw err('Bộ lọc CQL không được chứa ; hoặc --');
  const row = old ? store.update(COL, id, rec) : store.insert(COL, { ...rec, created_by: user.username, imports: [] });
  store.audit(user, old ? 'service.edit' : 'service.create', row.title, { kind, url: row.url, layer: row.layer, grant });
  return row;
}
function remove(user, id) {
  const s = get(id); if (!s) throw err('Không tìm thấy nguồn dịch vụ', 404);
  if (running.has(id)) throw err('Đang tải WFS từ nguồn này – dừng trước khi xoá.');
  store.remove(COL, id); clearCache(id);
  store.audit(user, 'service.delete', s.title, { url: s.url });
}

// ---------- gọi dịch vụ nguồn ----------
function request(s, params, { timeout = 60000 } = {}) {
  const u = new URL(s.url);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  const headers = { 'User-Agent': UA };
  const a = s.auth || {}; const secret = open(a.secret);
  if (a.type !== 'none' && a.secret && !secret) throw err('Không giải mã được mật khẩu/khoá của nguồn (khoá mã hoá đã đổi) – nhập lại ở trang Dịch vụ WMS/WFS.');
  if (a.type === 'basic' && secret) headers.Authorization = `Basic ${Buffer.from(`${a.username}:${secret}`).toString('base64')}`;
  if (a.type === 'header' && secret) headers[a.header || 'Authorization'] = secret;
  if (a.type === 'query' && secret) u.searchParams.set(a.param || 'authkey', secret);
  return fetch(u, { headers, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
}
const denied = (r) => (r.status === 401 || r.status === 403 ? err(`Máy chủ nguồn từ chối truy cập (HTTP ${r.status}) – kiểm tra tài khoản/quyền được cấp.`, 502) : err(`Máy chủ nguồn trả lỗi HTTP ${r.status}.`, 502));
const ogcError = (t) => { const m = String(t).match(/<(?:\w+:)?(?:ServiceException|ExceptionText)[^>]*>([\s\S]*?)<\//); return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim().slice(0, 300) : null; };

// kiểm tra kết nối: đọc GetCapabilities, liệt kê lớp; với WFS lấy thử 1 đối tượng (tổng số, các trường)
async function check(user, id) {
  const s = get(id); if (!s) throw err('Không tìm thấy nguồn dịch vụ', 404);
  const out = { at: store.now(), ok: true, wms: null, wfs: null, message: '' };
  const tag = (n) => `<(?:\\w+:)?${n}>([^<]*)</(?:\\w+:)?${n}>`;
  const why = (e) => (e.name === 'TimeoutError' ? 'Máy chủ nguồn không phản hồi (quá thời gian).' : e.message);
  // WMS và WFS kiểm tra riêng: nhiều máy chủ mở ảnh bản đồ (GetMap) nhưng khoá tải đối tượng (GetFeature) hoặc ngược lại
  if (s.kind !== 'wfs') {
    out.wms = { ok: true };
    try {
      const r = await request(s, { SERVICE: 'WMS', REQUEST: 'GetCapabilities', VERSION: s.wms.version });
      const t = await r.text(); if (!r.ok) throw denied(r);
      if (!/WMS_Capabilities|WMT_MS_Capabilities/.test(t)) throw err(ogcError(t) || 'Không phải tài liệu WMS GetCapabilities.', 502);
      const layers = []; const re = new RegExp(`<Layer[^>]*>\\s*${tag('Name')}\\s*${tag('Title')}`, 'g'); let m;
      while ((m = re.exec(t)) && layers.length < 500) layers.push({ name: m[1].trim(), title: m[2].trim() });
      Object.assign(out.wms, { layers: layers.length, has_layer: s.layer ? layers.some((l) => sameLayer(l.name, s.layer)) : null, sample: layers.slice(0, 200) });
    } catch (e) { Object.assign(out.wms, { ok: false, message: why(e) }); }
  }
  if (s.kind !== 'wms') {
    out.wfs = { ok: true };
    try {
      const r = await request(s, { SERVICE: 'WFS', REQUEST: 'GetCapabilities', VERSION: '1.1.0' });
      const t = await r.text(); if (!r.ok && !s.layer) throw denied(r); // có khai báo lớp: một số cổng chỉ cho GetFeature – vẫn thử lấy mẫu
      const types = []; const re = new RegExp(`<(?:\\w+:)?FeatureType[^>]*>\\s*${tag('Name')}\\s*${tag('Title')}`, 'g'); let m;
      while ((m = re.exec(t)) && types.length < 500) types.push({ name: m[1].trim(), title: m[2].trim() });
      Object.assign(out.wfs, { types: types.length, has_layer: s.layer ? types.some((l) => sameLayer(l.name, s.layer)) : null, sample: types.slice(0, 200) });
      if (!/WFS_Capabilities/.test(t)) out.wfs.note = ogcError(t) || 'Máy chủ không trả GetCapabilities WFS (có thể chỉ cho phép GetFeature).';
      if (s.layer) {
        const f = await getFeatures(s, { cql: s.wfs.cql, max: 1 });
        out.wfs.total = f.total; out.wfs.fields = f.features[0] ? Object.keys(f.features[0].properties || {}).slice(0, 120) : [];
        out.wfs.geometry = f.features[0] && f.features[0].geometry ? f.features[0].geometry.type : null;
      }
    } catch (e) { Object.assign(out.wfs, { ok: false, message: why(e) }); }
  }
  const parts = [out.wms && ['WMS', out.wms], out.wfs && ['WFS', out.wfs]].filter(Boolean);
  out.ok = parts.every(([, p]) => p.ok);
  out.message = parts.map(([k, p]) => `${k}: ${p.ok ? 'kết nối được' : p.message}`).join(' · ');
  store.update(COL, id, { check: out });
  store.audit(user, 'service.check', s.title, { ok: out.ok, message: out.message });
  return out;
}

// ---------- WMS: ô ảnh XYZ qua máy chủ này ----------
const R = 20037508.342789244;
const tileLonLat = (z, x, y) => { const n = 2 ** z; const lon = (v) => (v / n) * 360 - 180; const lat = (v) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) * 180) / Math.PI; return [lon(x), lat(y + 1), lon(x + 1), lat(y)]; };
const cacheDir = (id) => path.join(paths.storage, 'cache', 'wms', id);
function clearCache(id) { try { fs.rmSync(cacheDir(id), { recursive: true, force: true }); } catch { /* */ } }
const inflight = new Map(); // id → số yêu cầu đang gọi nguồn (giới hạn để không dồn tải lên máy chủ nguồn)
async function tile(id, z, x, y) {
  const s = get(id);
  if (!s || s.status !== 'active' || s.kind === 'wfs' || !s.layer) return null;
  const w = s.wms || {};
  if (z < (w.minzoom || 6) || z > (w.maxzoom || 19) || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return { empty: true };
  const bb = tileLonLat(z, x, y);
  if (bb[0] > AOI[2] || bb[2] < AOI[0] || bb[1] > AOI[3] || bb[3] < AOI[1]) return { empty: true };
  const ext = w.format === 'image/jpeg' ? 'jpg' : 'png';
  const f = path.join(cacheDir(id), String(z), String(x), `${y}.${ext}`);
  try { const st = fs.statSync(f); if (Date.now() - st.mtimeMs < (w.cache_hours ?? 24) * 3600e3) return { file: f, type: w.format }; } catch { /* chưa có */ }
  if ((inflight.get(id) || 0) >= 6) return { busy: true };
  inflight.set(id, (inflight.get(id) || 0) + 1);
  try {
    const size = (2 * R) / 2 ** z; const minx = -R + x * size; const maxy = R - y * size;
    const p = { SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: w.version, LAYERS: s.layer, STYLES: w.style || '', FORMAT: w.format, TRANSPARENT: 'TRUE', WIDTH: 256, HEIGHT: 256,
      BBOX: [minx, maxy - size, minx + size, maxy].map((v) => v.toFixed(3)).join(','), CQL_FILTER: w.cql || undefined };
    p[w.version === '1.3.0' ? 'CRS' : 'SRS'] = 'EPSG:3857';
    const r = await request(s, p, { timeout: 25000 });
    const buf = Buffer.from(await r.arrayBuffer());
    if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) {
      const msg = r.ok ? ogcError(buf.toString('utf8')) || 'Máy chủ nguồn không trả ảnh' : `HTTP ${r.status}`;
      store.update(COL, id, { tile_error: { at: store.now(), message: msg } });
      return null;
    }
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf);
    return { file: f, type: r.headers.get('content-type') };
  } catch { return null; } finally { inflight.set(id, inflight.get(id) - 1); }
}
// lớp ảnh cho danh mục lớp (repo.overlays): internal = người xem là cán bộ đã đăng nhập
function overlays({ internal = false } = {}) {
  return list().filter((s) => s.status === 'active' && s.kind !== 'wfs' && s.layer && s.wms && (s.wms.display === 'public' || (internal && s.wms.display === 'internal')))
    .map((s) => ({ id: `ws-${s.id}`, group: 'service', title: s.title, service: true, internal: s.wms.display === 'internal', photo: true,
      source: `${s.provider || new URL(s.url).host} – dịch vụ WMS được cấp`,
      meaning: `Dữ liệu tích hợp trực tiếp từ phần mềm nguồn (${s.layer})${s.grant && s.grant.doc ? `, căn cứ ${s.grant.doc}` : ''}. Hiển thị theo dữ liệu hiện hành của nguồn; số liệu chính thức theo đơn vị quản lý nguồn.`,
      url: null, coordinates: [[AOI[0], AOI[3]], [AOI[2], AOI[3]], [AOI[2], AOI[1]], [AOI[0], AOI[1]]], opacity: s.wms.opacity,
      tiles: { url: `/dich-vu/wms/${s.id}/{z}/{x}/{y}.png`, minzoom: s.wms.minzoom, maxzoom: s.wms.maxzoom, bounds: AOI } }));
}

// ---------- WFS: tải đối tượng về lớp vector bổ sung ----------
async function getFeatures(s, { cql, max, startIndex, sortBy }) {
  const paging = startIndex !== undefined;
  const p = { SERVICE: 'WFS', REQUEST: 'GetFeature', VERSION: paging ? '2.0.0' : '1.0.0', outputFormat: 'application/json', srsName: 'EPSG:4326', CQL_FILTER: cql || undefined };
  if (paging) Object.assign(p, { TYPENAMES: s.layer, COUNT: max, STARTINDEX: startIndex, SORTBY: sortBy || undefined }); else Object.assign(p, { TYPENAME: s.layer, MAXFEATURES: max });
  const r = await request(s, p, { timeout: 180000 });
  const t = await r.text(); if (!r.ok) throw denied(r);
  let d; try { d = JSON.parse(t); } catch { throw err(ogcError(t) || 'Máy chủ nguồn không trả GeoJSON (outputFormat=application/json).', 502); }
  const feats = Array.isArray(d.features) ? d.features : [];
  const total = Number.isFinite(d.totalFeatures) ? d.totalFeatures : Number.isFinite(d.numberMatched) ? d.numberMatched : null;
  return { features: feats, total };
}
// trục toạ độ: một số máy chủ trả vĩ độ trước (EPSG:4326 trong WFS 1.1/2.0) → đổi lại kinh độ trước
function lonLatFirst(feats) {
  const pt = (() => { for (const f of feats) { let c = f.geometry && f.geometry.coordinates; while (Array.isArray(c) && Array.isArray(c[0])) [c] = c; if (Array.isArray(c)) return c; } return null; })();
  if (!pt || !(pt[0] >= 8 && pt[0] <= 24 && pt[1] >= 102 && pt[1] <= 110)) return feats;
  const sw = (c) => (typeof c[0] === 'number' ? [c[1], c[0], ...c.slice(2)] : c.map(sw));
  return feats.map((f) => ({ ...f, geometry: f.geometry ? { ...f.geometry, coordinates: sw(f.geometry.coordinates) } : null }));
}
const running = new Map(); // service id → { stop }
function patchImport(id, impId, patch) {
  const s = get(id); if (!s) return;
  store.update(COL, id, { imports: (s.imports || []).map((x) => (x.id === impId ? { ...x, ...patch } : x)) });
}
async function writeChunk(layerId, fid0, feats) {
  const rows = feats.filter((f) => f.geometry).map((f, k) => ({ i: fid0 + k, g: JSON.stringify(f.geometry), p: f.properties || {} }));
  if (!rows.length) return 0;
  await db.query(`INSERT INTO spatial.layer_features (layer_id, fid, geom, props)
    SELECT $1, (f->>'i')::int, ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(f->>'g'), 4326)), (f->'p') FROM jsonb_array_elements($2::jsonb) f ON CONFLICT (layer_id, fid) DO NOTHING`, [layerId, JSON.stringify(rows)]);
  return rows.length;
}
async function finishLayer(layerId, s, imp) {
  const layers = require('./layers');
  const n = (await db.query('SELECT count(*)::int n FROM spatial.layer_features WHERE layer_id = $1', [layerId])).rows[0].n;
  const sample = (await db.query('SELECT props FROM spatial.layer_features WHERE layer_id = $1 ORDER BY fid LIMIT 3000', [layerId])).rows.map((r) => ({ properties: r.props }));
  const ext = (await db.query('SELECT ST_XMin(e) w, ST_YMin(e) s, ST_XMax(e) e, ST_YMax(e) n FROM (SELECT ST_Extent(geom) e FROM spatial.layer_features WHERE layer_id = $1) q', [layerId])).rows[0];
  const types = (await db.query('SELECT DISTINCT GeometryType(geom) t FROM spatial.layer_features WHERE layer_id = $1 LIMIT 5', [layerId])).rows.map((r) => r.t.charAt(0) + r.t.slice(1).toLowerCase().replace('polygon', 'Polygon').replace('string', 'String').replace('point', 'Point'));
  const l = store.get('layers', layerId); if (!l) return;
  store.update('layers', layerId, { feature_count: n, importing: false,
    validation: { ...(l.validation || {}), errors: [], count: n, types, fields: layers.fieldStats(sample), bbox: ext && ext.w !== null ? [ext.w, ext.s, ext.e, ext.n].map((v) => Number(Number(v).toFixed(6))) : null,
      source_format: 'WFS', source_crs: 'EPSG:4326', source_crs_label: 'WGS84 (dịch vụ WFS)', warnings: imp.status === 'done' ? [] : ['Tải chưa trọn – xem trang Dịch vụ WMS/WFS'] } });
}

// bắt đầu (hoặc tiếp tục) tải: mode 'id' = chia theo khoảng mã số nguyên (không phụ thuộc máy chủ có sắp xếp hay không),
// mode 'page' = phân trang chuẩn WFS 2.0 (startIndex + count, sắp theo trường mã)
async function startImport(user, id, b = {}) {
  if (!db.enabled) throw err('Tải WFS cần cơ sở dữ liệu PostGIS.');
  const s = get(id); if (!s) throw err('Không tìm thấy nguồn dịch vụ', 404);
  if (s.status !== 'active') throw err('Nguồn đang tạm dừng.');
  if (s.kind === 'wms' || !s.layer) throw err('Nguồn chưa khai báo WFS và tên lớp (typeName).');
  if (running.size) throw err('Đang có một lượt tải WFS khác – chờ xong hoặc dừng lượt đó (tải lần lượt để không dồn tải lên máy chủ nguồn).');
  const resume = b.resume ? (s.imports || []).find((x) => x.id === b.resume && x.status !== 'done') : null;
  const extra = str(b.cql, 1000); if (/[;]|--/.test(extra)) throw err('Bộ lọc CQL không được chứa ; hoặc --');
  const cql = resume ? resume.cql : [s.wfs.cql, extra].filter(Boolean).map((c) => `(${c})`).join(' AND ');
  const idf = resume ? resume.id_field : s.wfs.id_field;
  const mode = resume ? resume.mode : (idf ? (b.mode === 'page' ? 'page' : 'id') : 'page');
  const first = await getFeatures(s, { cql, max: 1 });
  if (!first.features.length) throw err('Bộ lọc không có đối tượng nào.');
  let imp = resume;
  if (!imp) {
    const layer = store.insert('layers', {
      title: str(b.title, 160) || `${s.title}${extra ? ` – ${extra.slice(0, 60)}` : ''}`, source: `${s.provider || new URL(s.url).host} (WFS ${s.layer})`.slice(0, 200),
      description: `Tải từ dịch vụ WFS được cấp (${s.grant.doc || s.grant.by}); bộ lọc: ${cql || 'không'}; lúc ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}.`.slice(0, 1000),
      style: { color: '#2e7d32' }, status: 'staging', big: true, geojson: null, feature_count: 0, importing: true, service_id: s.id,
      validation: { errors: [], count: 0, types: [], fields: [], warnings: ['Đang tải'], source_format: 'WFS', source_crs: 'EPSG:4326', source_crs_label: 'WGS84 (dịch vụ WFS)' }, uploaded_by: user.username,
    });
    await store.drain();
    imp = { id: crypto.randomUUID(), at: store.now(), by: user.username, layer_id: layer.id, cql, mode, id_field: idf, total: first.total, done: 0, requests: 0, cursor: mode === 'id' ? int(b.start_id, -1e12, 1e12, 0) : 0, window: s.wfs.page, status: 'running' };
    store.update(COL, id, { imports: [imp, ...(s.imports || [])].slice(0, 20) });
  } else patchImport(id, imp.id, { status: 'running', error: null, resumed_by: user.username });
  store.audit(user, resume ? 'service.wfs.resume' : 'service.wfs.import', s.title, { cql, mode, total: first.total, layer_id: imp.layer_id });
  const ctl = { stop: false }; running.set(id, ctl);
  run(s, imp, ctl, user).catch(() => {}).finally(() => running.delete(id));
  return imp;
}
async function run(s, imp0, ctl, user) {
  const page = s.wfs.page; const delay = s.wfs.delay_ms; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let { cursor, window: W, done, requests } = imp0; const total = imp0.total; const seen = new Set();
  let fid = (await db.query('SELECT COALESCE(max(fid), -1) + 1 n FROM spatial.layer_features WHERE layer_id = $1', [imp0.layer_id])).rows[0].n;
  done = (await db.query('SELECT count(*)::int n FROM spatial.layer_features WHERE layer_id = $1', [imp0.layer_id])).rows[0].n;
  let empty = 0; let status = 'done'; let error = null;
  const call = async (q) => { for (let a = 0; ; a++) { try { requests += 1; return await getFeatures(s, q); } catch (e) { if (a >= 3 || /từ chối/.test(e.message)) throw e; await sleep([5e3, 15e3, 45e3][a]); } } };
  try {
    while (!ctl.stop) {
      if (total !== null && done >= total) break;
      let feats; let advance;
      if (imp0.mode === 'id') {
        const q = `${imp0.cql ? `(${imp0.cql}) AND ` : ''}${imp0.id_field} >= ${cursor} AND ${imp0.id_field} < ${cursor + W}`;
        const r = await call({ cql: q, max: page });
        const truncated = r.total !== null ? r.total > r.features.length : r.features.length >= page;
        if (truncated && W > 1) { W = Math.max(1, Math.floor(W / 2)); await sleep(delay); continue; }
        feats = r.features; advance = () => { cursor += W; if (!feats.length) { empty += 1; W = Math.min(W * 4, 1e9); } else { empty = 0; if (feats.length < page / 3) W = Math.min(W * 2, 1e9); } };
        if (total === null && empty > 40) break;
      } else {
        const r = await call({ cql: imp0.cql, max: page, startIndex: cursor, sortBy: imp0.id_field || undefined });
        feats = r.features; advance = () => { cursor += feats.length; };
        if (!feats.length) break;
      }
      feats = lonLatFirst(feats).filter((f) => { const k = f.id !== undefined ? String(f.id) : null; if (k && seen.has(k)) return false; if (k) seen.add(k); return true; });
      const n = await writeChunk(imp0.layer_id, fid, feats); fid += feats.length; done += n; advance();
      patchImport(s.id, imp0.id, { cursor, window: W, done, requests, last_at: store.now() });
      store.update('layers', imp0.layer_id, { feature_count: done });
      if (imp0.mode === 'id' && empty > 400) break; // vượt xa mã lớn nhất
      await sleep(delay);
    }
    if (ctl.stop) status = 'stopped';
    else if (total !== null && done < total) { status = 'partial'; error = `Tải được ${done}/${total} đối tượng – có thể tiếp tục.`; }
  } catch (e) { status = 'failed'; error = e.name === 'TimeoutError' ? 'Máy chủ nguồn không phản hồi (quá thời gian) – có thể tiếp tục sau.' : e.message; }
  const imp = { ...imp0, cursor, window: W, done, requests, status, error, finished_at: store.now() };
  patchImport(s.id, imp0.id, imp);
  await finishLayer(imp0.layer_id, s, imp).catch(() => {});
  store.audit(user, 'service.wfs.finish', s.title, { status, done, total, requests, layer_id: imp0.layer_id });
}
function stopImport(user, id) { const c = running.get(id); if (!c) throw err('Không có lượt tải đang chạy.'); c.stop = true; store.audit(user, 'service.wfs.stop', (get(id) || {}).title); }
// máy chủ khởi động lại giữa chừng → đánh dấu “bị ngắt”, quản trị bấm Tiếp tục
function markInterrupted() {
  for (const s of store.all(COL)) if ((s.imports || []).some((x) => x.status === 'running') && !running.has(s.id)) {
    store.update(COL, s.id, { imports: s.imports.map((x) => (x.status === 'running' ? { ...x, status: 'interrupted', error: 'Máy chủ khởi động lại khi đang tải – bấm Tiếp tục.' } : x)) });
  }
}

module.exports = { DISPLAY, AUTH, list, get, view, save, remove, check, tile, overlays, startImport, stopImport, markInterrupted, isRunning: (id) => running.has(id), clearCache };
