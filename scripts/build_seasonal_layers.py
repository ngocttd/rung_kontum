"""Lớp ảnh theo MÙA cho các năm kế tiếp, dựng từ chuỗi ảnh tháng đã tải (data/collected/monitoring-series, 100 m):
Sentinel-2 màu tự nhiên, giả màu hồng ngoại và NDVI của mùa khô (01–04) và mùa mưa (06–10).

Không ghi cứng năm: mọi năm có ĐỦ ảnh các tháng của một mùa đều được dựng; mùa chưa kết thúc thì chưa dựng.
Năm đã có bản chi tiết hơn do build_web_data.py dựng (id trùng, không mang cờ auto_seasonal) được giữ nguyên.
Ra: public/generated/overlays/<id>.png (to_webp.cjs chuyển WebP) + mục trong data/web/overlays.json (cờ auto_seasonal)."""
import os, json, re, importlib.util
from pathlib import Path
import numpy as np
import warnings; warnings.filterwarnings('ignore')
_r = Path(importlib.util.find_spec('rasterio').origin).parent
os.environ['PROJ_LIB'] = str(_r / 'proj_data'); os.environ['PROJ_DATA'] = str(_r / 'proj_data'); os.environ['GDAL_DATA'] = str(_r / 'gdal_data')
import rasterio
from rasterio.warp import reproject, Resampling, transform_bounds, transform_geom
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'data/collected/monitoring-series'; GEN = ROOT / 'public/generated/overlays'; OV = ROOT / 'data/web/overlays.json'
W, S, E, N = 107.33, 13.91, 108.56, 15.43
X0, Y0, X1, Y1 = transform_bounds('EPSG:4326', 'EPSG:3857', W, S, E, N)
H = 1400; Wd = int(round(H * (X1 - X0) / (Y1 - Y0))); TR = from_bounds(X0, Y0, X1, Y1, Wd, H)
aoi = json.loads((ROOT / 'data/boundaries/kon-tum-historical-province.geojson').read_text(encoding='utf-8'))['features'][0]['geometry']
MASK = geometry_mask([transform_geom('EPSG:4326', 'EPSG:3857', aoi)], (H, Wd), TR, invert=True)
SEASONS = {'dry': ('mùa khô', [1, 2, 3, 4]), 'wet': ('mùa mưa', [6, 7, 8, 9, 10])}
NDVI_STOPS = [(-0.1, '#a50026'), (0.2, '#f46d43'), (0.4, '#fee08b'), (0.6, '#a6d96a'), (0.8, '#1a9850'), (0.9, '#006837')]
BANDS = {'B2': 1, 'B3': 2, 'B4': 3, 'B8': 4}  # thứ tự kênh của tệp tháng: B2,B3,B4,B8,B11,B12,valid_observations


def hexrgb(h): h = h.lstrip('#'); return [int(h[i:i + 2], 16) for i in (0, 2, 4)]


def ramp(v):
    xs = [s[0] for s in NDVI_STOPS]; cs = np.array([hexrgb(s[1]) for s in NDVI_STOPS], dtype='float32')
    return np.stack([np.interp(v, xs, cs[:, k]) for k in range(3)], -1).astype('uint8')


def season_median(year, months):
    """Trung vị theo điểm ảnh của các tháng trong mùa (bỏ điểm không có quan sát) → {kênh: mảng float, NaN = thiếu}."""
    stack = {b: [] for b in BANDS}
    for m in months:
        with rasterio.open(SRC / f'sentinel-{year}-{m:02d}-100m.tif') as d:
            for b, i in BANDS.items():
                dst = np.zeros((H, Wd), dtype='float32')
                reproject(rasterio.band(d, i), dst, dst_transform=TR, dst_crs='EPSG:3857', resampling=Resampling.bilinear, src_nodata=0, dst_nodata=0)
                dst[dst <= 0] = np.nan; stack[b].append(dst)
    with np.errstate(all='ignore'):
        return {b: np.nanmedian(np.stack(v), axis=0) for b, v in stack.items()}


def main():
    have = {}
    for p in SRC.glob('sentinel-*-100m.tif'):
        q = re.fullmatch(r'sentinel-(\d{4})-(\d{2})-100m', p.stem)
        if q: have.setdefault(int(q.group(1)), set()).add(int(q.group(2)))
    ovs = json.loads(OV.read_text(encoding='utf-8')) if OV.exists() else []
    fixed = {o['id'] for o in ovs if not o.get('auto_seasonal')}  # lớp do script khác dựng: không ghi đè
    mine = []
    for year in sorted(have):
        for key, (label, months) in SEASONS.items():
            if not set(months) <= have[year]: continue  # mùa chưa đủ ảnh tháng
            span = f'{months[0]:02d}–{months[-1]:02d}/{year}'
            ids = {'true': f's2-{year}-{key}-true', 'false': f's2-{year}-{key}-false', 'ndvi': f'ndvi-{year}-{key}'}
            todo = {k: v for k, v in ids.items() if v not in fixed}
            if not todo: continue
            b = season_median(year, months); ok = MASK & np.isfinite(b['B4'])
            frac = round(float(ok.sum() / MASK.sum()), 3)
            common = dict(coordinates=[[W, N], [E, N], [E, S], [W, S]], year=year, season=key, period=span, auto_seasonal=True, valid_fraction=frac)
            src = f'Copernicus Sentinel-2 SR (GEE) – trung vị các ảnh tổ hợp tháng {span}, xử lý Python'
            for name, (rgbn, div) in {'true': (('B4', 'B3', 'B2'), [1800] * 3), 'false': (('B8', 'B4', 'B3'), [4500, 1800, 1800])}.items():
                if name not in todo: continue
                rgb = np.stack([np.clip(np.nan_to_num(b[x]) / dv, 0, 1) ** 0.75 for x, dv in zip(rgbn, div)], -1)
                Image.fromarray(np.dstack([(rgb * 255).astype('uint8'), (ok * 255).astype('uint8')])).save(GEN / f'{ids[name]}.png')
                mine.append(dict(id=ids[name], url=f'/generated/overlays/{ids[name]}.webp', title=f"Sentinel-2 {'màu tự nhiên' if name == 'true' else 'giả màu hồng ngoại'} {label} ({span})",
                                 source=src, meaning='Ảnh tổ hợp quan sát; không phải bản đồ phân loại rừng', resolution='100 m', **common))
            if 'ndvi' in todo:
                with np.errstate(all='ignore'): v = (b['B8'] - b['B4']) / (b['B8'] + b['B4'])
                okv = ok & np.isfinite(v)
                Image.fromarray(np.dstack([ramp(np.nan_to_num(v)), (okv * 235).astype('uint8')])).save(GEN / f"{ids['ndvi']}.png")
                mine.append(dict(id=ids['ndvi'], url=f"/generated/overlays/{ids['ndvi']}.webp", title=f'NDVI {label} {year}', source='Sentinel-2 (GEE) – NDVI tính bằng Python từ trung vị ảnh tháng, lưới 100 m',
                                 meaning='Chỉ số thực vật; NDVI giảm mùa khô ở rừng rụng lá không phải mất rừng', legend=[dict(value=s[0], color=s[1]) for s in NDVI_STOPS], resolution='100 m', **common))
            print(year, key, span, 'hợp lệ', frac, '→', ', '.join(todo.values()), flush=True)
    # đọc lại danh mục ngay trước khi ghi để không đè thay đổi của tác vụ khác chạy song song
    ovs = json.loads(OV.read_text(encoding='utf-8')) if OV.exists() else []
    new_ids = {o['id'] for o in mine}
    ovs = [o for o in ovs if not o.get('auto_seasonal') and o['id'] not in new_ids] + mine
    OV.write_text(json.dumps(ovs, ensure_ascii=False, indent=1), encoding='utf-8')
    print(json.dumps(dict(ok=True, seasonal=sorted(new_ids)), ensure_ascii=False))


if __name__ == '__main__':
    main()
