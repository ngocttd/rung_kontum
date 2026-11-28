/* P02 – Bản đồ WebGIS */
(function () {
  const P = window.PAGE;
  const params = new URLSearchParams(location.search);
  const status = document.getElementById('map-status');
  const legend = document.getElementById('legend');
  const ovById = Object.fromEntries(P.overlays.map((o) => [o.id, o]));
  let dangerData = null; let dangerDay = 'current'; let forestBy = {}; let v = null;

  // ---------- bottom charts ----------
  KT.getJSON('/api/public/forest/summary').then((s) => {
    KT.donut('ch-plan', ['Quy hoạch đặc dụng', 'Quy hoạch phòng hộ', 'Quy hoạch sản xuất'], [s.special_use_ha, s.protection_ha, s.production_ha], ['#006b38', '#75bb25', '#f8ce42'], ['Tổng', `${KT.num(s.planning_ha)} ha`]);
  });
  let hsChart = null; let hsFeatures = [];
  function drawHotspot7(code) {
    const today = new Date(Date.now() + 7 * 3600e3);
    const days = [...Array(7).keys()].map((i) => new Date(today.getTime() - (6 - i) * 864e5).toISOString().slice(0, 10));
    const count = (d) => hsFeatures.filter((f) => (!code || f.properties.communeCode === code) && new Date(new Date(f.properties.utc).getTime() + 7 * 3600e3).toISOString().slice(0, 10) === d).length;
    if (hsChart) hsChart.destroy();
    hsChart = KT.chart('ch-hot', { type: 'bar', data: { labels: days.map((d) => `${d.slice(8)}/${d.slice(5, 7)}`), datasets: [{ label: 'Số điểm nóng', data: days.map(count), backgroundColor: '#ef3b24', borderRadius: 2, maxBarThickness: 26 }] },
      options: { plugins: { legend: { display: false } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, suggestedMax: 4, ticks: { precision: 0 } } } } });
  }
  KT.fetchCached('/api/public/fire/hotspots').then((fc) => { hsFeatures = fc.features; drawHotspot7(''); showFirstHotspot(); });
  KT.fetchCached(`/api/public/boundaries/communes${KT.D && KT.D.statYearParam ? `?nam=${KT.D.statYearParam}` : ''}`).then((fc) => {
    const sel = document.getElementById('hs-commune');
    fc.features.map((f) => f.properties).sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi')).forEach((p) => { sel.insertAdjacentHTML('beforeend', `<option value="${p.code}">${KT.esc(p.fullName)}</option>`); });
    forestBy = Object.fromEntries(fc.features.map((f) => [f.properties.code, f.properties.forest_ha || 0]));
    renderDanger();
  });
  document.getElementById('hs-commune').addEventListener('change', (e) => drawHotspot7(e.target.value));

  // ---------- fire danger card (forest area by class) ----------
  const dChart = KT.donut('ch-danger', [1, 2, 3, 4, 5].map((k) => KT.LEVEL[k]), [0, 0, 0, 0, 0], [1, 2, 3, 4, 5].map((k) => KT.RISK[k]), ['Tổng diện tích', '…']);
  function dayClasses() {
    if (!dangerData) return {};
    return Object.fromEntries(dangerData.communes.map((c) => { const d = dangerDay === 'current' ? c.current : c.forecast[Number(dangerDay)]; return [c.code, d ? d.cls : null]; }));
  }
  function renderDanger() {
    if (!dangerData) return;
    const cls = dayClasses();
    const area = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    Object.entries(cls).forEach(([code, c]) => { if (c) area[c] += forestBy[code] || 0; });
    const tot = Object.values(area).reduce((a, b) => a + b, 0);
    dChart.data.datasets[0].data = [1, 2, 3, 4, 5].map((k) => area[k]);
    dChart.$center = ['Tổng diện tích', `${KT.num(tot)} ha`];
    dChart.update();
    document.getElementById('danger-list').innerHTML = [5, 4, 3, 2, 1].map((k) => `<li><span class="dot" style="background:${KT.RISK[k]}"></span><strong>${KT.LEVEL[k]}</strong><span class="v">Diện tích: ${KT.num(area[k])} ha</span><span class="v" style="min-width:42px">${tot ? KT.num((area[k] / tot) * 100, 1) : '0,0'}%</span></li>`).join('');
    if (v && v.choropleth === 'danger' && v.map.getLayer('communes-fill')) {
      const expr = ['match', ['get', 'code']];
      Object.entries(cls).forEach(([code, c]) => { expr.push(code, c ? KT.RISK[c] : '#cccccc'); });
      expr.push('#cccccc');
      v.map.setPaintProperty('communes-fill', 'fill-color', expr);
    }
  }
  KT.getJSON('/api/public/fire/danger').then((d) => { dangerData = d; renderDanger(); });
  document.getElementById('danger-day').addEventListener('change', (e) => { dangerDay = e.target.value; renderDanger(); });

  // ---------- layer panel tabs, gear/info buttons ----------
  const tree = document.getElementById('layer-tree');
  document.querySelector('[data-lt-tabs]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lt]'); if (!b) return;
    document.querySelectorAll('[data-lt]').forEach((x) => x.classList.toggle('on', x === b));
    tree.querySelectorAll('[data-lt-group]').forEach((g) => { g.hidden = !g.dataset.ltGroup.split(' ').includes(b.dataset.lt); });
  });
  tree.querySelectorAll('[data-lt-group]').forEach((g) => { g.hidden = !g.dataset.ltGroup.split(' ').includes('theme'); });
  tree.addEventListener('click', (e) => {
    const g = e.target.closest('[data-gear]');
    if (g) { const it = g.closest('.lt-item'); if (it.querySelector('input[type=range]')) it.classList.toggle('show-op'); else status.textContent = 'Lớp vector: độ mờ cố định'; }
    const m = e.target.closest('[data-more]');
    if (m) status.textContent = m.title;
  });

  const choro0 = tree.querySelector('[data-choro]:checked');
  v = KT.createMap('map', { basemap: 'satellite', exportable: true, choropleth: choro0 ? choro0.dataset.choro : null, padding: 46 });
  if (!v) return;
  const { map } = v;

  // ---------- layers ----------
  P.overlays.forEach((o) => v.define(`ov-${o.id}`, KT.layers.overlay(o)));
  v.define('communes', KT.layers.communes(v)).define('province', KT.layers.province()).define('candidates', KT.layers.candidates())
    .define('reports', { ...KT.layers.reports(), visible: false }).define('samples', KT.layers.samples()).define('weather', KT.layers.weather()).define('hotspots', KT.layers.hotspots())
    .define('wind-du-bao', KT.layers.wind('du-bao')).define('wind-era5', KT.layers.wind('era5'));
  P.custom.forEach((l) => v.define(`custom-${l.id}`, KT.layers.custom(l)));
  // bật/tắt theo cấu hình danh mục lớp (ô được đánh dấu sẵn)
  tree.querySelectorAll('input[type=checkbox]').forEach((c) => {
    if (c.dataset.overlay) v.setVisible(`ov-${c.dataset.overlay}`, c.checked);
    if (c.dataset.vector) v.setVisible(c.dataset.vector, c.checked);
    if (c.dataset.custom) v.setVisible(`custom-${c.dataset.custom}`, c.checked);
  });
  // Lớp vùng biến động: chọn kỳ phân tích để hiển thị (các kỳ lấy từ dữ liệu đã công bố)
  const candBox = tree.querySelector('input[data-vector="candidates"]');
  if (candBox) KT.fetchCached('/api/public/forest/candidates').then((fc) => {
    const wins = KT.candWindows((fc.features || []).map((f) => f.properties)); const item = candBox.closest('.lt-item'); if (!item) return;
    const sel = document.createElement('select'); sel.className = 'input'; sel.id = 'cand-window'; sel.title = 'Kỳ phân tích của vùng biến động'; sel.style.cssText = 'margin:2px 0 8px 30px;width:calc(100% - 30px);font-size:12.5px;padding:4px 6px';
    sel.innerHTML = wins.length ? `<option value="">Mọi kỳ đã công bố (${(fc.features || []).length} vùng)</option>` + wins.map(([w, n]) => `<option value="${KT.esc(w)}">${KT.esc(KT.candWindowName(w))} (${n} vùng)</option>`).join('') : '<option value="">Chưa có kỳ phân tích nào được công bố</option>';
    item.insertAdjacentElement('afterend', sel);
    sel.addEventListener('change', () => { KT.setCandidateWindow(map, sel.value); if (!candBox.checked) { candBox.checked = true; candBox.dispatchEvent(new Event('change', { bubbles: true })); }
      status.textContent = sel.value ? `Vùng biến động nghi vấn: kỳ ${KT.candWindowName(sel.value)}.` : 'Vùng biến động nghi vấn: mọi kỳ đã công bố.'; });
  }).catch(() => {});
  const repBox = tree.querySelector('input[data-vector="reports"]');
  if (repBox) {
    const repLabel = tree.querySelector(`label[for="${repBox.id}"]`) || repBox.closest('.lt-item');
    KT.fetchCached('/api/public/reports').then((r) => { const n = (r.items || []).filter((x) => x.lat !== null).length;
      const sp = document.createElement('span'); sp.className = 'src'; sp.style.marginLeft = '4px'; sp.textContent = n ? `· ${n} hồ sơ` : '· chưa có hồ sơ công khai'; if (repLabel) repLabel.appendChild(sp);
      repBox.addEventListener('change', () => { if (repBox.checked && !n) status.textContent = 'Chưa có phản ánh nào được cán bộ cho phép công khai nên lớp chưa có điểm để hiển thị.'; });
    }).catch(() => {});
  }
  v.onChoropleth = () => { renderDanger(); updateLegend(); };
  v.onBuilt = () => { if (v.choropleth === 'danger') renderDanger(); };

  function updateLegend() {
    const parts = [];
    if (v.choropleth) parts.push(`<div>${KT.legendHtml(v.choropleth)}</div>`);
    P.overlays.forEach((o) => { if (v.defs[`ov-${o.id}`] && v.defs[`ov-${o.id}`].visible) parts.push(`<div style="margin-top:8px">${KT.overlayLegendHtml(o)}<div class="src">${KT.esc(o.source)}</div></div>`); });
    if (v.defs.hotspots && v.defs.hotspots.visible) parts.push(`<div style="margin-top:8px">${KT.hotspotLegendHtml()}</div>`);
    if (v.defs.candidates.visible) parts.push('<div style="margin-top:8px"><h4>Biến động nghi vấn</h4><div class="row"><span class="sw" style="background:#ff3d7f"></span>Chưa xác minh</div><div class="row"><span class="sw" style="background:#b81725"></span>Xác nhận mất rừng</div><div class="row"><span class="sw" style="background:#7b8791"></span>Không phải mất rừng</div></div>');
    legend.innerHTML = parts.join('');
    legend.hidden = !parts.length;
  }

  tree.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.overlay) v.setVisible(`ov-${t.dataset.overlay}`, t.checked);
    if (t.dataset.vector) v.setVisible(t.dataset.vector, t.checked);
    if (t.dataset.custom) v.setVisible(`custom-${t.dataset.custom}`, t.checked);
    if (t.dataset.choro) {
      tree.querySelectorAll('[data-choro]').forEach((c) => { if (c !== t) c.checked = false; });
      v.setChoropleth(t.checked ? t.dataset.choro : null);
    }
    updateLegend();
  });
  tree.addEventListener('input', (e) => { if (e.target.dataset.opacity) v.setOpacity(`ov-${e.target.dataset.opacity}`, Number(e.target.value)); });
  document.getElementById('layer-filter').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    tree.querySelectorAll('.lt-item').forEach((it) => { it.hidden = q && !it.textContent.toLowerCase().includes(q); });
    tree.querySelectorAll('details').forEach((d) => { if (q) { d.open = true; d.hidden = false; } });
  });
  document.querySelectorAll('[data-show-overlay]').forEach((b) => b.addEventListener('click', () => {
    const cb = document.getElementById(`ly-${b.dataset.showOverlay}`);
    if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('[data-lt="base"]').click(); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }));

  // ---------- selection & info panel ----------
  const tabs = document.querySelector('[data-tabs="info"]');
  const showTab = (name) => tabs.querySelector(`[data-tab="${name}"]`).click();
  function hotspotPanel(p) {
    const ctx = typeof p.context === 'string' ? JSON.parse(p.context) : p.context;
    const ll = `${Number(p.lat).toFixed(4)}, ${Number(p.lon).toFixed(4)}`;
    document.getElementById('info-hotspot').innerHTML = `<div style="display:grid;grid-template-columns:112px minmax(0,1fr);gap:10px">
      <div style="position:relative"><img src="/assets/items/wildfire-small.webp" alt="Ảnh minh họa" style="width:112px;height:96px;object-fit:cover;border-radius:8px;display:block"><span class="credit" style="top:auto;bottom:6px;right:6px">Ảnh minh họa</span></div>
      <table class="kv kv-tight" style="font-size:12.6px"><tr><td>Mã điểm nóng</td><td style="word-break:break-all">${KT.esc(String(p.id).slice(0, 26))}</td></tr><tr><td>Thời gian</td><td>${KT.dt(p.utc)}</td></tr>
      <tr><td>Nguồn</td><td>${KT.esc(p.sensorLabel)}${String(p.sensor) === 'MANUAL' ? '' : ' (NASA FIRMS)'}</td></tr>${String(p.sensor) === 'MANUAL' ? '' : `<tr><td>Nhiệt độ sáng</td><td>${KT.num(p.brightness, 1)} K</td></tr>`}
      <tr><td>Độ tin cậy</td><td>${KT.esc(p.confidence)}</td></tr><tr><td>Vị trí</td><td>${ll}</td></tr><tr><td>Địa bàn</td><td>${KT.esc(p.commune || 'Ngoài ranh xã')}</td></tr></table></div>
      <p class="src" style="margin:8px 0">${ctx ? `Lớp phủ: <b>${KT.esc(ctx.landcover || '—')}</b>${ctx.in_forest ? ' · trong vùng rừng' : ''} · ` : ''}${String(p.sensor) === 'MANUAL' ? 'Nhập thủ công' : `FRP ${p.frp ?? '—'} MW`} · <b>${KT.esc(p.statusLabel)}</b>${['confirmed', 'handling', 'closed', 'rejected'].includes(p.status) ? '' : ' (chưa xác minh hiện trường)'}</p>
      <div class="hs-actions">
        <button class="btn btn-outline btn-sm" data-hs-act="sat">${KT.ic('image-fill')} Xem ảnh vệ tinh</button>
        <button class="btn btn-outline btn-sm" data-hs-act="zoom">${KT.ic('shield-fill-check')} Xem khu vực xung quanh</button>
        <a class="btn btn-outline btn-sm" href="/phan-anh?lat=${p.lat}&lon=${p.lon}#gui">${KT.ic('megaphone-fill')} Tạo phản ánh</a></div>`;
    const box = document.getElementById('info-hotspot');
    box.querySelector('[data-hs-act="sat"]').onclick = () => { const cb = document.getElementById('ly-s2-latest') || document.getElementById('ly-s2-2025-dry-true'); cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); map.flyTo({ center: [Number(p.lon), Number(p.lat)], zoom: 11.5 }); };
    box.querySelector('[data-hs-act="zoom"]').onclick = () => map.flyTo({ center: [Number(p.lon), Number(p.lat)], zoom: 13.5 });
  }
  function showFirstHotspot() { if (hsFeatures.length) hotspotPanel(hsFeatures[0].properties); }

  let selected = null;
  function selectCommune(code) {
    if (selected && map.getSource('communes')) map.setFeatureState({ source: 'communes', id: selected }, { sel: false });
    selected = code;
    if (code && map.getSource('communes')) map.setFeatureState({ source: 'communes', id: code }, { sel: true });
    KT.fetchCached('/api/public/forest/communes').then((list) => {
      const c = list.find((x) => x.code === code);
      if (!c) return;
      const o = c.official || {}; const lc = c.landcover || {}; const rk = c.risk || {};
      document.getElementById('info-forest').innerHTML = `<h3 style="font-size:15px;margin-bottom:6px">${KT.esc(c.name)}</h3><table class="kv">
        <tr><td>Diện tích có rừng</td><td>${KT.num(o.established_forest_ha)} ha</td></tr><tr><td>Rừng tự nhiên</td><td>${KT.num(o.natural_forest_ha)} ha</td></tr>
        <tr><td>Rừng trồng đã thành rừng</td><td>${KT.num(o.established_plantation_ha)} ha</td></tr><tr><td>Rừng trồng chưa thành rừng</td><td>${KT.num(o.immature_plantation_ha)} ha</td></tr>
        <tr><td>QH đặc dụng / phòng hộ / sản xuất</td><td>${KT.num(o.special_use_planning_ha)} / ${KT.num(o.protection_planning_ha)} / ${KT.num(o.production_planning_ha)} ha</td></tr>
        <tr><td>Che phủ công bố</td><td>${KT.num(o.official_forest_cover_percent, 2)}%</td></tr>
        <tr><td>Cây gỗ WorldCover 2021</td><td>${KT.num((lc.tree_cover_share || 0) * 100, 1)}% (phần trong ranh cũ)</td></tr>
        <tr><td>Mất tán cây 2020–2024</td><td>${c.loss ? `${KT.num(c.loss.last5)} ha` : '—'}</td></tr>
        <tr><td>Dự báo mất rừng ${KT.D.forecastShort}</td><td>${rk.expected_loss_ha !== undefined ? `${KT.num(rk.expected_loss_ha)} ha kỳ vọng · ${KT.num(rk.high_risk_ha)} ha nguy cơ cao` : '—'}</td></tr></table>
        <p class="src">${KT.esc(KT.D.decision)} (số liệu ${KT.D.forestAsOf}, toàn xã) · Hansen GFC · mô hình dự báo của hệ thống</p>`;
      document.getElementById('info-admin').innerHTML = `<h3 style="font-size:15px;margin-bottom:6px">${KT.esc(c.name)}</h3><table class="kv">
        <tr><td>Mã đơn vị</td><td>${c.code}</td></tr><tr><td>Diện tích tự nhiên</td><td>${KT.num(o.natural_area_ha)} ha</td></tr>
        <tr><td>Độ cao trung bình</td><td>${KT.num(lc.elevation_mean_m)} m (${KT.num(lc.elevation_min_m)}–${KT.num(lc.elevation_max_m)} m)</td></tr>
        <tr><td>Phiên bản ranh giới</td><td>vietnamese-provinces-database v5.2.0</td></tr></table>
        <p class="src">Ranh xã hiện hành sau sắp xếp 2025; bản hiển thị đã cắt theo ranh Kon Tum cũ.</p>`;
    });
  }
  map.on('click', (e) => {
    if (v.measuring || coordMode) return;
    const feats = map.queryRenderedFeatures(e.point, { layers: ['hotspots', 'samples', 'cand-fill', 'cand-pt', 'reports', 'communes-fill'].filter((l) => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none') });
    // lớp vector bổ sung (bản đồ kiểm kê, hiện trạng rừng, ranh giới… do đơn vị nhập): hiện bảng thuộc tính
    const cf = map.queryRenderedFeatures(e.point).find((x) => x.layer.id.startsWith('cl-'));
    if (cf && !feats.some((x) => x.layer.id !== 'communes-fill')) {
      const lid = cf.layer.id.replace(/^cl-/, '').replace(/-[flp]$/, ''); const meta = (P.custom || []).find((c) => c.id === lid);
      new mapboxgl.Popup({ maxWidth: '340px' }).setLngLat(e.lngLat).setHTML(KT.attrHtml(meta ? meta.title : 'Đối tượng', cf.properties)).addTo(map);
      return;
    }
    const f = feats[0];
    if (!f) return;
    if (f.layer.id === 'hotspots') { hotspotPanel(f.properties); showTab('hotspot'); }
    else if (f.layer.id === 'samples') new mapboxgl.Popup().setLngLat(e.lngLat).setHTML(KT.sampleHtml(f.properties)).addTo(map);
    else if (f.layer.id.startsWith('cand')) new mapboxgl.Popup().setLngLat(e.lngLat).setHTML(KT.candidateHtml(f.properties)).addTo(map);
    else if (f.layer.id === 'reports') new mapboxgl.Popup().setLngLat(e.lngLat).setHTML(`<div class="pop"><h4>${KT.esc(f.properties.code)} · ${KT.esc(f.properties.typeLabel)}</h4><p>${KT.esc(f.properties.statusLabel)}</p><a href="/phan-anh?ma=${f.properties.code}">Xem hồ sơ</a></div>`).addTo(map);
    const c = feats.find((x) => x.layer.id === 'communes-fill');
    if (c) {
      selectCommune(c.properties.code);
      if (f.layer.id === 'communes-fill') { showTab('forest'); new mapboxgl.Popup().setLngLat(e.lngLat).setHTML(KT.communeHtml(c.properties)).addTo(map); }
    }
  });
  ['hotspots', 'cand-fill', 'reports', 'communes-fill'].forEach((l) => {
    map.on('mouseenter', l, () => { if (!v.measuring) map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', l, () => { if (!v.measuring) map.getCanvas().style.cursor = ''; });
  });
  KT.onCommuneSearch = (code) => { selectCommune(code); showTab('forest'); };

  // ---------- tools ----------
  let stopMeasure = null; let coordMode = false; let toolMode = null; let routeFrom = null; let clearTool = null;
  const toolbar = document.querySelector('.toolbar');
  toolbar.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || !b.dataset.tool) return;
    toolbar.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('on', x === b));
    if (stopMeasure) { stopMeasure(); stopMeasure = null; v.measuring = false; }
    if (clearTool) { clearTool(); clearTool = null; }
    coordMode = b.dataset.tool === 'coord';
    toolMode = ['near', 'route'].includes(b.dataset.tool) ? b.dataset.tool : null; routeFrom = null;
    v.measuring = Boolean(toolMode); map.getCanvas().style.cursor = toolMode ? 'crosshair' : '';
    if (toolMode === 'near') { status.textContent = 'Nhấp một điểm (ví dụ điểm cháy) để xem khoảng cách tới khu dân cư, đường và cơ sở ứng cứu gần nhất'; return; }
    if (toolMode === 'route') {
      status.innerHTML = 'Nhấp <b>điểm đi</b> trên bản đồ, hoặc <button type="button" class="btn btn-outline btn-sm" id="route-me">dùng vị trí của tôi</button>';
      document.getElementById('route-me').onclick = () => navigator.geolocation && navigator.geolocation.getCurrentPosition((pos) => { routeFrom = [pos.coords.longitude, pos.coords.latitude]; status.textContent = 'Đã lấy vị trí của bạn – nhấp điểm đến'; }, () => { status.textContent = 'Không lấy được vị trí – nhấp điểm đi trên bản đồ'; });
      return;
    }
    if (b.dataset.tool === 'length' || b.dataset.tool === 'area') {
      v.measuring = true;
      status.textContent = 'Nhấp các điểm trên bản đồ để đo';
      stopMeasure = KT.measure(v, b.dataset.tool, (val, n) => {
        status.textContent = b.dataset.tool === 'area' ? `Diện tích: ${KT.num(val / 1e4, 2)} ha (${KT.num(val / 1e6, 3)} km²) · ${n} điểm` : `Khoảng cách: ${val > 1000 ? `${KT.num(val / 1000, 2)} km` : `${KT.num(val)} m`} · ${n} điểm`;
      });
    } else status.textContent = coordMode ? 'Di chuyển chuột để xem tọa độ; nhấp để sao chép và xem tọa độ VN-2000' : 'Nhấp vào bản đồ để xem thông tin';
  });
  map.on('click', async (e) => {
    if (!toolMode) return;
    const p = [e.lngLat.lng, e.lngLat.lat];
    try {
      if (toolMode === 'near') {
        status.textContent = 'Đang tính…';
        const r = await KT.showNearest(map, p[0], p[1]); clearTool = () => KT.scratch(map, 'tool', { type: 'FeatureCollection', features: [] });
        new mapboxgl.Popup({ maxWidth: '340px' }).setLngLat(e.lngLat).setHTML(KT.nearHtml(r)).addTo(map);
        status.textContent = r.settlements[0] ? `Khu dân cư gần nhất: ${r.settlements[0].name} – ${KT.fmtDist(r.settlements[0].distance_m)} (đường chim bay)` : 'Không có dữ liệu khu dân cư';
      } else if (!routeFrom) {
        routeFrom = p; KT.scratch(map, 'tool', { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: { kind: 'start', label: 'Điểm đi' } }] });
        clearTool = () => KT.scratch(map, 'tool', { type: 'FeatureCollection', features: [] });
        status.textContent = 'Đã chọn điểm đi – nhấp điểm đến';
      } else {
        status.textContent = 'Đang tìm đường…';
        const r = await KT.showRoute(map, routeFrom, p); clearTool = () => KT.scratch(map, 'tool', { type: 'FeatureCollection', features: [] });
        status.textContent = `${KT.routeText(r.summary)} – nhấp để chọn lại điểm đi`; routeFrom = null;
      }
    } catch (err) { status.textContent = err.message; routeFrom = null; }
  });
  map.on('mousemove', (e) => { if (coordMode) status.textContent = `Vĩ độ ${e.lngLat.lat.toFixed(5)}, Kinh độ ${e.lngLat.lng.toFixed(5)} (WGS84)`; });
  // công cụ Tọa độ: nhấp → WGS84 + VN-2000 (kinh tuyến trục, múi chiếu chọn được; nhớ lựa chọn trên máy)
  // Kon Tum vắt qua kinh tuyến 108°: múi 6° có hai kinh tuyến trục (105° và 111°); múi 3° dùng 107°30′ hoặc 108°
  const KTT = [['107.5', '107°30′ múi 3° (Kon Tum cũ)', '3'], ['108', '108°00′ múi 3° (Quảng Ngãi)', '3'], ['105', '105°00′ múi 6° số 48', '6'], ['111', '111°00′ múi 6° số 49', '6']];
  let ktt = '107.5'; let mui = '3'; try { ktt = localStorage.getItem('kt.ktt') || ktt; mui = localStorage.getItem('kt.mui') || mui; } catch { /* không có localStorage */ }
  map.on('click', async (e) => {
    if (!coordMode) return;
    const lat = e.lngLat.lat; const lon = e.lngLat.lng; const t = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
    if (navigator.clipboard) navigator.clipboard.writeText(t).catch(() => {});
    status.textContent = `Đã sao chép: ${t}`;
    const pop = new mapboxgl.Popup({ maxWidth: '320px' }).setLngLat(e.lngLat).setHTML('<div class="pop"><h4>Tọa độ điểm</h4><p class="src">Đang chuyển đổi…</p></div>').addTo(map);
    const draw = async () => {
      let vn = '—';
      try { const j = await KT.getJSON(`/api/public/tools/toa-do?x=${lon}&y=${lat}&ktt=${ktt}&mui=${mui}`); vn = `X (Đông) = <b>${KT.num(j.points[0][0], 3)}</b> m<br>Y (Bắc) = <b>${KT.num(j.points[0][1], 3)}</b> m`; } catch { vn = 'Không chuyển được'; }
      pop.setHTML(`<div class="pop"><h4>Tọa độ điểm</h4><table><tr><td>WGS84</td><td>Vĩ độ <b>${lat.toFixed(6)}</b><br>Kinh độ <b>${lon.toFixed(6)}</b></td></tr><tr><td>VN-2000</td><td>${vn}</td></tr></table>
        <div style="display:flex;gap:6px;margin-top:6px"><select id="pp-ktt" class="input" style="padding:3px 6px;font-size:12px">${KTT.map(([v, l]) => `<option value="${v}" ${v === ktt ? 'selected' : ''}>KTT ${l}</option>`).join('')}</select><select id="pp-mui" class="input" style="padding:3px 6px;font-size:12px;width:auto"><option value="3" ${mui === '3' ? 'selected' : ''}>múi 3°</option><option value="6" ${mui === '6' ? 'selected' : ''}>múi 6°</option></select></div></div>`);
      const el = pop.getElement();
      el.querySelector('#pp-ktt').onchange = (ev) => { ktt = ev.target.value; mui = (KTT.find((k) => k[0] === ktt) || [])[2] || mui; try { localStorage.setItem('kt.ktt', ktt); localStorage.setItem('kt.mui', mui); } catch { /* bỏ qua */ } draw(); };
      el.querySelector('#pp-mui').onchange = (ev) => { mui = ev.target.value; try { localStorage.setItem('kt.mui', mui); } catch { /* bỏ qua */ } draw(); };
    };
    draw();
  });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'zoom-in') map.zoomIn();
    if (act === 'zoom-out') map.zoomOut();
    if (act === 'home') v.fitAOI();
    if (act === 'fullscreen') { const el = map.getContainer().parentElement; if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen(); setTimeout(() => map.resize(), 300); }
    if (act === 'locate' && navigator.geolocation) navigator.geolocation.getCurrentPosition((p) => {
      const ll = [p.coords.longitude, p.coords.latitude];
      new mapboxgl.Marker({ color: '#168bf0' }).setLngLat(ll).addTo(map); map.flyTo({ center: ll, zoom: 12 });
    }, () => { status.textContent = 'Không lấy được vị trí'; });
    if (act === 'export') { const a = document.createElement('a'); a.download = `ban-do-kon-tum-${new Date().toISOString().slice(0, 10)}.png`; a.href = map.getCanvas().toDataURL('image/png'); a.click(); }
    if (act === 'share') {
      const c = map.getCenter(); const url = `${location.origin}/ban-do#${c.lng.toFixed(4)},${c.lat.toFixed(4)},${map.getZoom().toFixed(1)}`;
      (navigator.share ? navigator.share({ title: 'Bản đồ rừng Kon Tum', url }) : navigator.clipboard.writeText(url)).then(() => { status.textContent = 'Đã sao chép liên kết bản đồ'; }).catch(() => {});
    }
    if (act === 'print') window.print();
    if (act === '3d') b.classList.toggle('on', v.toggle3D());
  });
  const setBase = (name) => {
    document.querySelectorAll('[data-base]').forEach((x) => x.classList.toggle('on', x.dataset.base === name));
    document.querySelectorAll('input[name=bm-left]').forEach((r) => { r.checked = r.value === name; });
    v.setBasemap(name);
  };
  document.querySelectorAll('[data-base]').forEach((b) => b.addEventListener('click', () => setBase(b.dataset.base)));
  document.querySelectorAll('input[name=bm-left]').forEach((r) => r.addEventListener('change', () => setBase(r.value)));

  // active layer summary + per-group counters
  const BOUNDARY = new Set(['province', 'communes']);
  function refreshActive() {
    const on = [...tree.querySelectorAll('input[type=checkbox]:checked')];
    const extra = on.filter((c) => !BOUNDARY.has(c.dataset.vector));
    const box = document.getElementById('lt-active');
    box.innerHTML = `${KT.ic('layers-fill')} Đang bật <b>${on.length}</b> lớp${extra.length ? ' <button type="button" id="lt-off">Tắt lớp chuyên đề</button>' : ''}`;
    const off = document.getElementById('lt-off');
    if (off) off.onclick = () => { extra.forEach((c) => { c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); }); };
    tree.querySelectorAll('details.lt-group').forEach((d) => {
      const n = d.querySelectorAll('input[type=checkbox]:checked').length;
      let c = d.querySelector('summary .cnt'); if (!c) { c = document.createElement('span'); c.className = 'cnt'; d.querySelector('summary').appendChild(c); }
      c.textContent = n ? `${n} bật` : '';
    });
  }
  tree.addEventListener('change', refreshActive);
  refreshActive();

  // ---------- initial state from URL ----------
  // #kinh độ,vĩ độ,mức phóng[,lớp cần bật]: tới vị trí, CẮM GHIM tại điểm được dẫn tới và bật lớp liên quan (vd candidates) để người xem thấy ngay đối tượng
  if (location.hash.length > 1) {
    const parts = location.hash.slice(1).split(','); const [x, y, z] = parts.map(Number);
    if (z && Number.isFinite(x) && Number.isFinite(y)) {
      v.skipFit = true; map.jumpTo({ center: [x, y], zoom: z });
      new mapboxgl.Marker({ color: '#e11d48' }).setLngLat([x, y]).setPopup(new mapboxgl.Popup({ offset: 28 }).setHTML(`<b>Vị trí được dẫn tới</b><br>${y.toFixed(5)}, ${x.toFixed(5)} (vĩ độ, kinh độ)`)).addTo(map).togglePopup();
      const cb = parts[3] && /^[a-z0-9-]+$/.test(parts[3]) ? document.getElementById(`ly-${parts[3]}`) : null;
      if (cb && !cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); const det = cb.closest('details'); if (det) det.open = true; }
    }
  }
  const lop = params.get('lop');
  if (lop && ovById[lop]) { const cb = document.getElementById(`ly-${lop}`); if (cb) { cb.checked = true; const det = cb.closest('details'); if (det) det.open = true; cb.scrollIntoView({ block: 'nearest' }); v.setVisible(`ov-${lop}`, true); const g = cb.closest('[data-lt-group]'); if (g && !g.dataset.ltGroup.includes('theme')) document.querySelector('[data-lt="base"]').click(); updateLegend(); } }
  const xa = params.get('xa');
  if (xa) {
    v.skipFit = true;
    map.once('idle', () => {
      const feat = map.querySourceFeatures('communes', { filter: ['==', ['get', 'code'], xa] })[0];
      selectCommune(xa); showTab('forest');
      if (feat) { const bb = new mapboxgl.LngLatBounds(); (feat.geometry.type === 'Polygon' ? [feat.geometry.coordinates] : feat.geometry.coordinates).forEach((pp) => pp[0].forEach((pt) => bb.extend(pt))); map.fitBounds(bb, { padding: 60 }); }
    });
  }
})();
