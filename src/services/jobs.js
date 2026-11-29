// Python worker jobs (whitelisted). Each run is recorded with parameters, status, log tail and duration,
// so analyses can be re-run and audited from the admin (A05). A scheduler runs them automatically so
// monitoring and warnings stay current without manual runs; schedules are edited in /quan-tri/phan-tich.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { paths, python, enableDataJobs, ROOT } = require('../config');
const store = require('../data/store');

// optional: a failed download (no network, GEE quota) is logged and the job goes on with the data already on disk
const JOBS = {
  'update-forecast': {
    title: 'Cập nhật khí tượng Open-Meteo và chỉ số nguy cơ cháy (P Nesterov, FWI)',
    steps: [{ script: 'collect_openmeteo.py', optional: true }, { script: 'tag_hotspots.py' }, { script: 'build_fire_danger.py' }, { script: 'build_env_layers.py' }, { script: 'to_webp.cjs' }],
    db: ['hotspots', 'danger'], every: 3, note: 'Dự báo thời tiết theo giờ thay đổi nhiều lần mỗi ngày; dựng lại bản đồ nhiệt độ, mưa, gió hôm nay',
  },
  'update-era5': {
    title: 'Cập nhật tái phân tích ERA5-Land (GEE) và tính lại chuỗi nguy cơ cháy',
    steps: [{ script: 'collect_hourly_weather.py', optional: true, timeout: 90 }, { script: 'collect_lst.py', optional: true, timeout: 30 }, { script: 'collect_change_fire_history.py', optional: true, timeout: 30 }, { script: 'prepare_forecast_inputs.py' }, { script: 'build_fire_danger.py' }, { script: 'build_env_layers.py' }, { script: 'to_webp.cjs' }],
    db: ['danger'], every: 24, note: 'ERA5-Land có độ trễ khoảng 5 ngày, cập nhật 1 lần/ngày là đủ; kèm nhiệt độ bề mặt MODIS (LST 8 ngày), chuỗi điểm nóng/vùng cháy lịch sử (trang Thống kê) và bản đồ thời tiết ngày gần nhất',
  },
  'forest-change': {
    title: 'Ảnh Sentinel-2 tháng mới → phân tích biến động rừng → công bố lớp bản đồ; dự báo nguy cơ mất rừng',
    steps: [{ script: 'collect_monitoring_series.py', optional: true, timeout: 120 }, { script: 'build_forest_change.py', timeout: 120 }, { script: 'collect_dynamic_world.py', optional: true, timeout: 60 }, { script: 'landcover_series.py', args: ['build'], optional: true }, { script: 'build_latest_overlay.py' }, { script: 'build_seasonal_layers.py', optional: true }, { script: 'sentinel_export.py', args: ['display', '10'], optional: true, timeout: 120 }, { script: 'build_env_layers.py' }, { script: 'to_webp.cjs' }],
    // ảnh quang học hay bị mây: không đặt chu kỳ ngày/tuần; chạy theo lịch tháng/quý khi ảnh tổng hợp kỳ trước đã đủ
    db: ['change'], every: 720, periods: [720, 2160], calendar: { day: 5, hour: 2 },
    note: 'Mặc định CHỈ tải bổ sung ảnh tổ hợp của các tháng trọn vẹn còn thiếu (thường là tháng vừa kết thúc; tháng đang diễn ra không tải vì chưa đủ ảnh), rồi phân tích biến động NDVI/NBR ở 20 m cho mọi kỳ có ≥ 2 tháng ảnh so với cùng kỳ 1–2 năm trước, xuất vùng nghi vấn + lớp “Biến động NDVI” và dựng lại lớp ảnh Sentinel-2 tháng mới nhất trên Bản đồ. Ảnh hay bị mây nên chạy theo tháng/quý (ngày 5, 02:00). Khi chạy tay có thể chọn lại khoảng tháng, độ phủ mây, độ phân giải phân tích và độ phân giải lớp hiển thị ở “Tuỳ chọn tải ảnh khi chạy tay”. Muốn phân tích riêng một khoảng tháng trên ảnh đã có: dùng mục “2. Chạy phân tích theo yêu cầu”.',
    // tuỳ chọn khi chạy tay → biến môi trường cho các bước (để trống = mặc định như lịch tự động)
    params: [
      { key: 'from', env: 'S2_FROM', label: 'Tải lại từ tháng', type: 'month', hint: 'để trống: chỉ tải tháng còn thiếu' },
      { key: 'to', env: 'S2_TO', label: 'đến tháng', type: 'month', hint: 'để trống: bằng “từ tháng”' },
      { key: 'cloud', env: 'S2_CLOUD', label: 'Độ phủ mây tối đa của cảnh (%)', type: 'number', min: 5, max: 100, def: 70, hint: 'mặc định 70; thấp hơn thì ảnh sạch hơn nhưng dễ thiếu cảnh' },
      { key: 'cres', env: 'CHANGE_RES', label: 'Độ phân giải phân tích biến động', type: 'select', options: [['20', '20 m (mặc định)'], ['30', '30 m'], ['60', '60 m'], ['100', '100 m (chuỗi ảnh tháng đã tải)']], def: '20' },
      { key: 'res', env: 'S2_DISPLAY_RES', label: 'Độ phân giải lớp hiển thị', type: 'select', options: [['10', '10 m (nét nhất, 30–60 phút)'], ['20', '20 m (nhanh hơn ~4 lần)']], def: '10' },
    ],
    paramNote: 'Vùng biến động nghi vấn được phát hiện ở 20 m (mặc định; chọn được 30, 60 m): chỉ số và chênh lệch tính trên Google Earth Engine từ ảnh Sentinel-2 gốc, kỳ nào GEE lỗi thì tự dùng chuỗi ảnh tháng 100 m đã tải. Chuỗi ảnh tháng 100 m vẫn được tải để dựng NDVI/NDMI, ảnh theo mùa và làm phương án dự phòng. “Độ phân giải lớp hiển thị” áp dụng cho lớp ảnh Sentinel-2 trên Bản đồ. Khoảng tháng chỉ nhận tháng đã kết thúc, từ 01/2024. Cần ảnh 10–60 m theo ngày/xã/vùng khoanh: dùng Ảnh vệ tinh › “Tìm và tải ảnh Sentinel-2”.',
    outputs: [
      ['Ảnh tổ hợp tháng để phân tích (GeoTIFF 6 kênh + số lần quan sát, 100 m)', 'data/collected/monitoring-series/sentinel-<năm>-<tháng>-100m.tif', 'Quản trị › Ảnh vệ tinh; trang So sánh ảnh'],
      ['Vùng nghi vấn biến động, thống kê theo xã', 'data/processed, data/web và bảng PostGIS (nhóm change)', 'Quản trị › Phân tích › “Kết quả chờ công bố”; sau khi công bố: Cảnh báo cháy & biến động, Bản đồ'],
      ['Lớp ảnh Sentinel-2 tháng mới nhất (ô ảnh 10/20 m)', 'public/tiles/s2-latest (ảnh xem nhanh: public/generated/overlays)', 'Bản đồ › lớp “Ảnh Sentinel-2 tháng …”'],
      ['NDVI, NDMI tháng mới nhất; ảnh và NDVI theo mùa (khô 01–04, mưa 06–10) của từng năm đã đủ ảnh; lớp phủ Dynamic World năm mới', 'public/generated/overlays; data/collected/dynamic-world', 'Bản đồ; So sánh ảnh; Tài nguyên rừng › Lớp phủ'],
    ],
  },
  'web-data': {
    title: 'Dựng lại lớp ảnh bản đồ, ranh giới và danh mục tài liệu',
    steps: [{ script: 'build_web_data.py' }, { script: 'build_latest_overlay.py' }, { script: 'build_seasonal_layers.py', optional: true }, { script: 'build_env_layers.py' }, { script: 'to_webp.cjs' }, { script: 'build_tiles.py', timeout: 60 }],
    db: ['boundaries', 'statistics'], every: 0, note: 'Chạy khi dữ liệu nền thay đổi',
  },
};
// giờ; 720 = mỗi tháng, 2160 = mỗi quý (tác vụ có `calendar` chạy theo lịch tháng/quý thay vì cộng giờ)
const PERIODS = [1, 3, 6, 12, 24, 72, 168, 720, 2160];
const periodsOf = (k) => JOBS[k].periods || PERIODS.filter((h) => h <= 720);
const RETRY_MIN = 30; const MAX_RETRIES = 3;
const SCHED_FILE = path.join(ROOT, 'storage', 'scheduler.json');

let current = null;
let child = null;

function runStep(step, log, extraEnv) {
  return new Promise((resolve) => {
    const isNode = step.script.endsWith('.cjs');
    child = spawn(isNode ? process.execPath : python, [step.script, ...(step.args || [])], {
      cwd: paths.scripts, env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...(extraEnv || {}) }, windowsHide: true,
    });
    const onData = (b) => { log.push(...b.toString('utf8').split(/\r?\n/).filter(Boolean)); if (log.length > 400) log.splice(0, log.length - 400); };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const timer = setTimeout(() => { log.push(`! quá thời gian ${step.timeout || 60} phút – dừng`); child.kill(); }, (step.timeout || 60) * 60e3);
    child.on('close', (code) => { clearTimeout(timer); child = null; resolve(code); });
    child.on('error', (e) => { clearTimeout(timer); log.push(e.message); resolve(-1); });
  });
}

// Kiểm tra tuỳ chọn chạy tay theo khai báo `params` của tác vụ; trả { env, used } (used: để ghi nhật ký)
function readParams(def, raw) {
  const env = {}; const used = {};
  if (!def.params || !raw) return { env, used };
  const now = new Date(Date.now() + 7 * 3600e3); const curMonth = now.toISOString().slice(0, 7);
  for (const p of def.params) {
    const v = String(raw[p.key] === undefined || raw[p.key] === null ? '' : raw[p.key]).trim();
    if (!v) continue;
    if (p.type === 'month') {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw new Error(`${p.label}: tháng không hợp lệ.`);
      if (v >= curMonth) throw new Error(`${p.label}: chỉ chọn được tháng đã kết thúc (trước ${curMonth.slice(5)}/${curMonth.slice(0, 4)}).`);
      if (v < '2024-01') throw new Error(`${p.label}: chuỗi ảnh phân tích bắt đầu từ 01/2024.`);
    } else if (p.type === 'number') {
      const n = Number(v); if (!Number.isFinite(n) || n < p.min || n > p.max) throw new Error(`${p.label}: nhập số từ ${p.min} đến ${p.max}.`);
    } else if (p.type === 'select' && !p.options.some((o) => o[0] === v)) throw new Error(`${p.label}: giá trị không hợp lệ.`);
    env[p.env] = v; used[p.key] = v;
  }
  if (used.to && !used.from) throw new Error('Nhập “từ tháng” khi đã chọn “đến tháng”.');
  if (used.from && used.to && used.to < used.from) throw new Error('“Đến tháng” phải sau hoặc bằng “từ tháng”.');
  return { env, used };
}

async function run(key, user, { trigger = 'manual', params = null } = {}) {
  const def = JOBS[key];
  if (!def) throw new Error('Job không hợp lệ');
  if (current) throw new Error('Đang có job khác chạy');
  const { env: stepEnv, used } = readParams(def, params);
  const job = store.insert('jobs', { key, title: def.title, status: 'running', started_at: store.now(), by: user ? user.username : 'scheduler', trigger, params: Object.keys(used).length ? used : null, log: [] });
  current = job.id;
  (async () => {
    const log = [];
    if (Object.keys(used).length) log.push(`Tuỳ chọn chạy tay: ${def.params.filter((p) => used[p.key]).map((p) => `${p.label} = ${used[p.key]}`).join('; ')}`);
    let ok = true; const warnings = [];
    const t0 = Date.now();
    for (const step of def.steps) {
      log.push(`$ ${step.script}`);
      const code = await runStep(step, log, stepEnv);
      store.update('jobs', job.id, { log: log.slice(-200) });
      if (code !== 0) {
        log.push(`! exit ${code}`);
        if (step.optional) { warnings.push(step.script); log.push('  (bước thu thập lỗi – tiếp tục với dữ liệu đã có)'); continue; }
        ok = false; break;
      }
    }
    if (ok && def.db && require('../db/pool').enabled) {
      log.push(`$ đồng bộ PostGIS: ${def.db.join(', ')}`);
      try { log.push(JSON.stringify(await require('../db/sync').run(def.db))); } catch (e) { ok = false; log.push(`! DB: ${e.message}`); }
    }
    if (ok && key === 'forest-change') {
      try { const runs = require('./changeRuns'); runs.auto.onGenerated(); log.push(runs.auto.state().mode === 'auto' ? '→ Đã công bố kết quả biến động (chế độ tự động)' : '→ Kết quả biến động mới đang CHỜ DUYỆT công bố (Quản trị → Phân tích → Kết quả phân tích tự động)'); } catch (e) { log.push(`! công bố: ${e.message}`); }
    }
    store.update('jobs', job.id, { status: ok ? 'succeeded' : 'failed', finished_at: store.now(), duration_s: Math.round((Date.now() - t0) / 1000), warnings, log: log.slice(-200) });
    current = null;
  })();
  return job;
}

// lần chạy bị ngắt do máy chủ khởi động lại (kể cả bản ghi cũ chưa có cờ: nhận theo dòng cuối của nhật ký) – không phải lỗi của tác vụ
const wasInterrupted = (j) => Boolean(j.interrupted) || (j.status === 'failed' && /^! bị gián đoạn/.test(String((j.log || []).slice(-1)[0] || '')));
function list() { return store.all('jobs').slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).map((j) => (wasInterrupted(j) && !j.interrupted ? { ...j, interrupted: true } : j)); }

// ---------- scheduler ----------
function readSchedule() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(SCHED_FILE, 'utf8')); } catch { /* defaults */ }
  return Object.fromEntries(Object.entries(JOBS).map(([k, d]) => {
    const s = saved[k] || {};
    const every = Number(s.every) === 0 ? 0 : periodsOf(k).includes(Number(s.every)) ? Number(s.every) : d.every; // giá trị cũ không còn hợp lệ (vd. tuần) → mặc định
    return [k, { enabled: s.enabled !== undefined ? Boolean(s.enabled) && every > 0 : d.every > 0, every: every || 0, updated_by: s.updated_by, updated_at: s.updated_at }];
  }));
}

function saveSchedule(next, user) {
  const cur = readSchedule();
  for (const k of Object.keys(JOBS)) {
    if (!next[k]) continue;
    const every = Number(next[k].every) === 0 ? 0 : periodsOf(k).includes(Number(next[k].every)) ? Number(next[k].every) : cur[k].every;
    cur[k] = { enabled: Boolean(next[k].enabled) && every > 0, every, updated_by: user.username, updated_at: new Date().toISOString() };
  }
  fs.mkdirSync(path.dirname(SCHED_FILE), { recursive: true });
  fs.writeFileSync(SCHED_FILE, JSON.stringify(cur, null, 1));
  return cur;
}

// lịch tháng/quý theo giờ Việt Nam: ngày `day`, `hour` giờ của tháng kế tiếp (quý: tháng 1, 4, 7, 10) sau mốc `after`
function calendarNext(after, every, { day, hour }) {
  const step = every >= 2160 ? 3 : 1;
  const vn = new Date(after + 7 * 3600e3);
  let y = vn.getUTCFullYear(); let m = vn.getUTCMonth();
  if (step === 3) m -= m % 3;
  for (let i = 0; i < 30; i++) {
    const t = Date.UTC(y, m, day, hour) - 7 * 3600e3;
    if (t > after) return t;
    m += step; if (m > 11) { m -= 12; y += 1; }
  }
  return after + every * 3600e3;
}

// next due time: a full period after the last start (or the next calendar slot); after a failure retry in 30 min (at most 3 times in a row)
function plan() {
  const sched = readSchedule(); const all = list();
  return Object.fromEntries(Object.keys(JOBS).map((k) => {
    const runs = all.filter((j) => j.key === k);
    const last = runs[0]; const lastOk = runs.find((j) => j.status === 'succeeded');
    let fails = 0; for (const j of runs) { if (j.status !== 'failed') break; if (!j.interrupted) fails += 1; }
    const s = sched[k]; let next = null;
    if (s.enabled) {
      const cal = JOBS[k].calendar;
      if (!last) next = cal ? calendarNext(Date.now(), s.every, cal) : bootAt + 2 * 60e3;
      else if (last.status === 'running') next = null;
      else if (last.status === 'failed' && last.interrupted && runs.slice(0, 6).some((j) => !j.interrupted)) next = Math.max(bootAt + 2 * 60e3, new Date(last.finished_at || last.started_at).getTime() + 2 * 60e3); // bị ngắt: chạy lại sau khi máy chủ ổn định 2 phút
      else if (last.status === 'failed' && fails <= MAX_RETRIES) next = new Date(last.finished_at || last.started_at).getTime() + RETRY_MIN * 60e3;
      // tính từ lần chạy gần nhất (kể cả lần lỗi đã hết lượt thử lại) để không rơi vào mốc đã qua và chạy lặp liên tục
      else next = cal ? calendarNext(new Date(last.started_at).getTime(), s.every, cal) : new Date(last.started_at).getTime() + s.every * 3600e3;
    }
    return [k, { ...s, last, lastOk, fails, next: next ? new Date(next).toISOString() : null }];
  }));
}

let ticking = null; const bootAt = Date.now();
function tick() {
  if (current) return;
  const p = plan(); const now = Date.now();
  // forecast first: warnings depend on it
  const due = Object.keys(JOBS).filter((k) => p[k].enabled && p[k].next && new Date(p[k].next).getTime() <= now);
  if (due.length) run(due[0], null, { trigger: 'schedule' }).catch(() => {});
}

// On by default; ENABLE_DATA_JOBS=false turns all automatic runs off (e.g. a read-only mirror).
function startScheduler() {
  // a run cut off by a restart is closed as failed so it can be retried
  for (const j of store.all('jobs').filter((x) => x.status === 'running')) store.update('jobs', j.id, { status: 'failed', interrupted: true, finished_at: store.now(), log: [...(j.log || []), '! bị gián đoạn do khởi động lại máy chủ'] });
  if (!enableDataJobs) return;
  ticking = setInterval(tick, 60e3); ticking.unref();
}

module.exports = {
  JOBS, PERIODS, periodsOf, calendarNext, run, list, plan, readSchedule, saveSchedule, startScheduler,
  schedulerOn: () => Boolean(ticking), isRunning: () => Boolean(current), scriptsDir: path.resolve(paths.scripts),
};
