import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';

import '../../app/theme.dart';
import '../../app/layout.dart';
import '../../core/data.dart';
import '../../core/format.dart';
import '../../core/location.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../../widgets/network_map.dart';
import 'custom_layer.dart';
import 'object_page.dart';
import 'map_data.dart';
import 'map_geometry.dart';

/// Vị trí cần mở bản đồ tới (từ tin, cảnh báo, nhiệm vụ…).
class MapFocus {
  const MapFocus(this.point, {this.zoom = 14, this.layer});
  final LatLng point;
  final double zoom;
  final String? layer;
}

/// M04 – Bản đồ: tìm địa danh/toạ độ, GPS (hiện sai số), đổi nền, bật/tắt lớp, chọn đối tượng,
/// đo khoảng cách/diện tích, lọc điểm nóng theo thời gian. Lớp raster lấy tile theo vùng/mức zoom từ máy chủ.
class MapPage extends ConsumerStatefulWidget {
  const MapPage({super.key, this.focus});
  final Object? focus;
  @override
  ConsumerState<MapPage> createState() => _MapPageState();
}

enum Measure { none, distance, area }

class _MapPageState extends ConsumerState<MapPage> {
  final map = MapController();
  final search = TextEditingController();
  String basemap = 'satellite';
  final on = <String>{'province', 'communes', 'hotspots', 'reports'};
  final opacity = <String, double>{};
  String choro = ''; // '', danger_cls, cover
  int hotspotHours = 168;
  String candWindow = ''; // kỳ phân tích của lớp biến động nghi vấn ('' = mọi kỳ đã công bố)
  Fix? me;
  bool legendOpen = false;
  Measure measure = Measure.none;
  final pts = <LatLng>[];
  List<Map<String, dynamic>> results = [];
  bool _showMap = false;
  bool _mapReady = false;
  String? _baseUrl;
  Widget? _baseTiles;

  @override
  void initState() {
    super.initState();
    final s = ref.read(sessionProvider);
    if (s.user != null && (s.user!.role == 'specialist' || s.user!.role == 'leader')) on.add('tasks');
    // Phản hồi chọn tab trước khi khởi tạo FlutterMap trong khung tiếp theo.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) setState(() => _showMap = true);
    });
  }

  @override
  void didUpdateWidget(MapPage old) {
    super.didUpdateWidget(old);
    if (widget.focus != old.focus) _applyFocus();
  }

  void _applyFocus() {
    if (!_mapReady || !mounted) return;
    final f = widget.focus;
    if (f is MapFocus) {
      if (f.layer != null) setState(() => on.add(f.layer!));
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _mapReady) map.move(f.point, f.zoom);
      });
    }
  }

  LatLngBounds get _aoi {
    final b = (ref.read(sessionProvider).map['bounds'] as List?)?.cast<num>() ?? [107.33, 13.91, 108.56, 15.43];
    return LatLngBounds(LatLng(b[1].toDouble(), b[0].toDouble()), LatLng(b[3].toDouble(), b[2].toDouble()));
  }

  Future<void> _locate() async {
    try {
      final f = await LocationService.current();
      setState(() => me = f);
      map.move(f.point, math.max(map.camera.zoom, 14));
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Vị trí của bạn: ${fmtCoord(f.point.latitude, f.point.longitude)} – ${f.label}')));
    } on LocationException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  void _search(String q) {
    final t = q.trim();
    final m = RegExp(r'^(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)$').firstMatch(t);
    if (m != null) {
      var a = double.parse(m.group(1)!), b = double.parse(m.group(2)!);
      if (a > 90) (a, b) = (b, a); // người dùng nhập "kinh độ, vĩ độ"
      setState(() => results = [{'name': 'Toạ độ $a, $b', 'lat': a, 'lon': b}]);
      return;
    }
    final n = _norm(t);
    final list = ref.read(sessionProvider).communes.where((c) => n.length >= 2 && _norm(c['name'] as String).contains(n)).map((c) {
      final ctr = (c['center'] as List?)?.cast<num>();
      return {'name': c['name'], 'lat': ctr?[1], 'lon': ctr?[0], 'code': c['code']};
    }).toList();
    setState(() => results = list.take(8).toList());
  }

  void _tap(TapPosition _, LatLng p) {
    if (measure != Measure.none) return setState(() => pts.add(p));
    final customs = ((ref.read(layersProvider).asData?.value.data['vector'] as List?) ?? const []).cast<Map>().where((l) => l['url'].toString().contains('/layers/custom/') && on.contains(l['id'])).toList();
    final hit = hitCustomFeature([for (final l in customs) l['id'] as String], p, map.camera.zoom);
    if (hit != null) {
      final layer = customs.firstWhere((l) => l['id'] == hit.layerId);
      final props = <String, dynamic>{'_layer': layer['title'], ...((hit.feature['properties'] as Map?) ?? const {}).cast<String, dynamic>()};
      context.push('/object', extra: ObjectRef(kind: 'feature', id: hit.layerId, props: props, point: p));
      return;
    }
    if (on.contains('candidates')) {
      final cg = ref.read(candidatesProvider).asData?.value.data;
      for (final f in ((cg?['features'] as List?) ?? const []).cast<Map>()) {
        final props = (f['properties'] as Map).cast<String, dynamic>();
        if (candWindow.isNotEmpty && props['window'] != candWindow) continue;
        final g = f['geometry'] as Map?;
        if (g != null && pointInGeometry(p.longitude, p.latitude, g)) {
          context.push('/object', extra: ObjectRef(kind: 'candidate', id: props['id'].toString(), props: {...props, 'geometry': g}, point: p));
          return;
        }
      }
    }
    final geo = ref.read(communesGeoProvider).asData?.value.data;
    if (geo == null || !on.contains('communes')) return;
    for (final f in (geo['features'] as List).cast<Map>()) {
      if (pointInGeometry(p.longitude, p.latitude, f['geometry'] as Map)) {
        final props = (f['properties'] as Map).cast<String, dynamic>();
        context.push('/object', extra: ObjectRef(kind: 'commune', id: props['code'].toString(), props: props, point: p));
        return;
      }
    }
  }

  @override
  void dispose() {
    search.dispose();
    map.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_showMap) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    final s = ref.watch(sessionProvider);
    // đăng nhập/đăng xuất sau khi mở bản đồ: lớp nhiệm vụ nội bộ chỉ dành cho cán bộ/lãnh đạo
    ref.listen(sessionProvider.select((x) => x.user?.role), (a, b) {
      setState(() => b == 'specialist' || b == 'leader' ? on.add('tasks') : on.remove('tasks'));
    });
    final layers = ref.watch(layersProvider).asData?.value.data;
    final basemaps = ((s.map['basemaps'] as List?) ?? []).cast<Map>();
    final bm = basemaps.firstWhere((b) => b['id'] == basemap, orElse: () => basemaps.isEmpty ? {'url': 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', 'attribution': '© OpenStreetMap'} : basemaps.first);
    final api = ref.watch(apiProvider);
    final rasters = ((layers?['raster'] as List?) ?? []).cast<Map>();
    final customs = ((layers?['vector'] as List?) ?? []).cast<Map>().where((l) => l['url'].toString().contains('/layers/custom/')).toList();
    if (_baseTiles == null || _baseUrl != bm['url']) {
      _baseUrl = bm['url'] as String;
      _baseTiles = MapTileLayer(urlTemplate: _baseUrl!);
    }

    final children = <Widget>[
      _baseTiles!,
      for (final r in rasters.where((r) => on.contains(r['id'])))
        if (r['tiles'] != null)
          Opacity(
            opacity: opacity[r['id']] ?? 0.85,
            child: MapTileLayer(
              key: ValueKey(r['id']),
              urlTemplate: api.url(r['tiles']['url'] as String),
              minNativeZoom: (r['tiles']['minzoom'] as num?)?.toInt() ?? 7,
              maxNativeZoom: (r['tiles']['maxzoom'] as num?)?.toInt() ?? 14,
              headers: api.authHeaders,
              allowMissingTiles: true,
            ),
          )
        else if (r['image']?['coordinates'] != null)
          OverlayImageLayer(overlayImages: [
            MapOverlayImage(
              bounds: _boundsOf(r['image']['coordinates'] as List),
              imageProvider: NetworkImage(api.url(r['image']['url'] as String)),
              opacity: opacity[r['id']] ?? 0.85,
            ),
          ]),
      for (final l in customs.where((l) => on.contains(l['id']))) CustomVectorLayer(key: ValueKey('custom-${l['id']}'), layer: l),
      if (on.contains('communes')) _CommunesLayer(choro: choro),
      if (on.contains('province')) const _ProvinceLayer(),
      if (on.contains('candidates')) _CandidatesLayer(window: candWindow),
      if (on.contains('reports')) const _ReportsLayer(),
      if (on.contains('hotspots')) _HotspotsLayer(hours: hotspotHours),
      if (on.contains('tasks')) const _TaskZonesLayer(),
      if (on.contains('tasks')) const _TasksLayer(),
      if (me != null) ...[
        CircleLayer(circles: [CircleMarker(point: me!.point, radius: me!.accuracy ?? 10, useRadiusInMeter: true, color: AppColors.blue.withValues(alpha: .15), borderColor: AppColors.blue, borderStrokeWidth: 1)]),
        MarkerLayer(markers: [Marker(point: me!.point, width: 22, height: 22, child: Container(decoration: BoxDecoration(color: AppColors.blue, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 3))))]),
      ],
      if (pts.isNotEmpty) ...[
        if (measure == Measure.area && pts.length > 2) PolygonLayer(polygons: [Polygon(points: pts, color: AppColors.yellow.withValues(alpha: .25), borderColor: AppColors.yellow, borderStrokeWidth: 2)]),
        PolylineLayer(polylines: [Polyline(points: measure == Measure.area && pts.length > 2 ? [...pts, pts.first] : pts, color: AppColors.yellow, strokeWidth: 3)]),
        MarkerLayer(markers: [for (final p in pts) Marker(point: p, width: 12, height: 12, child: Container(decoration: BoxDecoration(color: Colors.white, shape: BoxShape.circle, border: Border.all(color: AppColors.orange, width: 2))))]),
      ],
      SimpleAttributionWidget(source: Text(bm['attribution'] as String? ?? ''), backgroundColor: Colors.white70),
    ];

    return Scaffold(
      body: Stack(children: [
        NetworkMap(
          noticeBottom: measure == Measure.none ? 84 : 144,
          mapController: map,
          options: MapOptions(
            initialCameraFit: CameraFit.bounds(bounds: _aoi, padding: const EdgeInsets.all(24)),
            minZoom: 6,
            maxZoom: 18,
            onTap: _tap,
            onMapReady: () {
              if (!mounted) return;
              setState(() => _mapReady = true);
              _applyFocus();
            },
            interactionOptions: const InteractionOptions(flags: InteractiveFlag.all & ~InteractiveFlag.rotate),
          ),
          children: children,
        ),
        if (_mapReady) ...[
        // Đưa ô nhập/tìm kiếm vào khung sau khi canvas bản đồ đã sẵn sàng.
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
            child: Column(children: [
              Material(
                elevation: 3,
                borderRadius: BorderRadius.circular(12),
                child: TextField(
                  controller: search,
                  onChanged: _search,
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(
                    hintText: 'Tìm xã/phường hoặc toạ độ (14.35, 108.0)',
                    prefixIcon: const Icon(Icons.search),
                    suffixIcon: search.text.isEmpty ? null : IconButton(icon: const Icon(Icons.close), onPressed: () => setState(() => [search.clear(), results = []])),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
                  ),
                ),
              ),
              if (results.isNotEmpty)
                Card(
                  margin: const EdgeInsets.only(top: 4),
                  child: Column(children: [
                    for (final r in results)
                      ListTile(
                        dense: true,
                        leading: const Icon(Icons.place_outlined),
                        title: Text(r['name'] as String),
                        onTap: () {
                          FocusScope.of(context).unfocus();
                          if (r['lat'] != null) map.move(LatLng((r['lat'] as num).toDouble(), (r['lon'] as num).toDouble()), r['code'] != null ? 11.5 : 15);
                          setState(() => results = []);
                        },
                      ),
                  ]),
                ),
            ]),
          ),
        ),
        // công cụ bên phải
        Positioned(
          right: 12,
          top: MediaQuery.of(context).padding.top + 74,
          child: Column(children: [
            _btn(Icons.layers_outlined, 'Lớp dữ liệu', () => _layerSheet(rasters)),
            _btn(Icons.public, 'Bản đồ nền', () => _basemapSheet(basemaps)),
            _btn(Icons.legend_toggle, 'Chú giải', () => setState(() => legendOpen = !legendOpen), active: legendOpen),
            _btn(Icons.my_location, 'Vị trí của tôi', _locate),
            _btn(Icons.straighten, 'Đo đạc', _measureMenu, active: measure != Measure.none),
            _btn(Icons.zoom_out_map, 'Toàn vùng', () => map.fitCamera(CameraFit.bounds(bounds: _aoi, padding: const EdgeInsets.all(24)))),
          ]),
        ),
        if (me != null && me!.poor)
          Positioned(
            left: 12,
            right: 70,
            top: MediaQuery.of(context).padding.top + 74,
            child: NoticeBox('Sai số GPS lớn (±${me!.accuracy!.round()} m). Khi gửi dữ liệu có thể chọn vị trí trên bản đồ.', warn: true),
          ),
        if (legendOpen)
          Positioned(
            left: 8,
            right: 66,
            bottom: measure != Measure.none ? 140 : 84,
            child: ConstrainedBox(constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * .42), child: _legendPanel(rasters)),
          )
        else
          Positioned(
            left: 12,
            bottom: measure != Measure.none ? 140 : 84,
            child: Material(
              color: Colors.white,
              elevation: 3,
              borderRadius: BorderRadius.circular(20),
              child: InkWell(
                borderRadius: BorderRadius.circular(20),
                onTap: () => setState(() => legendOpen = true),
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Icon(Icons.legend_toggle, size: 17, color: AppColors.forest),
                    SizedBox(width: 5),
                    Text('Chú giải', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.navy)),
                  ]),
                ),
              ),
            ),
          ),
        if (measure != Measure.none) Positioned(left: 12, right: 12, bottom: 84, child: _measureBar()),
        // nhóm lớp nhanh (prototype)
        Positioned(left: 8, right: 8, bottom: 8, child: _quickBar(rasters)),
        ],
      ]),
    );
  }

  Widget _btn(IconData i, String tip, VoidCallback f, {bool active = false}) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Material(
          color: active ? AppColors.forest : Colors.white,
          elevation: 3,
          borderRadius: BorderRadius.circular(10),
          child: IconButton(tooltip: tip, icon: Icon(i, color: active ? Colors.white : AppColors.navy), onPressed: f),
        ),
      );

  /// Chú giải: chỉ liệt kê ký hiệu của các lớp đang bật (cùng bộ biểu tượng với bản đồ web).
  Widget _legendPanel(List<Map> rasters) {
    final cat = ref.read(sessionProvider).catalogs;
    final typeLabels = {for (final t in ((cat['report_types'] as List?) ?? []).cast<Map>()) t['key'].toString(): t['label'].toString()};
    Widget head(String t) => Padding(padding: const EdgeInsets.only(top: 8, bottom: 2), child: Text(t, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: AppColors.forest, letterSpacing: .4)));
    Widget row(Widget sym, String label) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 2),
          child: Row(children: [SizedBox(width: 28, child: Center(child: sym)), const SizedBox(width: 8), Expanded(child: Text(label, style: const TextStyle(fontSize: 12)))]),
        );
    Widget pin(String asset) => Image.asset('assets/markers/$asset.png', height: 24);
    Widget box(Color c, {Color? border}) => Container(width: 18, height: 12, decoration: BoxDecoration(color: c, border: border == null ? null : Border.all(color: border, width: 1.5), borderRadius: BorderRadius.circular(2)));
    Widget line(Color c, double w) => Container(width: 22, height: w, color: c);
    Widget dot(Color c) => Container(width: 14, height: 14, decoration: BoxDecoration(color: c, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 1.5), boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 2)]));

    final w = <Widget>[];
    if (on.contains('province') || on.contains('communes')) {
      w.add(head('RANH GIỚI'));
      if (on.contains('province')) w.add(row(line(const Color(0xFF9B4DFF), 3), 'Ranh giới Kon Tum (cũ)'));
      if (on.contains('communes')) w.add(row(line(Colors.grey.shade400, 1.5), 'Ranh giới xã/phường'));
    }
    if (on.contains('communes') && choro == 'danger_cls') {
      w.add(head('CẤP NGUY CƠ CHÁY HÔM NAY'));
      const names = {1: 'Cấp I – Thấp', 2: 'Cấp II – Trung bình', 3: 'Cấp III – Cao', 4: 'Cấp IV – Nguy hiểm', 5: 'Cấp V – Cực kỳ nguy hiểm'};
      for (final e in names.entries) {
        w.add(row(box(AppColors.dangerOf(e.key).withValues(alpha: .6)), e.value));
      }
    }
    if (on.contains('communes') && choro == 'cover') {
      w.add(head('TỶ LỆ CHE PHỦ RỪNG'));
      w.add(Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(height: 10, decoration: BoxDecoration(borderRadius: BorderRadius.circular(3), gradient: const LinearGradient(colors: [Color(0xFFF5F0C8), AppColors.forestDark]))),
          const Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Text('0 %', style: TextStyle(fontSize: 11)), Text('90 % trở lên', style: TextStyle(fontSize: 11))]),
        ]),
      ));
    }
    if (on.contains('hotspots')) {
      w.add(head('ĐIỂM NÓNG / CHÁY RỪNG'));
      for (final h in const [
        ('hotspot-unverified', 'Điểm nóng mới (chưa xác minh)'),
        ('fire-investigating', 'Cần / đang xác minh'),
        ('fire-confirmed', 'Đã xác nhận cháy / đang xử lý'),
        ('fire-rejected', 'Không phải cháy rừng'),
        ('fire-resolved', 'Đã kết thúc'),
      ]) {
        w.add(row(pin(h.$1), h.$2));
      }
    }
    if (on.contains('reports')) {
      w.add(head('PHẢN ÁNH CÔNG KHAI'));
      for (final e in _reportIcons.entries) {
        w.add(row(pin(e.value), typeLabels[e.key] ?? _reportFallback[e.key] ?? e.key));
      }
      w.add(const Padding(padding: EdgeInsets.only(top: 2), child: Text('Vị trí phản ánh được làm tròn ~1 km để bảo mật người gửi.', style: TextStyle(fontSize: 10.5, color: AppColors.muted))));
    }
    if (on.contains('candidates')) {
      w.add(head('BIẾN ĐỘNG RỪNG NGHI VẤN'));
      for (final c in const [('new', 'Mới phát hiện – chưa xác minh'), ('verifying', 'Đang xác minh'), ('confirmed', 'Đã xác nhận mất rừng'), ('seasonal', 'Rụng lá mùa khô'), ('rejected', 'Không phải mất rừng')]) {
        w.add(row(dot(StatusChip.toneOf(c.$1)), c.$2));
      }
    }
    if (on.contains('tasks')) {
      w.add(head('HIỆN TRƯỜNG'));
      w.add(row(pin('survey'), 'Nhiệm vụ hiện trường (nội bộ)'));
    }
    if (me != null) {
      w.add(head('VỊ TRÍ CỦA BẠN'));
      w.add(row(dot(AppColors.blue), 'Vị trí GPS (vòng tròn = sai số)'));
    }
    for (final r in rasters.where((r) => on.contains(r['id']) && (r['legend'] as List?)?.isNotEmpty == true)) {
      w.add(head(r['title'].toString().toUpperCase()));
      w.add(_Legend((r['legend'] as List).cast<Map>(), inset: 0));
    }
    if (w.isEmpty) w.add(const Padding(padding: EdgeInsets.symmetric(vertical: 10), child: Text('Chưa bật lớp nào. Bấm biểu tượng lớp để bật.', style: TextStyle(fontSize: 12, color: AppColors.muted))));

    return Card(
      elevation: 4,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 6, 4, 8),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const Icon(Icons.legend_toggle, size: 18, color: AppColors.navy),
            const SizedBox(width: 6),
            const Expanded(child: Text('Chú giải', style: TextStyle(fontWeight: FontWeight.w800, color: AppColors.navy))),
            IconButton(visualDensity: VisualDensity.compact, tooltip: 'Đóng', icon: const Icon(Icons.close, size: 18), onPressed: () => setState(() => legendOpen = false)),
          ]),
          Flexible(child: SingleChildScrollView(child: Padding(padding: const EdgeInsets.only(right: 8), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: w)))),
        ]),
      ),
    );
  }

  Widget _quickBar(List<Map> rasters) {
    // lớp phủ chuẩn hoá Dynamic World năm mới nhất đã trọn (dw-YYYY); không dùng bản đồ dự án
    final dw = rasters.map((r) => r['id'].toString()).where((id) => RegExp(r'^dw-\d{4}$').hasMatch(id)).toList()..sort();
    final forestId = dw.length > 1 ? dw[dw.length - 2] : (dw.isNotEmpty ? dw.last : 'lc-2023');
    final u = ref.read(sessionProvider).user;
    final hasTasks = u != null && (u.role == 'specialist' || u.role == 'leader' || u.role == 'admin');
    final groups = <(String, IconData, List<String>)>[
      ('Hành chính', Icons.account_balance_outlined, ['province', 'communes']),
      ('Rừng', Icons.forest_outlined, [forestId]),
      ('Điểm cháy', Icons.local_fire_department_outlined, ['hotspots']),
      ('Phản ánh', Icons.campaign_outlined, ['reports']),
      ('Biến động', Icons.park_outlined, ['candidates']),
      if (hasTasks) ('Nhiệm vụ', Icons.assignment_outlined, ['tasks']),
    ];
    Widget btn((String, IconData, List<String>) g) {
      final active = g.$3.every(on.contains);
      return InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: () => setState(() {
          for (final id in g.$3) {
            active ? on.remove(id) : on.add(id);
          }
        }),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 8),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(g.$2, size: 22, color: active ? AppColors.forest : AppColors.muted),
            Text(g.$1, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: active ? AppColors.forest : AppColors.muted)),
          ]),
        ),
      );
    }

    return Card(
      elevation: 3,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: LayoutBuilder(builder: (context, c) {
          if (c.maxWidth >= groups.length * 68) {
            return Row(children: [for (final g in groups) Expanded(child: btn(g))]);
          }
          return SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [for (final g in groups) btn(g)]));
        }),
      ),
    );
  }

  void _measureMenu() {
    if (measure != Measure.none) return setState(() => [measure = Measure.none, pts.clear()]);
    showModalBottomSheet(
      context: context,
      builder: (_) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Icons.timeline), title: const Text('Đo khoảng cách'), subtitle: const Text('Chạm lần lượt các điểm trên bản đồ'), onTap: () => [Navigator.pop(context), setState(() => [measure = Measure.distance, pts.clear()])]),
          ListTile(leading: const Icon(Icons.pentagon_outlined), title: const Text('Đo diện tích'), subtitle: const Text('Chạm các đỉnh của vùng (≥ 3 điểm)'), onTap: () => [Navigator.pop(context), setState(() => [measure = Measure.area, pts.clear()])]),
        ]),
      ),
    );
  }

  Widget _measureBar() {
    const d = Distance();
    var len = 0.0;
    for (var i = 1; i < pts.length; i++) {
      len += d.as(LengthUnit.Meter, pts[i - 1], pts[i]);
    }
    final area = measure == Measure.area && pts.length > 2 ? polygonAreaM2(pts) : 0.0;
    final text = measure == Measure.distance
        ? 'Khoảng cách: ${len >= 1000 ? '${fmtNum(len / 1000, 2)} km' : '${fmtNum(len)} m'}'
        : 'Diện tích: ${area >= 10000 ? '${fmtNum(area / 10000, 2)} ha' : '${fmtNum(area)} m²'}';
    return Card(
      color: AppColors.navy,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 4, 4, 4),
        child: Row(children: [
          Expanded(child: Text(pts.isEmpty ? 'Chạm lên bản đồ để thêm điểm' : text, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700))),
          IconButton(tooltip: 'Xoá điểm cuối', onPressed: pts.isEmpty ? null : () => setState(() => pts.removeLast()), icon: const Icon(Icons.undo, color: Colors.white)),
          IconButton(tooltip: 'Kết thúc', onPressed: () => setState(() => [measure = Measure.none, pts.clear()]), icon: const Icon(Icons.close, color: Colors.white)),
        ]),
      ),
    );
  }

  void _basemapSheet(List<Map> basemaps) => showModalBottomSheet(
        context: context,
        builder: (_) => SafeArea(
          child: RadioGroup<String>(
            groupValue: basemap,
            onChanged: (v) {
              setState(() => basemap = v!);
              Navigator.pop(context);
            },
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              const ListTile(title: Text('Bản đồ nền', style: TextStyle(fontWeight: FontWeight.w800))),
              for (final b in basemaps) RadioListTile<String>(value: b['id'] as String, title: Text(b['title'] as String)),
            ]),
          ),
        ),
      );

  void _layerSheet(List<Map> rasters) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => StatefulBuilder(builder: (context, setSheet) {
        void toggle(String id, bool v) {
          setState(() => v ? on.add(id) : on.remove(id));
          setSheet(() {});
        }

        Widget vec(String id, String title, IconData icon, {String? sub}) => SwitchListTile(dense: true, value: on.contains(id), onChanged: (v) => toggle(id, v), secondary: Icon(icon, color: AppColors.forest), title: Text(title), subtitle: sub == null ? null : Text(sub, style: const TextStyle(fontSize: 11.5)));
        final groups = <String, List<Map>>{};
        for (final r in rasters) {
          groups.putIfAbsent(r['group_label']?.toString() ?? 'Khác', () => []).add(r);
        }
        final staff = ref.read(sessionProvider).user;
        final customs = ((ref.read(layersProvider).asData?.value.data['vector'] as List?) ?? const []).cast<Map>().where((l) => l['url'].toString().contains('/layers/custom/')).toList();
        // các kỳ phân tích có trong dữ liệu đã công bố (mới nhất trước)
        final candCount = <String, int>{};
        for (final f in ((ref.read(candidatesProvider).asData?.value.data['features'] as List?) ?? const []).cast<Map>()) {
          final w = ((f['properties'] as Map)['window'] ?? '').toString();
          candCount[w] = (candCount[w] ?? 0) + 1;
        }
        final candWins = candCount.entries.toList()..sort((a, b) => b.key.compareTo(a.key));
        final candTotal = candCount.values.fold<int>(0, (a, b) => a + b);
        return SafeDraggableSheet(
          expand: false,
          initialChildSize: .7,
          maxChildSize: .95,
          builder: (_, sc) => ListView(controller: sc, children: [
            const _H('HÀNH CHÍNH'),
            vec('province', 'Ranh giới Kon Tum (cũ)', Icons.border_outer),
            vec('communes', 'Ranh giới xã/phường', Icons.grid_on),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Wrap(spacing: 6, children: [
                for (final c in const [('', 'Không tô màu'), ('danger_cls', 'Cấp nguy cơ cháy hôm nay'), ('cover', 'Tỷ lệ che phủ rừng')])
                  ChoiceChip(label: Text(c.$2, style: const TextStyle(fontSize: 12)), selected: choro == c.$1, onSelected: (_) => [setState(() => choro = c.$1), setSheet(() {})]),
              ]),
            ),
            const _H('CẢNH BÁO CHÁY RỪNG'),
            vec('hotspots', 'Điểm nóng FIRMS', Icons.local_fire_department, sub: 'Chưa xác minh trừ khi ghi rõ'),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Wrap(spacing: 6, children: [
                for (final h in const [(24, '24 giờ'), (48, '48 giờ'), (168, '7 ngày')])
                  ChoiceChip(label: Text(h.$2), selected: hotspotHours == h.$1, onSelected: (_) => [setState(() => hotspotHours = h.$1), setSheet(() {})]),
              ]),
            ),
            const _H('BIẾN ĐỘNG – HIỆN TRƯỜNG'),
            vec('candidates', 'Biến động rừng nghi vấn', Icons.park_outlined, sub: 'Sentinel-2, chưa xác minh hiện trường'),
            if (candWins.isNotEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Wrap(spacing: 6, children: [
                  ChoiceChip(label: Text('Mọi kỳ đã công bố ($candTotal)', style: const TextStyle(fontSize: 12)), selected: candWindow.isEmpty, onSelected: (_) => [setState(() { candWindow = ''; on.add('candidates'); }), setSheet(() {})]),
                  for (final w in candWins) ChoiceChip(label: Text('${fmtWindow(w.key, short: true)} (${w.value})', style: const TextStyle(fontSize: 12)), selected: candWindow == w.key, onSelected: (_) => [setState(() { candWindow = w.key; on.add('candidates'); }), setSheet(() {})]),
                ]),
              ),
            vec('reports', 'Phản ánh công khai', Icons.campaign_outlined),
            if (staff != null && (staff.role == 'specialist' || staff.role == 'leader')) vec('tasks', 'Nhiệm vụ hiện trường (nội bộ)', Icons.assignment_outlined),
            if (customs.isNotEmpty) ...[
              const _H('LỚP DỮ LIỆU, LÔ RỪNG'),
              for (final l in customs)
                vec(l['id'] as String, l['title'].toString(), Icons.layers_outlined,
                    sub: l['big'] == true ? 'Nhiều đối tượng${l['count'] != null ? ' (${fmtNum(l['count'] as num)})' : ''} – phóng to từ mức ${customMinZoom.round()} để tải; chạm một vùng để xem thuộc tính' : 'Chạm đối tượng để xem thuộc tính'),
            ],
            for (final e in groups.entries) ...[
              _H(e.key.toUpperCase()),
              for (final r in e.value)
                Column(children: [
                  SwitchListTile(
                    dense: true,
                    value: on.contains(r['id']),
                    onChanged: (v) => toggle(r['id'] as String, v),
                    secondary: Icon(r['tiles'] != null ? Icons.grid_view_rounded : Icons.image_outlined, color: AppColors.forest),
                    title: Text(r['title'] as String),
                    subtitle: Text([r['resolution'], r['source']].where((x) => x != null && x.toString().isNotEmpty).join(' · '), maxLines: 2, style: const TextStyle(fontSize: 11)),
                  ),
                  if (on.contains(r['id']))
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: Row(children: [
                        const Text('Độ mờ', style: TextStyle(fontSize: 12)),
                        Expanded(child: Slider(value: opacity[r['id']] ?? .85, min: .1, max: 1, onChanged: (v) => [setState(() => opacity[r['id'] as String] = v), setSheet(() {})])),
                      ]),
                    ),
                  if (on.contains(r['id']) && (r['legend'] as List?)?.isNotEmpty == true) _Legend((r['legend'] as List).cast<Map>()),
                ]),
            ],
            const SizedBox(height: 20),
          ]),
        );
      }),
    );
  }
}

class _H extends StatelessWidget {
  const _H(this.t);
  final String t;
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.fromLTRB(16, 14, 16, 4), child: Text(t, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.forest, letterSpacing: .5)));
}

/// Biểu tượng phản ánh theo loại (cùng bộ với web: máy chủ gửi `marker` cho từng loại).
const _reportIcons = {
  'chay-rung': 'fire-investigating',
  'pha-rung': 'forest-violation',
  'lan-chiem': 'land-encroachment',
  'van-chuyen': 'timber-transport',
  'dong-vat': 'wildlife',
  'khac': 'report-other',
};
const _reportFallback = {
  'chay-rung': 'Cháy rừng',
  'pha-rung': 'Phá rừng, khai thác trái phép',
  'lan-chiem': 'Xâm lấn đất rừng',
  'van-chuyen': 'Vận chuyển lâm sản trái phép',
  'dong-vat': 'Động vật hoang dã',
  'khac': 'Khác',
};

class _Legend extends StatelessWidget {
  const _Legend(this.items, {this.inset = 20});
  final List<Map> items;
  final double inset;
  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.fromLTRB(inset, 0, 16, 8),
        child: Wrap(spacing: 10, runSpacing: 4, children: [
          for (final l in items)
            Row(mainAxisSize: MainAxisSize.min, children: [
              Container(width: 14, height: 10, decoration: BoxDecoration(color: _hex(l['color'] as String?), borderRadius: BorderRadius.circular(2))),
              const SizedBox(width: 4),
              Text((l['label'] ?? l['value']).toString(), style: const TextStyle(fontSize: 11)),
            ]),
        ]),
      );
}

Color _hex(String? h) {
  if (h == null || !h.startsWith('#') || h.length < 7) return Colors.grey;
  return Color(int.parse('FF${h.substring(1, 7)}', radix: 16));
}

LatLngBounds _boundsOf(List coords) {
  final c = coords.cast<List>();
  return LatLngBounds(LatLng((c[0][1] as num).toDouble(), (c[0][0] as num).toDouble()), LatLng((c[2][1] as num).toDouble(), (c[2][0] as num).toDouble()));
}

/// Diện tích đa giác trên mặt cầu (m²).
double polygonAreaM2(List<LatLng> p) {
  const r = 6378137.0;
  var s = 0.0;
  for (var i = 0; i < p.length; i++) {
    final a = p[i], b = p[(i + 1) % p.length];
    s += (b.longitudeInRad - a.longitudeInRad) * (2 + math.sin(a.latitudeInRad) + math.sin(b.latitudeInRad));
  }
  return (s * r * r / 2).abs();
}

// ---------- lớp vector ----------
class _ProvinceLayer extends ConsumerStatefulWidget {
  const _ProvinceLayer();
  @override
  ConsumerState<_ProvinceLayer> createState() => _ProvinceLayerState();
}

class _ProvinceLayerState extends ConsumerState<_ProvinceLayer> {
  List<List<LatLng>>? _geometry;
  Widget _layer = const SizedBox.shrink();

  @override
  Widget build(BuildContext context) {
    final geometry = ref.watch(provinceMapGeometryProvider).asData?.value;
    if (geometry != null && !identical(geometry, _geometry)) {
      _geometry = geometry;
      _layer = PolylineLayer(polylines: [
        for (final ring in geometry)
          Polyline(points: ring, color: const Color(0xFF9B4DFF), strokeWidth: 2.6),
      ]);
    }
    return _layer;
  }
}

class _CommunesLayer extends ConsumerStatefulWidget {
  const _CommunesLayer({required this.choro});
  final String choro;
  @override
  ConsumerState<_CommunesLayer> createState() => _CommunesLayerState();
}

class _CommunesLayerState extends ConsumerState<_CommunesLayer> {
  List<PolygonGeometry>? _geometry;
  String? _choro;
  Widget _layer = const SizedBox.shrink();

  @override
  Widget build(BuildContext context) {
    final geometry = ref.watch(communeMapGeometryProvider).asData?.value;
    if (geometry == null) return _layer;
    if (identical(geometry, _geometry) && widget.choro == _choro) return _layer;
    _geometry = geometry;
    _choro = widget.choro;
    final polygons = <Polygon>[];
    for (final polygon in geometry) {
      final p = polygon.properties;
      Color fill = Colors.transparent;
      if (widget.choro == 'danger_cls' && p['danger_cls'] != null) fill = AppColors.dangerOf(p['danger_cls'] as num).withValues(alpha: .45);
      if (widget.choro == 'cover' && p['cover'] != null) fill = Color.lerp(const Color(0xFFF5F0C8), AppColors.forestDark, ((p['cover'] as num) / 90).clamp(0, 1).toDouble())!.withValues(alpha: .55);
      polygons.add(Polygon(points: polygon.rings.first, holePointsList: polygon.rings.length > 1 ? polygon.rings.sublist(1) : null, color: fill, borderColor: Colors.white.withValues(alpha: .85), borderStrokeWidth: 1.1));
    }
    // Giữ cả widget để flutter_map tái sử dụng cache chiếu/tối giản tọa độ.
    _layer = PolygonLayer(polygons: polygons);
    return _layer;
  }
}

class _HotspotsLayer extends ConsumerWidget {
  const _HotspotsLayer({required this.hours});
  final int hours;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final g = ref.watch(hotspotsProvider).asData?.value.data;
    if (g == null) return const SizedBox.shrink();
    final since = DateTime.now().toUtc().subtract(Duration(hours: hours));
    final markers = <Marker>[];
    for (final f in (g['features'] as List).cast<Map>()) {
      final p = (f['properties'] as Map).cast<String, dynamic>();
      final t = DateTime.tryParse(p['utc']?.toString() ?? '');
      // lọc theo khoảng giờ chỉ áp dụng cho điểm chưa xác minh; điểm đang xử lý/đã xác nhận luôn hiện (máy chủ đã áp quy tắc hiển thị)
      if (t != null && t.isBefore(since) && (p['status'] ?? 'new') == 'new') continue;
      final c = (f['geometry'] as Map)['coordinates'] as List;
      final pt = LatLng((c[1] as num).toDouble(), (c[0] as num).toDouble());
      final icon = switch (p['status']) { 'confirmed' || 'handling' => 'fire-confirmed', 'rejected' => 'fire-rejected', 'verifying' || 'assigned' => 'fire-investigating', 'closed' => 'fire-resolved', _ => 'hotspot-unverified' };
      markers.add(Marker(
        point: pt,
        width: 34,
        height: 40,
        alignment: Alignment.topCenter,
        child: GestureDetector(onTap: () => context.push('/object', extra: ObjectRef(kind: 'hotspot', id: p['id'].toString(), props: p, point: pt)), child: Image.asset('assets/markers/$icon.png')),
      ));
    }
    return MarkerLayer(markers: markers);
  }
}

/// Vùng biến động nghi vấn: vẽ RANH VÙNG (tô theo trạng thái xác minh); khi thu nhỏ (vùng chỉ vài điểm ảnh) thêm chấm tâm để dễ thấy và chạm.
/// Chạm vào trong ranh vùng cũng mở chi tiết (xử lý ở [_MapPageState._tap]).
class _CandidatesLayer extends ConsumerStatefulWidget {
  const _CandidatesLayer({this.window = ''});
  final String window;
  @override
  ConsumerState<_CandidatesLayer> createState() => _CandidatesLayerState();
}

class _CandidatesLayerState extends ConsumerState<_CandidatesLayer> {
  Object? _src;
  String? _win;
  List<Polygon> _polys = const [];
  List<({LatLng pt, Map<String, dynamic> p, Map geometry})> _items = const [];

  void _prepare(Map g) {
    final polys = <Polygon>[];
    final items = <({LatLng pt, Map<String, dynamic> p, Map geometry})>[];
    for (final f in (g['features'] as List).cast<Map>()) {
      final p = (f['properties'] as Map).cast<String, dynamic>();
      if (widget.window.isNotEmpty && p['window'] != widget.window) continue;
      final geom = f['geometry'] as Map?;
      final color = StatusChip.toneOf(p['status'] as String?);
      if (geom != null && (geom['type'] == 'Polygon' || geom['type'] == 'MultiPolygon')) {
        final polysCoords = geom['type'] == 'Polygon' ? [geom['coordinates'] as List] : (geom['coordinates'] as List).cast<List>();
        for (final poly in polysCoords) {
          final rings = [for (final r in poly) [for (final c in r as List) LatLng(((c as List)[1] as num).toDouble(), (c[0] as num).toDouble())]];
          if (rings.isEmpty || rings.first.length < 3) continue;
          polys.add(Polygon(points: rings.first, holePointsList: rings.length > 1 ? rings.sublist(1) : null, color: color.withValues(alpha: .35), borderColor: color, borderStrokeWidth: 1.6));
        }
      }
      if (p['lat'] != null && geom != null) items.add((pt: LatLng((p['lat'] as num).toDouble(), (p['lon'] as num).toDouble()), p: p, geometry: geom));
    }
    _polys = polys;
    _items = items;
  }

  @override
  Widget build(BuildContext context) {
    final g = ref.watch(candidatesProvider).asData?.value.data;
    if (g == null) return const SizedBox.shrink();
    if (!identical(g, _src) || _win != widget.window) {
      _src = g;
      _win = widget.window;
      _prepare(g);
    }
    final zoom = MapCamera.of(context).zoom;
    return Stack(children: [
      PolygonLayer(polygons: _polys),
      // thu nhỏ dưới mức 12: vùng 1–50 ha chỉ còn vài điểm ảnh → thêm chấm tâm; phóng to thì chỉ còn ranh vùng
      if (zoom < 12)
        MarkerLayer(markers: [
          for (final it in _items)
            Marker(
              point: it.pt,
              width: zoom < 10 ? 16 : 22,
              height: zoom < 10 ? 16 : 22,
              child: GestureDetector(
                onTap: () => context.push('/object', extra: ObjectRef(kind: 'candidate', id: it.p['id'].toString(), props: {...it.p, 'geometry': it.geometry}, point: it.pt)),
                child: Container(decoration: BoxDecoration(color: StatusChip.toneOf(it.p['status'] as String?).withValues(alpha: .85), shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 2))),
              ),
            ),
        ]),
    ]);
  }
}

class _ReportsLayer extends ConsumerWidget {
  const _ReportsLayer();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final d = ref.watch(publicReportsProvider).asData?.value.data;
    if (d == null) return const SizedBox.shrink();
    final markers = <Marker>[];
    for (final r in ((d['items'] as List?) ?? []).cast<Map>()) {
      if (r['lat'] == null) continue;
      final pt = LatLng((r['lat'] as num).toDouble(), (r['lon'] as num).toDouble());
      final icon = _reportIcons[r['type']] ?? 'report-other';
      markers.add(Marker(point: pt, width: 30, height: 36, alignment: Alignment.topCenter, child: GestureDetector(onTap: () => context.push('/object', extra: ObjectRef(kind: 'report', id: r['code'].toString(), props: r.cast<String, dynamic>(), point: pt)), child: Image.asset('assets/markers/$icon.png'))));
    }
    return MarkerLayer(markers: markers);
  }
}

/// Ranh vùng khoanh của các nhiệm vụ kiểm tra vùng khoanh (giao từ web quản trị › Khoanh vùng).
class _TaskZonesLayer extends ConsumerWidget {
  const _TaskZonesLayer();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final d = ref.watch(assignmentsProvider).asData?.value.data;
    if (d == null) return const SizedBox.shrink();
    final polygons = <Polygon>[];
    for (final t in ((d['items'] as List?) ?? []).cast<Map>()) {
      final g = (t['zone'] as Map?)?['geometry'] as Map?;
      if (g == null || ['approved', 'cancelled'].contains(t['status'])) continue;
      for (final r in ringsOf(g).take(1)) {
        polygons.add(Polygon(points: [for (final c in r) LatLng(c[1], c[0])], color: AppColors.yellow.withValues(alpha: .22), borderColor: AppColors.orange, borderStrokeWidth: 2.4));
      }
    }
    return polygons.isEmpty ? const SizedBox.shrink() : PolygonLayer(polygons: polygons);
  }
}

class _TasksLayer extends ConsumerWidget {
  const _TasksLayer();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final d = ref.watch(assignmentsProvider).asData?.value.data;
    if (d == null) return const SizedBox.shrink();
    final markers = <Marker>[];
    for (final t in ((d['items'] as List?) ?? []).cast<Map>()) {
      if (t['lat'] == null || ['approved', 'cancelled'].contains(t['status'])) continue;
      final pt = LatLng((t['lat'] as num).toDouble(), (t['lon'] as num).toDouble());
      markers.add(Marker(point: pt, width: 30, height: 36, alignment: Alignment.topCenter, child: GestureDetector(onTap: () => context.push('/tasks/${t['id']}'), child: Image.asset('assets/markers/survey.png'))));
    }
    return MarkerLayer(markers: markers);
  }
}

String _norm(String s) {
  const from = 'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ';
  const to = 'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd';
  final b = StringBuffer();
  for (final ch in s.toLowerCase().split('')) {
    final i = from.indexOf(ch);
    b.write(i >= 0 ? to[i] : ch);
  }
  return b.toString();
}
