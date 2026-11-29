import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter_map/flutter_map.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

/// Gói ngoại tuyến cho một khu vực thực địa: tải trước ô ảnh bản đồ (nền vệ tinh + lớp ảnh Sentinel-2) quanh vùng cần kiểm tra
/// vào đúng bộ nhớ đệm mà bản đồ đang dùng, để tới nơi không có sóng vẫn xem được bản đồ ở mức chi tiết.
/// Dữ liệu nghiệp vụ (nhiệm vụ, vùng nghi vấn, ranh xã) do các provider có bộ đệm tải – xem [prefetchFieldData] ở nơi gọi.
class OfflineArea {
  const OfflineArea({required this.west, required this.south, required this.east, required this.north});
  final double west, south, east, north;

  /// Khung bao quanh một điểm với bán kính [km].
  factory OfflineArea.around(double lat, double lon, {double km = 2}) {
    final dLat = km / 111.0, dLon = km / (111.0 * math.cos(lat * math.pi / 180));
    return OfflineArea(west: lon - dLon, south: lat - dLat, east: lon + dLon, north: lat + dLat);
  }

  /// Khung bao một hình GeoJSON (Polygon/MultiPolygon/LineString/Point), nới thêm [marginKm].
  static OfflineArea? ofGeometry(Map? geometry, {double marginKm = 1}) {
    if (geometry == null) return null;
    double? w, s, e, n;
    void walk(Object? c) {
      if (c is List && c.isNotEmpty && c.first is num) {
        final x = (c[0] as num).toDouble(), y = (c[1] as num).toDouble();
        w = w == null ? x : math.min(w!, x);
        e = e == null ? x : math.max(e!, x);
        s = s == null ? y : math.min(s!, y);
        n = n == null ? y : math.max(n!, y);
      } else if (c is List) {
        for (final x in c) {
          walk(x);
        }
      }
    }

    walk(geometry['coordinates']);
    if (w == null) return null;
    final dLat = marginKm / 111.0, dLon = marginKm / (111.0 * math.cos(((s! + n!) / 2) * math.pi / 180));
    return OfflineArea(west: w! - dLon, south: s! - dLat, east: e! + dLon, north: n! + dLat);
  }

  OfflineArea union(OfflineArea o) => OfflineArea(west: math.min(west, o.west), south: math.min(south, o.south), east: math.max(east, o.east), north: math.max(north, o.north));
  List<double> toJson() => [west, south, east, north];
}

/// Toạ độ ô ảnh XYZ (Web Mercator) của một điểm.
({int x, int y}) tileOf(double lat, double lon, int z) {
  final n = 1 << z;
  final x = ((lon + 180) / 360 * n).floor().clamp(0, n - 1);
  final r = lat * math.pi / 180;
  final y = ((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n).floor().clamp(0, n - 1);
  return (x: x, y: y);
}

/// Danh sách (z, x, y) phủ [area] từ [minZoom] tới [maxZoom]; bỏ dần mức phóng cao nhất cho tới khi không quá [maxTiles].
List<({int z, int x, int y})> tilesFor(OfflineArea area, {int minZoom = 11, int maxZoom = 16, int maxTiles = 900}) {
  var top = maxZoom;
  while (true) {
    final out = <({int z, int x, int y})>[];
    for (var z = minZoom; z <= top; z++) {
      final a = tileOf(area.north, area.west, z), b = tileOf(area.south, area.east, z);
      for (var x = a.x; x <= b.x; x++) {
        for (var y = a.y; y <= b.y; y++) {
          out.add((z: z, x: x, y: y));
        }
      }
    }
    if (out.length <= maxTiles || top <= minZoom) return out.length <= maxTiles ? out : out.sublist(0, maxTiles);
    top--;
  }
}

class OfflinePackResult {
  OfflinePackResult({this.supported = true});
  final bool supported;
  String? lastError;
  int total = 0, saved = 0, already = 0, missing = 0, failed = 0, bytes = 0, maxZoom = 0;
  bool get complete => supported && failed == 0;
  String get summary => !supported
      ? 'Thiết bị này không hỗ trợ lưu bản đồ ngoại tuyến.'
      : '${saved + already}/$total ô ảnh sẵn sàng (mức phóng tới $maxZoom, ${(bytes / 1048576).toStringAsFixed(1)} MB mới tải)${failed > 0 ? ' · $failed ô lỗi mạng – thử lại khi sóng tốt hơn' : ''}';
}

/// Một nguồn ô ảnh cần tải: [template] là URL tuyệt đối có {z} {x} {y} đúng như TileLayer dùng (để trùng khoá bộ đệm).
class OfflineSource {
  const OfflineSource(this.template, {this.headers = const {}, this.maxNativeZoom = 19, this.optional = false});
  final String template;
  final Map<String, String> headers;
  final int maxNativeZoom;

  /// Lớp phủ (ví dụ ảnh Sentinel-2): ô ngoài vùng dữ liệu trả 404 – không tính là lỗi.
  final bool optional;
}

/// Siêu dữ liệu bộ đệm từ tiêu đề HTTP; máy chủ thiếu tiêu đề (Date, Cache-Control…) thì coi ô còn mới 7 ngày –
/// khi mất mạng bản đồ vẫn dùng ô đã lưu dù đã quá hạn.
CachedMapTileMetadata _metadata(Map<String, String> headers) {
  try {
    return CachedMapTileMetadata.fromHttpHeaders(headers);
  } catch (_) {
    return CachedMapTileMetadata(staleAt: DateTime.timestamp().add(const Duration(days: 7)), lastModified: null, etag: headers['etag']);
  }
}

/// Tải ô ảnh của [sources] phủ [area] vào bộ đệm dùng chung của flutter_map. An toàn khi gọi lại: ô còn mới được bỏ qua.
Future<OfflinePackResult> downloadTiles(
  OfflineArea area,
  List<OfflineSource> sources, {
  int minZoom = 11,
  int maxZoom = 16,
  int maxTiles = 900,
  void Function(int done, int total)? onProgress,
  http.Client? client,
  MapCachingProvider? cache,
}) async {
  final store = cache ?? BuiltInMapCachingProvider.getOrCreateInstance();
  if (!store.isSupported) return OfflinePackResult(supported: false);
  final result = OfflinePackResult();
  final c = client ?? http.Client();
  try {
    final jobs = <(OfflineSource, String, int)>[];
    for (final s in sources) {
      for (final t in tilesFor(area, minZoom: minZoom, maxZoom: math.min(maxZoom, s.maxNativeZoom), maxTiles: maxTiles)) {
        jobs.add((s, s.template.replaceAll('{z}', '${t.z}').replaceAll('{x}', '${t.x}').replaceAll('{y}', '${t.y}'), t.z));
      }
    }
    result.total = jobs.length;
    var done = 0;
    Future<void> one((OfflineSource, String, int) job) async {
      final (src, url, z) = job;
      try {
        final cached = await store.getTile(url);
        if (cached != null && !cached.metadata.isStale) {
          result.already++;
        } else {
          final r = await c.get(Uri.parse(url), headers: src.headers).timeout(const Duration(seconds: 25));
          if (r.statusCode == 200 && r.bodyBytes.isNotEmpty) {
            await store.putTile(url: url, metadata: _metadata(r.headers), bytes: r.bodyBytes);
            result.saved++;
            result.bytes += r.bodyBytes.length;
          } else if (src.optional && (r.statusCode == 404 || r.statusCode == 204)) {
            result.missing++;
            result.total--;
          } else {
            result.failed++;
          }
        }
        if (z > result.maxZoom) result.maxZoom = z;
      } catch (e) {
        result.failed++;
        result.lastError = '$e';
      }
      onProgress?.call(++done, jobs.length);
    }

    // 6 yêu cầu song song: đủ nhanh mà không làm nghẽn mạng di động yếu
    for (var i = 0; i < jobs.length; i += 6) {
      await Future.wait(jobs.sublist(i, math.min(i + 6, jobs.length)).map(one));
    }
  } finally {
    if (client == null) c.close();
  }
  return result;
}

/// Sổ ghi các khu vực đã tải (hiện ở màn Đồng bộ ngoại tuyến): tên, thời điểm, số ô, khung toạ độ.
class OfflinePackLog {
  static const _key = 'offline_packs';
  static List<Map<String, dynamic>> read(SharedPreferences prefs) {
    try {
      return [for (final e in (jsonDecode(prefs.getString(_key) ?? '[]') as List)) (e as Map).cast<String, dynamic>()];
    } catch (_) {
      return [];
    }
  }

  static Future<void> add(SharedPreferences prefs, {required String id, required String title, required OfflineArea area, required OfflinePackResult result}) async {
    final list = read(prefs)..removeWhere((e) => e['id'] == id);
    list.insert(0, {'id': id, 'title': title, 'at': DateTime.now().toIso8601String(), 'tiles': result.saved + result.already, 'failed': result.failed, 'max_zoom': result.maxZoom, 'bbox': area.toJson()});
    await prefs.setString(_key, jsonEncode(list.take(40).toList()));
  }

  static Future<void> remove(SharedPreferences prefs, String id) async {
    final list = read(prefs)..removeWhere((e) => e['id'] == id);
    await prefs.setString(_key, jsonEncode(list));
  }
}
