import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/data.dart';
import '../../core/format.dart';
import '../../core/offline_pack.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';

/// Khung cần tải của một nhiệm vụ: quanh ranh vùng khoanh / vùng biến động (nới 1 km) hoặc quanh điểm nhiệm vụ (2 km).
OfflineArea? areaOfTask(Map task) {
  final zone = (task['zone'] as Map?)?['geometry'] as Map?;
  final target = (task['target'] as Map?)?['geometry'] as Map?;
  final byGeom = OfflineArea.ofGeometry(zone ?? target);
  if (byGeom != null) return byGeom;
  if (task['lat'] == null) return null;
  return OfflineArea.around((task['lat'] as num).toDouble(), (task['lon'] as num).toDouble());
}

/// Tải trước mọi thứ cần cho [tasks] khi đi vào vùng không có sóng:
/// (1) dữ liệu: chi tiết từng nhiệm vụ (đối tượng, ranh vùng), danh sách nhiệm vụ, vùng biến động nghi vấn, ranh xã/tỉnh, danh mục lớp;
/// (2) bản đồ: ô ảnh nền vệ tinh và lớp ảnh Sentinel-2 mới nhất quanh từng nhiệm vụ, tới mức phóng 16.
/// Trả về tóm tắt để hiện cho người dùng; ghi vào sổ “Khu vực đã tải”.
Future<String> prepareFieldOffline(WidgetRef ref, List<Map<String, dynamic>> tasks, {void Function(String)? onStatus}) async {
  final s = ref.read(sessionProvider);
  final api = ref.read(apiProvider);
  final prefs = ref.read(prefsProvider);
  var dataOk = 0, dataFail = 0;
  Future<void> data(Future<Object?> Function() f) async {
    try {
      await f();
      dataOk++;
    } catch (_) {
      dataFail++;
    }
  }

  onStatus?.call('Đang tải dữ liệu nhiệm vụ…');
  await data(() => ref.refresh(assignmentsProvider.future));
  await data(() => ref.refresh(candidatesProvider.future));
  await data(() => ref.read(communesGeoProvider.future));
  await data(() => ref.read(provinceGeoProvider.future));
  Map<String, dynamic>? layers;
  await data(() async => layers = (await ref.refresh(layersProvider.future)).data);
  final detailed = <Map<String, dynamic>>[];
  for (final t in tasks) {
    await data(() async => detailed.add((await ref.refresh(assignmentProvider(t['id'].toString()).future)).data));
  }

  // nguồn ô ảnh: nền vệ tinh (mục đầu của danh sách nền) + ảnh Sentinel-2 mới nhất nếu có ô ảnh
  final bms = ((s.map['basemaps'] as List?) ?? const []).cast<Map>();
  final sources = <OfflineSource>[if (bms.isNotEmpty) OfflineSource(bms.first['url'] as String)];
  for (final r in ((layers?['raster'] as List?) ?? const []).cast<Map>()) {
    if (r['id'] == 's2-latest' && r['tiles'] != null) {
      sources.add(OfflineSource(api.url(r['tiles']['url'] as String), headers: api.authHeaders, maxNativeZoom: (r['tiles']['maxzoom'] as num?)?.toInt() ?? 14, optional: true));
    }
  }
  var tiles = 0, failed = 0, areas = 0;
  var supported = true;
  final list = detailed.isEmpty ? tasks : detailed;
  for (var i = 0; i < list.length; i++) {
    final t = list[i];
    final area = areaOfTask(t);
    if (area == null || sources.isEmpty) continue;
    onStatus?.call('Đang tải bản đồ ${i + 1}/${list.length}: ${t['code'] ?? ''}…');
    final r = await downloadTiles(area, sources, onProgress: (d, n) {
      if (d % 20 == 0 || d == n) onStatus?.call('Bản đồ ${i + 1}/${list.length} (${t['code'] ?? ''}): $d/$n ô ảnh');
    });
    if (!r.supported) {
      supported = false;
      break;
    }
    tiles += r.saved + r.already;
    failed += r.failed;
    areas++;
    await OfflinePackLog.add(prefs, id: t['id'].toString(), title: '${t['code'] ?? ''} – ${t['title'] ?? ''}', area: area, result: r);
  }
  final dataMsg = 'Dữ liệu: $dataOk mục đã lưu${dataFail > 0 ? ', $dataFail mục lỗi' : ''}.';
  if (!supported) return '$dataMsg Thiết bị này không hỗ trợ lưu ô ảnh bản đồ ngoại tuyến (chỉ có trên ứng dụng Android/iOS).';
  return '$dataMsg Bản đồ: $areas khu vực, $tiles ô ảnh sẵn sàng${failed > 0 ? ', $failed ô lỗi mạng (bấm tải lại khi sóng tốt hơn)' : ''}.';
}

/// Nút “Tải về để dùng ngoại tuyến” cho một hoặc nhiều nhiệm vụ, kèm dòng tiến độ.
class OfflinePrepareButton extends ConsumerStatefulWidget {
  const OfflinePrepareButton({super.key, required this.tasks, this.label = 'Tải về để dùng khi mất mạng', this.filled = false, this.onDone});
  final List<Map<String, dynamic>> tasks;
  final String label;
  final bool filled;
  final VoidCallback? onDone;
  @override
  ConsumerState<OfflinePrepareButton> createState() => _OfflinePrepareButtonState();
}

class _OfflinePrepareButtonState extends ConsumerState<OfflinePrepareButton> {
  bool busy = false;
  String? status;

  Future<void> _run() async {
    setState(() => [busy = true, status = 'Bắt đầu…']);
    final msg = await prepareFieldOffline(ref, widget.tasks, onStatus: (m) {
      if (mounted) setState(() => status = m);
    });
    if (!mounted) return;
    setState(() => [busy = false, status = msg]);
    widget.onDone?.call();
  }

  @override
  Widget build(BuildContext context) {
    final icon = busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.download_for_offline_outlined);
    final onPressed = busy || widget.tasks.isEmpty ? null : _run;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      widget.filled ? FilledButton.icon(onPressed: onPressed, icon: icon, label: Text(widget.label)) : OutlinedButton.icon(onPressed: onPressed, icon: icon, label: Text(widget.label)),
      if (status != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(status!, style: const TextStyle(fontSize: 12, color: AppColors.muted))),
    ]);
  }
}

/// Sổ “Khu vực đã tải để dùng ngoại tuyến” (màn Đồng bộ).
class OfflinePackList extends ConsumerStatefulWidget {
  const OfflinePackList({super.key});
  @override
  ConsumerState<OfflinePackList> createState() => _OfflinePackListState();
}

class _OfflinePackListState extends ConsumerState<OfflinePackList> {
  @override
  Widget build(BuildContext context) {
    final prefs = ref.read(prefsProvider);
    final packs = OfflinePackLog.read(prefs);
    final open = [
      for (final t in ((ref.watch(assignmentsProvider).asData?.value.data['items'] as List?) ?? const []).cast<Map>())
        if (['assigned', 'accepted', 'in_progress', 'returned'].contains(t['status'])) t.cast<String, dynamic>(),
    ];
    return SectionCard(
      title: 'Bản đồ và dữ liệu ngoại tuyến',
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const SourceNote('Trước khi vào vùng không có sóng: tải trước nhiệm vụ, ranh vùng nghi vấn và ô ảnh bản đồ (nền vệ tinh, ảnh Sentinel-2) quanh từng nhiệm vụ. Kết quả đo, khảo sát, xác minh làm khi mất mạng nằm trong hàng đợi bên dưới và tự gửi khi có mạng.'),
        const SizedBox(height: 6),
        OfflinePrepareButton(tasks: open, filled: true, label: open.isEmpty ? 'Không có nhiệm vụ đang mở để tải' : 'Tải cho ${open.length} nhiệm vụ đang mở', onDone: () => setState(() {})),
        if (packs.isNotEmpty) ...[
          const SizedBox(height: 8),
          const Text('Khu vực đã tải', style: TextStyle(fontWeight: FontWeight.w700)),
          for (final p in packs)
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: Icon((p['failed'] ?? 0) == 0 ? Icons.offline_pin_outlined : Icons.warning_amber_outlined, color: (p['failed'] ?? 0) == 0 ? AppColors.forest : AppColors.orange),
              title: Text(p['title'].toString(), maxLines: 2, overflow: TextOverflow.ellipsis),
              subtitle: Text('${p['tiles']} ô ảnh, tới mức phóng ${p['max_zoom']}${(p['failed'] ?? 0) > 0 ? ' · ${p['failed']} ô lỗi' : ''} · ${fmtDateTime(DateTime.parse(p['at'] as String).toUtc().toIso8601String())}'),
              trailing: IconButton(tooltip: 'Bỏ khỏi danh sách', icon: const Icon(Icons.close, size: 18), onPressed: () async {
                await OfflinePackLog.remove(prefs, p['id'].toString());
                if (mounted) setState(() {});
              }),
            ),
        ],
      ]),
    );
  }
}
