// Đi thực địa vùng không có sóng: tải trước ô ảnh bản đồ, đo lại/chỉnh ranh vùng nghi vấn, lưu nháp và nhật ký đo.
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kontum_mobilegis/core/offline_pack.dart';
import 'package:kontum_mobilegis/core/outbox.dart';
import 'package:kontum_mobilegis/core/session.dart';
import 'package:kontum_mobilegis/features/field/offline_field.dart';
import 'package:kontum_mobilegis/features/field/survey_page.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'responsive_test.dart' show TestOutbox, TestSession;

/// Bộ đệm ô ảnh trong bộ nhớ thay cho bộ đệm trên đĩa của flutter_map.
class _MemCache implements MapCachingProvider {
  final tiles = <String, CachedMapTile>{};
  @override
  bool get isSupported => true;
  @override
  Future<CachedMapTile?> getTile(String url) async => tiles[url];
  @override
  Future<void> putTile({required String url, required CachedMapTileMetadata metadata, Uint8List? bytes}) async {
    tiles[url] = (bytes: bytes ?? tiles[url]!.bytes, metadata: metadata);
  }
}

const _zone = {
  'type': 'Polygon',
  'coordinates': [
    [[107.900, 14.300], [107.904, 14.300], [107.904, 14.303], [107.900, 14.303], [107.900, 14.300]]
  ],
};

void main() {
  test('khung tải và ô ảnh: phủ đúng vùng, không vượt giới hạn', () {
    final a = OfflineArea.ofGeometry(_zone, marginKm: 1)!;
    expect(a.west < 107.900 && a.east > 107.904 && a.south < 14.300 && a.north > 14.303, isTrue);
    final t = tileOf(14.3015, 107.902, 14);
    expect([t.x, t.y], [13102, 7534]); // ô chứa tâm vùng ở mức phóng 14
    final tiles = tilesFor(a, minZoom: 11, maxZoom: 16, maxTiles: 900);
    expect(tiles.any((x) => x.z == 14 && x.x == t.x && x.y == t.y), isTrue);
    expect(tiles.length <= 900, isTrue);
    expect(tilesFor(a, minZoom: 11, maxZoom: 18, maxTiles: 40).length <= 40, isTrue); // vùng lớn: tự bỏ mức phóng cao
    expect(areaOfTask({'lat': 14.3, 'lon': 107.9})!.north > 14.3, isTrue);
    expect(areaOfTask({'zone': {'geometry': _zone}})!.west < 107.9, isTrue);
    expect(areaOfTask({}), isNull);
  });

  test('tải ô ảnh vào bộ đệm: lưu, bỏ qua ô đã có, 404 của lớp phủ không tính lỗi, lỗi mạng được đếm', () async {
    final cache = _MemCache();
    var calls = 0;
    final b11 = tileOf(14.3015, 107.902, 11);
    final bad = '/11/${b11.x}/${b11.y}.png'; // ô này luôn lỗi mạng
    final client = MockClient((req) async {
      calls++;
      if (req.url.host == 's2.test') return http.Response('', 404);
      if (req.url.path.endsWith(bad)) throw http.ClientException('mất mạng');
      return http.Response.bytes(Uint8List.fromList([1, 2, 3, 4]), 200, headers: {'cache-control': 'max-age=86400'});
    });
    final area = OfflineArea.around(14.3015, 107.902, km: .3);
    final sources = [const OfflineSource('https://base.test/{z}/{x}/{y}.png'), const OfflineSource('https://s2.test/{z}/{x}/{y}.webp', maxNativeZoom: 14, optional: true)];
    final r1 = await downloadTiles(area, sources, minZoom: 11, maxZoom: 15, client: client, cache: cache);
    expect(r1.supported, isTrue, reason: '${r1.lastError}');
    expect(r1.saved, greaterThan(3));
    expect(r1.failed, 1); // đúng một ô bị lỗi mạng
    expect(r1.missing, greaterThan(0)); // ô lớp phủ ngoài vùng dữ liệu
    expect(r1.saved + r1.failed, r1.total);
    expect(cache.tiles.keys.every((u) => u.startsWith('https://base.test/')), isTrue);
    final before = calls;
    final r2 = await downloadTiles(area, [sources.first], minZoom: 11, maxZoom: 15, client: client, cache: cache);
    expect(r2.already, r1.saved); // ô còn mới không tải lại
    expect(calls - before, 1); // chỉ thử lại ô đã lỗi
  });

  test('sổ khu vực đã tải: ghi, đọc, thay bản cũ cùng nhiệm vụ', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final r = OfflinePackResult()
      ..saved = 12
      ..maxZoom = 16;
    await OfflinePackLog.add(prefs, id: 'a1', title: 'NV-1', area: OfflineArea.around(14.3, 107.9), result: r);
    await OfflinePackLog.add(prefs, id: 'a1', title: 'NV-1', area: OfflineArea.around(14.3, 107.9), result: r..already = 3);
    final list = OfflinePackLog.read(prefs);
    expect(list.length, 1);
    expect(list.first['tiles'], 15);
    await OfflinePackLog.remove(prefs, 'a1');
    expect(OfflinePackLog.read(prefs), isEmpty);
  });

  testWidgets('đo lại ranh vùng khoanh: nạp ranh gốc, xoá một đỉnh, tự lưu nháp và khôi phục', (t) async {
    t.view.physicalSize = const Size(900, 2400);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    const task = {'id': 'a1', 'code': 'NV-2026-0001', 'kind': 'survey', 'lat': 14.3015, 'lon': 107.902, 'zone': {'id': 'z1', 'code': 'KV-2026-0007', 'area_ha': 14.3, 'geometry': _zone}};
    Widget app() => ProviderScope(
          overrides: [prefsProvider.overrideWithValue(prefs), sessionProvider.overrideWith(TestSession.new), outboxProvider.overrideWith(TestOutbox.new)],
          child: const MaterialApp(home: SurveyPage(assignment: task)),
        );
    await t.pumpWidget(app());
    await t.tap(find.text('Vùng'));
    await t.pump();
    await t.tap(find.text('Chỉnh từ ranh vùng nghi vấn'));
    await t.pump();
    expect(find.textContaining('Đang đo lại ranh vùng khoanh KV-2026-0007'), findsOneWidget);
    expect(find.textContaining('14.3 ha'), findsOneWidget);
    await t.pump(const Duration(milliseconds: 1200)); // hết thời gian gộp → nháp được ghi
    var d = jsonDecode(prefs.getString('survey_draft:a1')!) as Map;
    expect((d['verts'] as List).length, 4); // đỉnh khép vòng bị bỏ
    expect((d['revises'] as Map)['code'], 'KV-2026-0007');
    expect(((d['edits'] as List).first as Map)['op'], 'load_source');

    // mở lại màn hình (như sau khi tắt ứng dụng): nháp được khôi phục
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(app());
    await t.pump();
    expect(find.textContaining('Đã khôi phục bản đang làm dở'), findsOneWidget);
    expect(find.textContaining('Đang đo lại ranh vùng khoanh KV-2026-0007'), findsOneWidget);
    await t.tap(find.text('Làm lại từ đầu'));
    await t.pump();
    expect(prefs.getString('survey_draft:a1'), isNull);
    expect(find.textContaining('Đã khôi phục bản đang làm dở'), findsNothing);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 2));
  });
}
