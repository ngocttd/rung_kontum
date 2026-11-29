import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';

import '../features/map/object_page.dart';
import 'app_update.dart';
import 'data.dart';

/// Mở đúng màn hình chi tiết của một thông báo (chạm trên khay hệ thống – FCM hoặc thông báo cục bộ –
/// và chạm trong danh sách Thông báo). `link` = trường `data` máy chủ gửi kèm (src/services/notifier.js):
///  - screen=hotspot (id, lat, lon): trang chi tiết điểm nóng/điểm cháy;
///  - screen=report (code): hồ sơ phản ánh;
///  - screen=task (id | code): nhiệm vụ hiện trường;
///  - screen=link (url): thông báo của kiểm lâm gửi chủ rừng – mở trang xem vị trí và phản hồi;
///  - screen=fire (commune): tab Cảnh báo; screen=notifications hoặc không rõ: danh sách Thông báo.
Future<void> openNotificationLink(BuildContext context, WidgetRef ref, Map link, {bool fromList = false}) async {
  if (link['type'] == 'app_update') { await openUpdate(link); return; }
  final screen = link['screen']?.toString();
  final router = GoRouter.of(context);
  switch (screen) {
    case 'task':
      final id = link['id']?.toString();
      id != null && id.isNotEmpty ? router.push('/tasks/$id') : router.push('/tasks');
      return;
    case 'report':
      router.push('/reports?ma=${link['code'] ?? ''}');
      return;
    case 'hotspot':
      final id = link['id']?.toString();
      Map<String, dynamic>? props;
      LatLng? pt;
      try {
        ref.invalidate(hotspotsProvider); // lấy trạng thái mới nhất (vừa xác minh)
        final g = (await ref.read(hotspotsProvider.future)).data;
        for (final f in ((g['features'] as List?) ?? const []).cast<Map>()) {
          final p = (f['properties'] as Map).cast<String, dynamic>();
          if (p['id']?.toString() != id) continue;
          final c = (f['geometry'] as Map)['coordinates'] as List;
          props = p;
          pt = LatLng((c[1] as num).toDouble(), (c[0] as num).toDouble());
          break;
        }
      } catch (_) {/* ngoại tuyến → dùng toạ độ gửi kèm thông báo */}
      final lat = double.tryParse('${link['lat']}');
      final lon = double.tryParse('${link['lon']}');
      if (props == null && lat != null && lon != null) {
        pt = LatLng(lat, lon);
        props = {'id': id, 'statusLabel': 'Xem trạng thái mới nhất ở tab Cảnh báo', 'commune': link['commune']};
      }
      if (props != null && pt != null && context.mounted) {
        router.push('/object', extra: ObjectRef(kind: 'hotspot', id: id ?? '', props: props, point: pt));
      } else {
        router.go('/fire');
      }
      return;
    case 'fire':
      router.go('/fire');
      return;
    case 'link':
      final uri = Uri.tryParse('${link['url'] ?? ''}');
      var opened = false;
      if (uri != null && (uri.scheme == 'https' || uri.scheme == 'http') && uri.host.isNotEmpty) {
        try {
          opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
        } catch (_) {/* không có trình duyệt */}
      }
      if (!opened && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Chưa mở được liên kết của thông báo. Kiểm tra kết nối rồi thử lại.')));
        if (!fromList) router.push('/notifications');
      }
      return;
    default:
      if (link['code'] != null) {
        router.push('/reports?ma=${link['code']}');
      } else if (!fromList) {
        router.push('/notifications');
      }
  }
}
