"""Lõi phát hiện biến động rừng ở độ phân giải tuỳ chọn (10/20/30/60 m) – dùng chung cho phân tích theo yêu cầu
(analyze_change_custom.py) và luồng tự động (build_forest_change.py).

Cùng thuật toán với bản 100 m: tổ hợp median từng tháng (lọc mây SCL) → NDVI, NBR; kỳ phân tích = trung vị các tháng;
nền = giá trị thấp hơn giữa các kỳ đối chứng; ΔNDVI, ΔNBR; số tháng NDVI thấp hơn nền ≥ 0,10.
Khác biệt: phần tính theo điểm ảnh chạy trên Google Earth Engine ở đúng độ phân giải gốc của Sentinel-2 (10–20 m),
máy chủ chỉ tải KẾT QUẢ (ΔNDVI, ΔNBR, số tháng lặp lại) nên không phải lưu chuỗi ảnh tháng 10–20 m (hàng chục GB).
"""
import json, math, calendar
from pathlib import Path
import numpy as np
import rasterio
from rasterio.warp import reproject, Resampling, transform_geom, transform
from rasterio.features import rasterize, shapes
from rasterio.transform import xy
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
RESOLUTIONS = (10, 20, 30, 60)
# diện tích vùng tối thiểu theo độ phân giải: đủ nhiều điểm ảnh để không báo nhiễu đơn lẻ (100 m: 3 ha = 3 ô)
MIN_HA = {10: 0.3, 20: 0.5, 30: 1.0, 60: 1.5, 100: 3}
NODATA = -32768


def auto_thresholds(dn, db, mask, n_months, res=100):
    """Ngưỡng tự thích nghi: mức nghiêm ngặt hơn giữa ngưỡng chuẩn (ΔNDVI −0,15; ΔNBR −0,10) và trung vị − 3×MAD của rừng ổn định trong kỳ."""
    out = {}
    for k, a, base in (('dndvi', dn, -0.15), ('dnbr', db, -0.10)):
        v = a[mask & np.isfinite(a)]
        if v.size < 1000: out[k] = base; continue
        if v.size > 4_000_000: v = v[:: v.size // 4_000_000 + 1]  # mẫu đều: đủ cho trung vị, nhẹ bộ nhớ
        med = float(np.median(v)); mad = 1.4826 * float(np.median(np.abs(v - med)))
        out[k] = round(min(base, med - 3 * mad), 3)
    out['persist'] = 2 if n_months >= 2 else 1
    out['min_ha'] = MIN_HA.get(res, 3); out['mode'] = 'auto'; out['resolution_m'] = res
    return out


def gee_delta(cur_months, base_sets, res, geom, cloud=70, log=print):
    """cur_months: [(năm, tháng)…]; base_sets: [[(năm, tháng)…], …] (mỗi phần tử là một kỳ đối chứng).
    → dict(dn, db, persist, T, crs, n_cur, n_base, months_used) trên lưới UTM 48N độ phân giải `res`; NaN = không có quan sát."""
    import ee
    import sentinel_export as S
    S.init()
    g = ee.Geometry(geom)

    def month_img(ym):
        y, m = ym; start = f'{y}-{m:02d}-01'; end = f'{y + 1}-01-01' if m == 12 else f'{y}-{m + 1:02d}-01'
        col = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(g).filterDate(start, end).filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', cloud))
        if col.size().getInfo() == 0: return None
        med = col.map(S.scl_mask).select(['B4', 'B8', 'B12']).median()
        ok = med.select('B8').gt(0).And(med.select('B4').gt(0))
        return med.normalizedDifference(['B8', 'B4']).rename('nd').addBands(med.normalizedDifference(['B8', 'B12']).rename('nb')).updateMask(ok)

    cur = [(ym, month_img(ym)) for ym in cur_months]; cur = [(ym, i) for ym, i in cur if i is not None]
    if not cur: raise ValueError('Không có cảnh Sentinel-2 nào trong kỳ phân tích (thử nới độ phủ mây).')
    bases = []
    for bs in base_sets:
        imgs = [i for i in (month_img(ym) for ym in bs) if i is not None]
        if imgs: bases.append(ee.ImageCollection(imgs).median())
    if not bases: raise ValueError('Không có cảnh Sentinel-2 của kỳ đối chứng.')
    cur_med = ee.ImageCollection([i for _, i in cur]).median()
    base_min = ee.ImageCollection(bases).min()  # giá trị thấp hơn giữa các kỳ đối chứng (bỏ qua điểm thiếu)
    d = cur_med.subtract(base_min)
    persist = ee.ImageCollection([i.select('nd').subtract(base_min.select('nd')).lte(-0.10).unmask(0) for _, i in cur]).sum()
    out = d.multiply(10000).round().clamp(-20000, 20000).unmask(NODATA).addBands(persist.rename('persist')).toInt16()
    log(f'GEE: {len(cur)} tháng kỳ phân tích, {len(bases)} kỳ đối chứng, {res} m – đang tải kết quả…')
    def progress(s):  # 'mảnh i/n' – in thưa để nhật ký gọn
        i, n = s.split(' ')[-1].split('/')
        if int(i) % 5 == 0 or i == n: log(s)
    arr, T, inside = S.download(out, 3, 'int16', res, geom, progress)
    ok = inside & (arr[0] != NODATA) & (arr[1] != NODATA)
    dn = np.where(ok, arr[0] / 10000.0, np.nan).astype('float32'); db = np.where(ok, arr[1] / 10000.0, np.nan).astype('float32')
    return dict(dn=dn, db=db, persist=arr[2].astype('uint8'), T=T, crs=S.UTM, inside=inside, n_cur=len(cur), n_base=len(bases), months_used=[ym for ym, _ in cur])


def standing_on(T, crs, shape):
    """Mặt nạ rừng còn đến năm cuối Hansen, đưa về lưới phân tích."""
    p = ROOT / 'data/processed/forest-standing-latest-100m.tif'
    with rasterio.open(p if p.exists() else ROOT / 'data/processed/forest-standing-2024-100m.tif') as d:
        st = np.zeros(shape, dtype='uint8')
        reproject(rasterio.band(d, 1), st, dst_transform=T, dst_crs=crs, resampling=Resampling.nearest)
    return st.astype(bool)


def commune_grid(T, crs, shape):
    fc = json.loads((ROOT / 'data/boundaries/kon-tum-new-communes-clipped.geojson').read_text(encoding='utf-8'))
    codes = [f['properties']['code'] for f in fc['features']]; names = {f['properties']['code']: f['properties']['fullName'] for f in fc['features']}
    grid = rasterize([(transform_geom('EPSG:4326', crs, f['geometry']), i + 1) for i, f in enumerate(fc['features'])], out_shape=shape, transform=T, fill=0, dtype='int16')
    return grid, codes, names


def detect(dn, db, persist, valid, T, crs, res, n_months, make_id, props, max_features=20000):
    """Ngưỡng → gộp vùng → đa giác + thuộc tính. make_id(r100, c100, k) → mã; props(dict) bổ sung thuộc tính riêng.
    Trả (features, thresholds, area_ha, cand_mask)."""
    th = auto_thresholds(dn, db, valid, n_months, res)
    with np.errstate(invalid='ignore'):
        cand = valid & (dn <= th['dndvi']) & (db <= th['dnbr']) & (persist >= th['persist'])
    px_ha = res * res / 10000.0
    lab, n = ndimage.label(cand)
    if n == 0: return [], th, 0.0, cand
    sizes = ndimage.sum(cand, lab, range(1, n + 1)) * px_ha
    keep_ids = np.flatnonzero(sizes >= th['min_ha']) + 1
    if len(keep_ids) > max_features:  # quá nhiều vùng (ảnh nhiễu): giữ các vùng lớn nhất, ghi rõ trong kết quả
        keep_ids = keep_ids[np.argsort(sizes[keep_ids - 1])[::-1][:max_features]]; th['truncated_to'] = max_features
    keep = np.isin(lab, keep_ids)
    grid, codes, names = commune_grid(T, crs, dn.shape)
    slices = ndimage.find_objects(lab)
    by_val = {}
    for g, v in shapes(lab.astype('int32'), mask=keep, transform=T): by_val.setdefault(int(v), []).append(g)
    feats = []; seen = {}
    for val in keep_ids:
        sl = slices[val - 1]; m = lab[sl] == val
        rows, cols = np.nonzero(m); r = sl[0].start + rows.mean(); c = sl[1].start + cols.mean()
        cx, cy = xy(T, r, c); lon, lat = transform(crs, 'EPSG:4326', [cx], [cy])
        ci = np.bincount(grid[sl][m]).argmax()
        # mã theo ô lưới 100 m của tâm vùng (ổn định giữa các lần chạy và giữa các độ phân giải)
        r100, c100 = int((T.f - cy) // 100) % 10000, int((cx - T.c) // 100) % 10000
        k = seen.get((r100, c100), 0); seen[(r100, c100)] = k + 1
        parts = by_val.get(int(val), [])
        geom = parts[0] if len(parts) == 1 else dict(type='MultiPolygon', coordinates=[p['coordinates'] for p in parts])
        feats.append(dict(type='Feature', geometry=transform_geom(crs, 'EPSG:4326', geom, precision=6), properties=dict(
            id=make_id(r100, c100, k), area_ha=round(float(m.sum()) * px_ha, 2), mean_dndvi=round(float(np.nanmean(dn[sl][m])), 3), mean_dnbr=round(float(np.nanmean(db[sl][m])), 3),
            commune_code=codes[ci - 1] if ci > 0 else None, commune_name=names[codes[ci - 1]] if ci > 0 else None, lon=round(lon[0], 5), lat=round(lat[0], 5),
            verification_status='unverified', resolution_m=res, **props)))
    return feats, th, round(float(keep.sum()) * px_ha, 1), cand
