"""Monthly six-band/SCL-masked composites plus valid-observation count for monitoring preparation."""
import sys,json,hashlib,datetime,os,re
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'.tools/collection'))
import ee,requests
out=ROOT/'data/collected/monitoring-series';out.mkdir(exist_ok=True)
k=json.loads((ROOT/'.secrets/gee-key.json').read_text());ee.Initialize(ee.ServiceAccountCredentials(k['client_email'],str(ROOT/'.secrets/gee-key.json')),project=k['project_id'])
region=ee.Geometry({'type':'Polygon','coordinates':[[[107.332379264,13.919630917],[108.546889227,13.919630917],[108.546889227,15.417532588],[107.332379264,15.417532588],[107.332379264,13.919630917]]]})
def mask(img):
 s=img.select('SCL');valid=s.neq(0).And(s.neq(1)).And(s.neq(3)).And(s.neq(8)).And(s.neq(9)).And(s.neq(10)).And(s.neq(11))
 return img.select(['B2','B3','B4','B8','B11','B12']).updateMask(valid)
TODAY=datetime.date.today();CUR=(TODAY.year,TODAY.month)
jobs=[(y,m) for y in range(2024,TODAY.year+1) for m in range(1,13) if (y,m)<CUR]  # complete months only: a partial composite would create false change candidates
# tuỳ chọn khi chạy tay (trang Phân tích): tải lại khoảng tháng S2_FROM..S2_TO (YYYY-MM), ngưỡng mây S2_CLOUD (%); để trống = chỉ tải tháng còn thiếu, mây < 70 %
def ym(s):
 q=re.fullmatch(r'(\d{4})-(\d{2})',s or '');return (int(q.group(1)),int(q.group(2))) if q else None
F0=ym(os.environ.get('S2_FROM'));F1=ym(os.environ.get('S2_TO')) or F0
FORCE=set(j for j in jobs if F0 and F0<=j<=F1)
CLOUD=float(os.environ.get('S2_CLOUD') or 70)
if FORCE or CLOUD!=70:print(f'tuy chon: tai lai {len(FORCE)} thang, may toi da {CLOUD:g}%',flush=True)
def stale(p,y,m):
 # the month just finished is re-fetched until 5 days after its end (late scenes arrive with a delay)
 if not p.exists():return True
 end=datetime.date(y+1,1,1) if m==12 else datetime.date(y,m+1,1)
 return datetime.date.fromtimestamp(p.stat().st_mtime)<end+datetime.timedelta(days=5)
def download(job):
 y,m=job;start=f'{y}-{m:02}-01';end=f'{y+1}-01-01' if m==12 else f'{y}-{m+1:02}-01';p=out/f'sentinel-{y}-{m:02}-100m.tif'
 item=dict(file=p.name,start=start,end_exclusive=end,scale_m=100,source='COPERNICUS/S2_SR_HARMONIZED',purpose='exploratory monthly monitoring; not parcel-level alerts',bands=['B2','B3','B4','B8','B11','B12','valid_observations'])
 try:
  col=ee.ImageCollection(item['source']).filterBounds(region).filterDate(start,end).filter(ee.Filter.lte('CLOUDY_PIXEL_PERCENTAGE',CLOUD) if CLOUD!=70 else ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE',70))
  if job in FORCE or stale(p,y,m):
   ids=col.aggregate_array('system:index').getInfo()
   if not ids:raise LookupError('no scene yet')  # giữ nguyên tệp cũ nếu ngưỡng mây quá chặt, không còn cảnh nào
   (out/(p.stem+'-scenes.json')).write_text(json.dumps(ids));item['cloud_max']=CLOUD;item['scenes']=len(ids)
   clean=col.map(mask);img=clean.median().addBands(clean.select('B4').count().rename('valid_observations')).toUint16()
   url=img.getDownloadURL(dict(region=region,scale=100,crs='EPSG:32648',format='GEO_TIFF',filePerBand=False));r=requests.get(url,timeout=240);r.raise_for_status();p.write_bytes(r.content)
  item.update(bytes=p.stat().st_size,sha256=hashlib.sha256(p.read_bytes()).hexdigest())
 except Exception as e:item['error_type']=type(e).__name__
 print(p.name,item.get('bytes',item.get('error_type')),flush=True);return item
items=[]
with ThreadPoolExecutor(3) as pool:
 for item in pool.map(download,jobs):
  items.append(item);(out/'manifest.json').write_text(json.dumps(items,indent=2))
