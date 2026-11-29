import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';

import '../../core/api.dart';
import '../../core/data.dart';
import '../../core/session.dart';

/// Lớp dữ liệu bổ sung do cán bộ nhập trên web (ranh khu bảo tồn, chòi canh, bản đồ lô rừng kiểm kê…).
/// Lớp nhỏ tải một lần (có lưu để xem ngoại tuyến); lớp nhiều đối tượng (lô rừng) chỉ tải theo khung nhìn
/// từ mức phóng [customMinZoom] để không kéo hàng chục nghìn lô về máy.
const customMinZoom = 12.0;
const _maxDraw = 2500;

/// Đối tượng đang vẽ của từng lớp (id lớp → danh sách Feature) – bản đồ dùng để tra thuộc tính khi chạm.
final customFeatures = <String, List<Map<String, dynamic>>>{};

final customLayerProvider = FutureProvider.family<Loaded<J>, String>((ref, url) => cachedGet<J>(ref, url, backgroundCache: true));

/// Tìm đối tượng tại điểm chạm trong các lớp đang bật: vùng chứa điểm, hoặc điểm gần nhất trong bán kính chạm.
({String layerId, Map<String, dynamic> feature})? hitCustomFeature(Iterable<String> layerIds, LatLng p, double zoom) {
  final tolDeg = 360 / (256 * math.pow(2, zoom)) * 18; // ~18 px
  for (final id in layerIds) {
    for (final f in customFeatures[id] ?? const <Map<String, dynamic>>[]) {
      final g = f['geometry'] as Map?;
      if (g == null) continue;
      final t = g['type'];
      if (t == 'Polygon' || t == 'MultiPolygon') {
        if (pointInGeometry(p.longitude, p.latitude, g)) return (layerId: id, feature: f);
      } else if (t == 'Point') {
        final c = g['coordinates'] as List;
        if (((c[0] as num) - p.longitude).abs() < tolDeg && ((c[1] as num) - p.latitude).abs() < tolDeg) return (layerId: id, feature: f);
      }
    }
  }
  return null;
}

class CustomVectorLayer extends ConsumerStatefulWidget {
  const CustomVectorLayer({super.key, required this.layer});

  /// Mục trong `vector` của /api/mobile/layers: {id, title, url, big, style: {color}}.
  final Map layer;

  @override
  ConsumerState<CustomVectorLayer> createState() => _CustomVectorLayerState();
}

class _CustomVectorLayerState extends ConsumerState<CustomVectorLayer> {
  Timer? _debounce;
  String? _bboxKey;
  Object? _source; // dữ liệu đã dựng thành lớp (so sánh identical để không dựng lại mỗi lần di chuyển bản đồ)
  Widget _built = const SizedBox.shrink();

  String get _id => widget.layer['id'] as String;
  String get _url => widget.layer['url'] as String;
  bool get _big => widget.layer['big'] == true;

  @override
  void dispose() {
    _debounce?.cancel();
    customFeatures.remove(_id);
    super.dispose();
  }

  Color get _color {
    final h = (widget.layer['style'] as Map?)?['color']?.toString();
    if (h == null || !h.startsWith('#') || h.length < 7) return const Color(0xFF00BCD4);
    return Color(int.parse('FF${h.substring(1, 7)}', radix: 16));
  }

  void _rebuild(List<Map<String, dynamic>> feats) {
    customFeatures[_id] = feats;
    final color = _color;
    final polygons = <Polygon>[];
    final lines = <Polyline>[];
    final markers = <Marker>[];
    for (final f in feats.take(_maxDraw)) {
      final g = f['geometry'] as Map?;
      if (g == null) continue;
      switch (g['type']) {
        case 'Polygon' || 'MultiPolygon':
          final polys = g['type'] == 'Polygon' ? [g['coordinates'] as List] : (g['coordinates'] as List).cast<List>();
          for (final poly in polys) {
            final rings = [for (final r in poly) [for (final c in r as List) LatLng(((c as List)[1] as num).toDouble(), (c[0] as num).toDouble())]];
            if (rings.isEmpty || rings.first.length < 3) continue;
            polygons.add(Polygon(points: rings.first, holePointsList: rings.length > 1 ? rings.sublist(1) : null, color: color.withValues(alpha: .18), borderColor: color, borderStrokeWidth: 1.4));
          }
        case 'LineString' || 'MultiLineString':
          for (final r in ringsOf(g)) {
            lines.add(Polyline(points: [for (final c in r) LatLng(c[1], c[0])], color: color, strokeWidth: 2.4));
          }
        case 'Point':
          final c = g['coordinates'] as List;
          markers.add(Marker(
            point: LatLng((c[1] as num).toDouble(), (c[0] as num).toDouble()),
            width: 16,
            height: 16,
            child: IgnorePointer(child: Container(decoration: BoxDecoration(color: color, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 2)))),
          ));
      }
    }
    _built = Stack(children: [
      if (polygons.isNotEmpty) PolygonLayer(polygons: polygons),
      if (lines.isNotEmpty) PolylineLayer(polylines: lines),
      if (markers.isNotEmpty) MarkerLayer(markers: markers),
    ]);
  }

  static List<Map<String, dynamic>> _features(Map? fc) => [for (final f in ((fc?['features'] as List?) ?? const []).cast<Map>()) f.cast<String, dynamic>()];

  Future<void> _fetch(String key, String bbox) async {
    try {
      final fc = await ref.read(apiProvider).get<J>(_url, query: {'bbox': bbox});
      if (!mounted || key != _bboxKey) return; // người dùng đã di chuyển tiếp
      setState(() => _rebuild(_features(fc)));
    } on ApiException {
      // mất mạng: giữ nguyên các lô đang hiển thị
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_big) {
      final fc = ref.watch(customLayerProvider(_url)).asData?.value.data;
      if (fc != null && !identical(fc, _source)) {
        _source = fc;
        _rebuild(_features(fc));
      }
      return _built;
    }
    final cam = MapCamera.of(context);
    if (cam.zoom < customMinZoom) {
      if (_bboxKey != null) {
        _bboxKey = null;
        _debounce?.cancel();
        customFeatures.remove(_id);
        _built = const SizedBox.shrink();
      }
      return _built;
    }
    // khung tải làm tròn ra ngoài theo lưới 0,02° để xê dịch nhỏ không gọi lại máy chủ
    const step = 0.02;
    final b = cam.visibleBounds;
    final w = (b.west / step).floor() * step, s = (b.south / step).floor() * step;
    final e = (b.east / step).ceil() * step, n = (b.north / step).ceil() * step;
    final bbox = '${w.toStringAsFixed(2)},${s.toStringAsFixed(2)},${e.toStringAsFixed(2)},${n.toStringAsFixed(2)}';
    if (bbox != _bboxKey) {
      _bboxKey = bbox;
      _debounce?.cancel();
      _debounce = Timer(const Duration(milliseconds: 450), () => _fetch(bbox, bbox));
    }
    return _built;
  }
}
