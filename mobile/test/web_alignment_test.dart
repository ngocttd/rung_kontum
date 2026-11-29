// Các điểm ứng dụng phải khớp với web quản trị: kỳ phân tích, địa bàn nhiều xã, thông báo chủ rừng, tra thuộc tính lô rừng.
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:kontum_mobilegis/core/format.dart';
import 'package:kontum_mobilegis/core/notify_open.dart';
import 'package:kontum_mobilegis/core/session.dart';
import 'package:kontum_mobilegis/features/map/custom_layer.dart';
import 'package:latlong2/latlong.dart';

void main() {
  test('kỳ phân tích hiển thị dạng tháng/năm như trên web', () {
    expect(fmtWindow('2026-07..09 so với cùng kỳ 2024–2025'), '07–09/2026 so với cùng kỳ 2024–2025');
    expect(fmtWindow('2026-07..09 so với cùng kỳ 2024–2025', short: true), '07–09/2026');
    expect(fmtWindow('PT-0003'), 'PT-0003'); // chuỗi khác dạng giữ nguyên
    expect(fmtWindow(null), '');
  });

  test('địa bàn phụ trách nhiều xã (mã cách nhau dấu phẩy) hiện tên xã, không hiện mã', () {
    const s = SessionState(bootstrap: {
      'communes': [
        {'code': '23344', 'name': 'Xã Đăk Plô'},
        {'code': '23284', 'name': 'Phường Đăk Cấm'},
        {'code': '1', 'name': 'A'},
        {'code': '2', 'name': 'B'},
      ],
    });
    expect(s.communeName('23344'), 'Xã Đăk Plô');
    expect(s.communeName('23344,23284'), 'Xã Đăk Plô, Phường Đăk Cấm');
    expect(s.communeName('23344, 23284,1,2'), 'Xã Đăk Plô, Phường Đăk Cấm, A và 1 xã, phường khác');
    expect(s.communeName(null), '—');
  });

  test('chạm bản đồ tìm đúng lô rừng chứa điểm chạm', () {
    customFeatures['c-1'] = [
      {'type': 'Feature', 'properties': {'lo': 'l1'}, 'geometry': {'type': 'Polygon', 'coordinates': [[[107.9, 14.3], [107.91, 14.3], [107.91, 14.31], [107.9, 14.31], [107.9, 14.3]]]}},
      {'type': 'Feature', 'properties': {'ten': 'chòi canh'}, 'geometry': {'type': 'Point', 'coordinates': [108.0, 14.5]}},
    ];
    addTearDown(() => customFeatures.remove('c-1'));
    expect(hitCustomFeature(['c-1'], const LatLng(14.305, 107.905), 14)?.feature['properties'], {'lo': 'l1'});
    expect(hitCustomFeature(['c-1'], const LatLng(14.50001, 108.00001), 14)?.feature['properties'], {'ten': 'chòi canh'});
    expect(hitCustomFeature(['c-1'], const LatLng(14.4, 107.95), 14), isNull);
    expect(hitCustomFeature(['c-khac'], const LatLng(14.305, 107.905), 14), isNull); // lớp không bật
  });

  testWidgets('thông báo chủ rừng (screen=link) không mở nhầm màn tra cứu phản ánh', (t) async {
    final router = GoRouter(routes: [
      GoRoute(path: '/', builder: (_, _) => Scaffold(body: Consumer(builder: (c, ref, _) => TextButton(onPressed: () => openNotificationLink(c, ref, {'screen': 'link', 'url': 'khong-hop-le', 'code': 'TB-2026-0001'}), child: const Text('chạm'))))),
      GoRoute(path: '/reports', builder: (_, s) => Text('report:${s.uri.queryParameters['ma']}')),
      GoRoute(path: '/notifications', builder: (_, _) => const Text('notifications')),
    ]);
    await t.pumpWidget(ProviderScope(child: MaterialApp.router(routerConfig: router)));
    await t.tap(find.text('chạm'));
    await t.pumpAndSettle();
    expect(find.textContaining('report:'), findsNothing);
    expect(find.text('notifications'), findsOneWidget); // liên kết hỏng → về danh sách thông báo, có báo lỗi
  });
}
