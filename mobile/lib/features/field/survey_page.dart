import 'dart:async';
import 'dart:convert';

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
import '../../core/outbox.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../../widgets/location_picker.dart';
import '../../widgets/media_picker.dart';
import '../../widgets/network_map.dart';
import '../map/map_page.dart' show polygonAreaM2;

/// M16 / quy trình 6.3 – Khảo sát, cập nhật hiện trạng: điểm / đường / vùng, loại rừng, độ che phủ, mùa khảo sát,
/// trạng thái lá (rừng khộp), nguyên nhân biến động, ảnh bằng chứng.
/// Đo vẽ: chạm bản đồ, đi bộ ghi vết GPS (bỏ điểm sai số lớn), hoặc lấy ranh vùng nghi vấn của nhiệm vụ rồi CHỈNH từng đỉnh
/// (dời, chèn, xoá). Mọi thao tác được ghi vào nhật ký đo gửi kèm kết quả; bản đang làm tự lưu nháp để không mất khi tắt máy/mất mạng.
class SurveyPage extends ConsumerStatefulWidget {
  const SurveyPage({super.key, this.assignment});
  final Map<String, dynamic>? assignment;
  @override
  ConsumerState<SurveyPage> createState() => _SurveyPageState();
}

class _SurveyPageState extends ConsumerState<SurveyPage> {
  String geom = 'point';
  Fix? fix;
  final verts = <LatLng>[];
  double? worstAccuracy;
  StreamSubscription<Fix>? track;
  // ---- chỉnh đỉnh + nhật ký đo ----
  int? sel; // đỉnh đang chọn
  String editMode = ''; // '' | move | insert
  final trackLog = <List<dynamic>>[]; // [kinh độ, vĩ độ, sai số m, ISO thời điểm]
  final edits = <Map<String, dynamic>>[]; // [{at, op, i}]
  int skippedPoor = 0; // số điểm GPS bị bỏ vì sai số > 50 m
  bool usedMap = false;
  Map<String, dynamic>? revises; // {kind, ref, code, original_area_ha} khi đo lại ranh vùng nghi vấn
  DateTime? startedAt;
  bool restored = false;
  Timer? _saveTimer;
  static const _poorGps = 50.0;
  String? forestType;
  String season = seasonOf(DateTime.now());
  String leaf = 'full';
  double canopy = 60;
  String? cause;
  final notes = TextEditingController();
  List<PickedMedia> media = [];
  bool busy = false;

  String get _draftKey => 'survey_draft:${widget.assignment?['id'] ?? 'free'}';

  /// Ranh vùng nghi vấn của nhiệm vụ (vùng khoanh trên web hoặc vùng biến động) – nguồn để “đo lại / chỉnh ranh”.
  Map? get _sourceGeometry => ((widget.assignment?['zone'] as Map?)?['geometry'] ?? (widget.assignment?['target'] as Map?)?['geometry']) as Map?;

  @override
  void initState() {
    super.initState();
    _restoreDraft();
  }

  @override
  void dispose() {
    track?.cancel();
    _saveTimer?.cancel();
    _saveDraftNow();
    super.dispose();
  }

  void _log(String op, [int? i]) {
    startedAt ??= DateTime.now();
    if (edits.length < 500) edits.add({'at': DateTime.now().toUtc().toIso8601String(), 'op': op, 'i': i});
  }

  /// Thay đổi trạng thái đo rồi hẹn lưu nháp (gộp các thay đổi liên tiếp trong 1 giây).
  void _mut(VoidCallback f) {
    setState(f);
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(seconds: 1), _saveDraftNow);
  }

  void _saveDraftNow() {
    if (verts.isEmpty && fix == null && notes.text.isEmpty) return;
    try {
      ref.read(prefsProvider).setString(_draftKey, jsonEncode({
        'at': DateTime.now().toIso8601String(), 'geom': geom, 'verts': [for (final p in verts) [p.longitude, p.latitude]],
        if (fix != null) 'fix': [fix!.point.longitude, fix!.point.latitude, fix!.accuracy, fix!.source],
        'track': trackLog, 'edits': edits, 'skipped': skippedPoor, 'used_map': usedMap, 'revises': revises, 'worst': worstAccuracy,
        'started': startedAt?.toIso8601String(), 'forest_type': forestType, 'season': season, 'leaf': leaf, 'canopy': canopy, 'cause': cause, 'notes': notes.text,
      }));
    } catch (_) {/* widget đã huỷ */}
  }

  void _restoreDraft() {
    try {
      final raw = ref.read(prefsProvider).getString(_draftKey);
      if (raw == null) return;
      final d = (jsonDecode(raw) as Map).cast<String, dynamic>();
      geom = d['geom'] as String? ?? geom;
      verts.addAll([for (final p in (d['verts'] as List? ?? const [])) LatLng(((p as List)[1] as num).toDouble(), (p[0] as num).toDouble())]);
      final f = d['fix'] as List?;
      if (f != null) fix = Fix(LatLng((f[1] as num).toDouble(), (f[0] as num).toDouble()), accuracy: (f[2] as num?)?.toDouble(), source: f[3] as String? ?? 'gps');
      trackLog.addAll([for (final t in (d['track'] as List? ?? const [])) (t as List).toList()]);
      edits.addAll([for (final e in (d['edits'] as List? ?? const [])) (e as Map).cast<String, dynamic>()]);
      skippedPoor = (d['skipped'] as num?)?.toInt() ?? 0;
      usedMap = d['used_map'] == true;
      revises = (d['revises'] as Map?)?.cast<String, dynamic>();
      worstAccuracy = (d['worst'] as num?)?.toDouble();
      startedAt = DateTime.tryParse('${d['started'] ?? ''}');
      forestType = d['forest_type'] as String?;
      season = d['season'] as String? ?? season;
      leaf = d['leaf'] as String? ?? leaf;
      canopy = (d['canopy'] as num?)?.toDouble() ?? canopy;
      cause = d['cause'] as String?;
      notes.text = d['notes'] as String? ?? '';
      restored = verts.isNotEmpty || fix != null || notes.text.isNotEmpty;
    } catch (_) {/* nháp hỏng: bỏ qua */}
  }

  void _discardDraft() {
    ref.read(prefsProvider).remove(_draftKey);
    setState(() {
      verts.clear(); trackLog.clear(); edits.clear(); fix = null; sel = null; editMode = ''; skippedPoor = 0; usedMap = false; revises = null; worstAccuracy = null; startedAt = null;
      forestType = null; cause = null; notes.clear(); restored = false;
    });
  }

  /// Nạp ranh vùng nghi vấn làm ranh khởi đầu để chỉnh tại hiện trường (vòng ngoài của đa giác đầu tiên; thưa bớt nếu quá nhiều đỉnh).
  void _loadSourceGeometry() {
    final g = _sourceGeometry;
    if (g == null) return;
    final rings = ringsOf(g);
    if (rings.isEmpty) return;
    var ring = [for (final c in rings.first) LatLng(c[1], c[0])];
    if (ring.length > 1 && ring.first == ring.last) ring = ring.sublist(0, ring.length - 1);
    const maxPts = 250;
    if (ring.length > maxPts) {
      final step = ring.length / maxPts;
      ring = [for (var i = 0; i < maxPts; i++) ring[(i * step).floor()]];
    }
    final a = widget.assignment!;
    final zone = a['zone'] as Map?;
    _mut(() {
      geom = 'polygon';
      verts..clear()..addAll(ring);
      sel = null;
      editMode = '';
      revises = zone != null
          ? {'kind': 'zone', 'ref': zone['id'], 'code': zone['code'], 'original_area_ha': zone['area_ha']}
          : {'kind': 'candidate', 'ref': a['ref_id'], 'code': a['ref_id'], 'original_area_ha': (a['target'] as Map?)?['area_ha']};
      _log('load_source');
    });
    _msg('Đã nạp ranh vùng nghi vấn (${ring.length} đỉnh). Chạm một đỉnh để dời, chèn hoặc xoá.');
  }

  Future<void> _vertexToGps() async {
    final i = sel;
    try {
      final f = await LocationService.current();
      if (f.accuracy != null && f.accuracy! > _poorGps) return _msg('GPS đang sai số ±${f.accuracy!.round()} m – ra chỗ thoáng rồi thử lại.');
      _mut(() {
        if (i != null && i < verts.length) {
          verts[i] = f.point;
          _log('move_gps', i);
        } else {
          verts.add(f.point);
          _log('add_gps', verts.length - 1);
        }
        trackLog.add([f.point.longitude, f.point.latitude, f.accuracy?.round(), DateTime.now().toUtc().toIso8601String()]);
        if (f.accuracy != null) worstAccuracy = worstAccuracy == null || f.accuracy! > worstAccuracy! ? f.accuracy : worstAccuracy;
      });
    } on LocationException catch (e) {
      _msg(e.message);
    }
  }

  void _mapTap(LatLng p) {
    final i = sel;
    _mut(() {
      usedMap = true;
      if (i != null && editMode == 'move' && i < verts.length) {
        verts[i] = p;
        _log('move', i);
        editMode = '';
      } else if (i != null && editMode == 'insert' && i < verts.length) {
        verts.insert(i + 1, p);
        sel = i + 1;
        _log('insert', i + 1);
      } else {
        verts.add(p);
        _log('add', verts.length - 1);
      }
    });
  }

  String get _method {
    if (revises != null && trackLog.isEmpty) return 'edit';
    if (trackLog.isNotEmpty && !usedMap && revises == null) return 'gps_track';
    if (trackLog.isNotEmpty) return 'mixed';
    return 'map';
  }

  bool get _khop => forestType == 'rung-khop';

  void _toggleTrack() {
    if (track != null) {
      track!.cancel();
      _mut(() {
        track = null;
        _log('track_stop');
      });
      return;
    }
    _mut(() {
      sel = null;
      editMode = '';
      _log('track_start');
      track = LocationService.track().listen((f) {
        // điểm GPS sai số lớn làm méo ranh: không đưa vào hình, chỉ đếm
        if (f.accuracy != null && f.accuracy! > _poorGps) {
          _mut(() => skippedPoor++);
          return;
        }
        _mut(() {
          verts.add(f.point);
          if (trackLog.length < 3000) trackLog.add([f.point.longitude, f.point.latitude, f.accuracy?.round(), (f.at ?? DateTime.now()).toUtc().toIso8601String()]);
          if (f.accuracy != null) worstAccuracy = worstAccuracy == null || f.accuracy! > worstAccuracy! ? f.accuracy : worstAccuracy;
        });
      }, onError: (e) => _msg('$e'));
    });
  }

  Map<String, dynamic>? _geometry() {
    if (geom == 'point') return fix == null ? null : {'type': 'Point', 'coordinates': [fix!.point.longitude, fix!.point.latitude]};
    final c = [for (final p in verts) [p.longitude, p.latitude]];
    if (geom == 'line') return verts.length < 2 ? null : {'type': 'LineString', 'coordinates': c};
    return verts.length < 3 ? null : {'type': 'Polygon', 'coordinates': [[...c, c.first]]};
  }

  Future<void> _submit() async {
    final g = _geometry();
    if (g == null) return _msg(geom == 'point' ? 'Cần vị trí điểm khảo sát.' : 'Cần thêm điểm cho ${geom == 'line' ? 'đường (≥ 2)' : 'vùng (≥ 3)'}.');
    if (forestType == null) return _msg('Chọn loại rừng / hiện trạng.');
    setState(() => busy = true);
    final types = ((ref.read(sessionProvider).catalogs['forest_types'] as Map?) ?? {});
    await ref.read(outboxProvider.notifier).add(
          entity: 'survey',
          title: 'Khảo sát ${{'point': 'điểm', 'line': 'đường', 'polygon': 'vùng'}[geom]}: ${types[forestType] ?? forestType}',
          payload: {
            if (widget.assignment != null) 'assignment_id': widget.assignment!['id'],
            'geometry': g, 'forest_type': forestType, 'is_dipterocarp': _khop, 'season': season, 'leaf_state': leaf, 'canopy_cover': canopy.round(),
            'change_cause': cause, 'notes': notes.text.trim(), 'observed_at': DateTime.now().toUtc().toIso8601String(),
            'gps_accuracy': geom == 'point' ? fix?.accuracy : worstAccuracy, 'location_source': geom == 'point' ? fix?.source ?? 'gps' : (worstAccuracy != null ? 'gps' : 'map'),
            // nhật ký đo: cách đo, vết GPS (toạ độ, sai số, thời điểm), các thao tác chỉnh đỉnh, đối tượng được đo lại
            if (geom != 'point')
              'measure': {
                'method': _method, 'track': trackLog, 'edits': edits, 'skipped_poor_gps': skippedPoor, 'vertices': verts.length,
                'started_at': (startedAt ?? DateTime.now()).toUtc().toIso8601String(), 'finished_at': DateTime.now().toUtc().toIso8601String(),
                if (revises != null) 'revises': revises,
              },
          },
          files: [for (final m in media) (m.file, m.meta)],
          sendNow: false,
        );
    final r = await ref.read(outboxProvider.notifier).sync();
    ref.invalidate(assignmentsProvider);
    ref.invalidate(mySurveysProvider);
    final last = ref.read(outboxProvider).items.first;
    _saveTimer?.cancel();
    await ref.read(prefsProvider).remove(_draftKey); // đã vào hàng đợi gửi: bỏ bản nháp
    if (!mounted) return;
    verts.clear();
    fix = null;
    notes.clear(); // để dispose() không lưu lại nháp
    setState(() => busy = false);
    await showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: Text(last.status == OutboxStatus.done ? 'Đã nộp khảo sát ${last.serverId ?? ''}' : last.status == OutboxStatus.failed ? 'Chưa nộp được' : 'Đã lưu, chờ gửi'),
        content: Text(last.status == OutboxStatus.done ? 'Kết quả chờ người có thẩm quyền duyệt.${last.message != null ? '\n\nLưu ý từ máy chủ: ${last.message}' : ''}' : last.message ?? r.summary),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Đóng'))],
      ),
    );
    if (mounted) context.pop();
  }

  void _msg(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  @override
  Widget build(BuildContext context) {
    final s = ref.watch(sessionProvider);
    final types = ((s.catalogs['forest_types'] as Map?) ?? {}).cast<String, dynamic>();
    final causes = ((s.catalogs['change_causes'] as Map?) ?? {}).cast<String, dynamic>();
    final a = widget.assignment;
    final start = a?['lat'] != null ? LatLng((a!['lat'] as num).toDouble(), (a['lon'] as num).toDouble()) : (fix?.point ?? const LatLng(14.65, 107.95));
    final bms = ((s.map['basemaps'] as List?) ?? []).cast<Map>();
    final metric = geom == 'polygon' && verts.length > 2
        ? '${fmtNum(polygonAreaM2(verts) / 10000, 2)} ha'
        : geom == 'line' && verts.length > 1
            ? '${fmtNum(List.generate(verts.length - 1, (i) => const Distance().as(LengthUnit.Meter, verts[i], verts[i + 1])).fold<double>(0, (x, y) => x + y))} m'
            : '${verts.length} điểm';
    return ResponsiveScaffold(maxWidth: 760,
      appBar: AppBar(title: Text(a == null ? 'Khảo sát hiện trạng' : 'Khảo sát – ${a['code']}')),
      body: ListView(padding: const EdgeInsets.all(14), children: [
        if (restored)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: NoticeBox('Đã khôi phục bản đang làm dở${geom == 'point' ? '' : ' (${verts.length} đỉnh${trackLog.isNotEmpty ? ', ${trackLog.length} điểm GPS' : ''})'}. Tiếp tục hoặc bấm “Làm lại từ đầu”.'),
          ),
        if (restored) Align(alignment: Alignment.centerLeft, child: TextButton.icon(onPressed: _discardDraft, icon: const Icon(Icons.delete_outline, size: 18), label: const Text('Làm lại từ đầu'))),
        SegmentedButton<String>(
          segments: const [ButtonSegment(value: 'point', icon: Icon(Icons.place_outlined), label: Text('Điểm')), ButtonSegment(value: 'line', icon: Icon(Icons.timeline), label: Text('Đường')), ButtonSegment(value: 'polygon', icon: Icon(Icons.pentagon_outlined), label: Text('Vùng'))],
          selected: {geom},
          onSelectionChanged: (v) => _mut(() => [geom = v.first, verts.clear(), trackLog.clear(), edits.clear(), sel = null, editMode = '', revises = null, usedMap = false]),
        ),
        const SizedBox(height: 10),
        if (geom == 'point')
          LocationField(value: fix, onChanged: (f) => _mut(() => fix = f))
        else ...[
          ClipRRect(
            borderRadius: BorderRadius.circular(14),
            child: SizedBox(
              height: 260,
              child: NetworkMap(
                options: MapOptions(initialCenter: verts.isNotEmpty ? verts.first : start, initialZoom: a?['lat'] != null || verts.isNotEmpty ? 15 : 10, onTap: (_, p) => _mapTap(p)),
                children: [
                  MapTileLayer(urlTemplate: bms.isEmpty ? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' : bms.first['url'] as String),
                  if (geom == 'polygon' && verts.length > 2) PolygonLayer(polygons: [Polygon(points: verts, color: AppColors.leaf.withValues(alpha: .3), borderColor: AppColors.yellow, borderStrokeWidth: 2)]),
                  if (verts.length > 1) PolylineLayer(polylines: [Polyline(points: verts, color: AppColors.yellow, strokeWidth: 3)]),
                  // ranh gốc của vùng nghi vấn (nét xanh) để đối chiếu khi đo lại
                  if (_sourceGeometry != null) PolylineLayer(polylines: [for (final r in ringsOf(_sourceGeometry!).take(1)) Polyline(points: [for (final c in r) LatLng(c[1], c[0])], color: AppColors.blue.withValues(alpha: .8), strokeWidth: 2)]),
                  // đỉnh: vùng chạm 28 px; đỉnh đang chọn tô cam
                  MarkerLayer(markers: [
                    for (var i = 0; i < verts.length; i++)
                      Marker(
                        point: verts[i],
                        width: 28,
                        height: 28,
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: track != null ? null : () => setState(() => [sel = sel == i ? null : i, editMode = '']),
                          child: Center(child: Container(width: sel == i ? 18 : 12, height: sel == i ? 18 : 12, decoration: BoxDecoration(color: sel == i ? AppColors.orange : Colors.white, shape: BoxShape.circle, border: Border.all(color: sel == i ? Colors.white : AppColors.orange, width: 2)))),
                        ),
                      ),
                  ]),
                ],
              ),
            ),
          ),
          const SizedBox(height: 6),
          Row(children: [
            Expanded(
              child: Text(
                '${sel == null ? (track != null ? 'Đang ghi vết GPS – đi dọc ranh' : 'Chạm bản đồ để thêm đỉnh, chạm một đỉnh để chỉnh') : editMode == 'move' ? 'Chạm vị trí mới cho đỉnh ${sel! + 1}' : editMode == 'insert' ? 'Chạm vị trí đỉnh mới (chèn sau đỉnh ${sel! + 1})' : 'Đỉnh ${sel! + 1}/${verts.length} đang chọn'}'
                ' · $metric${worstAccuracy != null ? ' · GPS kém nhất ±${worstAccuracy!.round()} m' : ''}${skippedPoor > 0 ? ' · bỏ $skippedPoor điểm GPS sai số > ${_poorGps.round()} m' : ''}',
                style: const TextStyle(fontSize: 12, color: AppColors.muted),
              ),
            ),
            IconButton(tooltip: 'Xoá đỉnh cuối', onPressed: verts.isEmpty || track != null ? null : () => _mut(() => [verts.removeLast(), sel = null, _log('undo')]), icon: const Icon(Icons.undo)),
          ]),
          if (sel != null && track == null)
            Wrap(spacing: 6, runSpacing: 2, children: [
              ActionChip(avatar: const Icon(Icons.open_with, size: 16), label: const Text('Dời (chạm bản đồ)'), onPressed: () => setState(() => editMode = 'move')),
              ActionChip(avatar: const Icon(Icons.my_location, size: 16), label: const Text('Dời tới vị trí GPS'), onPressed: _vertexToGps),
              ActionChip(avatar: const Icon(Icons.add_location_alt_outlined, size: 16), label: const Text('Chèn đỉnh sau'), onPressed: () => setState(() => editMode = 'insert')),
              ActionChip(avatar: const Icon(Icons.delete_outline, size: 16), label: const Text('Xoá đỉnh'), onPressed: () => _mut(() { final i = sel!; verts.removeAt(i); _log('delete', i); sel = null; editMode = ''; })),
              ActionChip(label: const Text('Bỏ chọn'), onPressed: () => setState(() => [sel = null, editMode = ''])),
            ]),
          Wrap(spacing: 8, runSpacing: 4, children: [
            OutlinedButton.icon(onPressed: _toggleTrack, icon: Icon(track == null ? Icons.directions_walk : Icons.stop_circle_outlined), label: Text(track == null ? (trackLog.isEmpty ? 'Đi bộ ghi theo GPS' : 'Ghi GPS tiếp') : 'Dừng ghi GPS')),
            if (track == null && sel == null) OutlinedButton.icon(onPressed: _vertexToGps, icon: const Icon(Icons.my_location), label: const Text('Thêm đỉnh tại GPS')),
            if (track == null && _sourceGeometry != null && geom == 'polygon')
              OutlinedButton.icon(onPressed: _loadSourceGeometry, icon: const Icon(Icons.edit_location_alt_outlined), label: Text(revises == null ? 'Chỉnh từ ranh vùng nghi vấn' : 'Nạp lại ranh gốc')),
          ]),
          if (revises != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: NoticeBox('Đang đo lại ranh ${revises!['kind'] == 'zone' ? 'vùng khoanh' : 'vùng biến động'} ${revises!['code']}${revises!['original_area_ha'] != null ? ' (ranh gốc ${revises!['original_area_ha']} ha, nét xanh)' : ''}. Ranh mới chỉ thay ranh cũ sau khi kết quả được duyệt và cán bộ chuyên môn áp dụng trên web.'),
            ),
        ],
        const SizedBox(height: 14),
        DropdownButtonFormField<String>(
          initialValue: forestType,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Loại rừng / hiện trạng *'),
          items: [for (final e in types.entries) DropdownMenuItem(value: e.key, child: Text(e.value.toString()))],
          onChanged: (v) => _mut(() => forestType = v),
        ),
        const SizedBox(height: 10),
        SegmentedButton<String>(segments: const [ButtonSegment(value: 'dry', label: Text('Mùa khô')), ButtonSegment(value: 'wet', label: Text('Mùa mưa'))], selected: {season}, onSelectionChanged: (v) => _mut(() => season = v.first)),
        const SizedBox(height: 10),
        DropdownButtonFormField<String>(
          initialValue: leaf,
          decoration: const InputDecoration(labelText: 'Trạng thái tán lá'),
          items: const [
            DropdownMenuItem(value: 'full', child: Text('Đủ lá')),
            DropdownMenuItem(value: 'partial', child: Text('Rụng một phần')),
            DropdownMenuItem(value: 'leafless', child: Text('Rụng hết lá')),
            DropdownMenuItem(value: 'unknown', child: Text('Không xác định')),
          ],
          onChanged: (v) => _mut(() => leaf = v!),
        ),
        if (_khop && season == 'dry') ...[
          const SizedBox(height: 10),
          const NoticeBox('Rừng khộp mùa khô: rụng lá là tự nhiên. Ghi nhận trạng thái lá và nguyên nhân; không kết luận mất rừng từ một lần khảo sát mùa khô – hệ thống sẽ ghi chú cần khảo sát lại mùa mưa.', warn: true),
        ],
        const SizedBox(height: 10),
        Row(children: [const Text('Độ che phủ tán'), Expanded(child: Slider(value: canopy, max: 100, divisions: 20, label: '${canopy.round()}%', onChanged: (v) => _mut(() => canopy = v))), Text('${canopy.round()}%')]),
        DropdownButtonFormField<String>(
          initialValue: cause,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Nguyên nhân biến động (nếu có)'),
          items: [const DropdownMenuItem<String>(value: null, child: Text('Không có biến động')), for (final e in causes.entries) DropdownMenuItem(value: e.key, child: Text(e.value.toString()))],
          onChanged: (v) => _mut(() => cause = v),
        ),
        const SizedBox(height: 10),
        TextField(controller: notes, maxLines: 3, onChanged: (_) => _mut(() {}), decoration: const InputDecoration(labelText: 'Ghi chú', alignLabelWithHint: true)),
        const SizedBox(height: 12),
        const Text('Ảnh bằng chứng', style: TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        MediaPicker(items: media, fix: fix, max: 8, onChanged: (m) => setState(() => media = m)),
        const SizedBox(height: 12),
        const NoticeBox('Lưu tự động người khảo sát, thời gian, độ chính xác GPS và nhật ký đo (vết GPS, các lần dời/chèn/xoá đỉnh); mọi chỉnh sửa sau đều có lịch sử phiên bản. Bản đang làm tự lưu nháp trên máy; nộp khi mất mạng thì tự gửi khi có mạng. Kết quả chờ duyệt trước khi cập nhật hiện trạng.'),
        const SizedBox(height: 14),
        FilledButton.icon(onPressed: busy ? null : _submit, icon: busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2)) : const Icon(Icons.cloud_upload_outlined), label: const Text('Nộp khảo sát')),
      ]),
    );
  }
}
