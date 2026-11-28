// Quy chế quản lý, vận hành, khai thác hệ thống (DỰ THẢO). Một nguồn nội dung duy nhất cho trang /quan-tri/quy-che và tệp Word
// (scripts/build_regulation_docx.cjs). Bảng phân quyền ở Phụ lục I KHÔNG viết tay: sinh từ PERMISSIONS trong src/middleware/security.js.
// Các giá trị trong ngoặc vuông […] là đề xuất/chỗ trống để đơn vị quyết định khi ban hành.

// Nhãn tiếng Việt của từng quyền, theo nhóm (thứ tự hiển thị ở Phụ lục I)
const PERMISSION_LABELS = [
  ['Chung', [
    ['dashboard.view', 'Vào trang quản trị, xem tổng quan, tra cứu, xuất báo cáo'],
    ['users.manage', 'Tạo, khoá/mở khoá tài khoản, gán vai trò và địa bàn, cấp lại mật khẩu'],
    ['audit.view', 'Xem nhật ký hệ thống'],
  ]],
  ['Dữ liệu', [
    ['data.manage', 'Nhập, sửa, xoá lớp dữ liệu, lô rừng, số liệu công bố, mẫu báo cáo, danh bạ chủ rừng'],
    ['maps.manage', 'Tải lên, xử lý, nắn chỉnh, gửi duyệt bản đồ ảnh và bản đồ PDF'],
    ['maps.publish', 'Duyệt xuất bản, trả về, thu hồi bản đồ'],
    ['docs.manage', 'Quản lý tài liệu, văn bản'],
    ['jobs.run', 'Chạy tác vụ cập nhật dữ liệu, phân tích; đổi lịch chạy tự động'],
    ['analysis.publish', 'Công bố kết quả phân tích ảnh (lớp ảnh, vùng nghi vấn chưa xác minh) ra bản đồ'],
  ]],
  ['Cảnh báo, xác minh', [
    ['alerts.manual', 'Nhập tin báo cháy (điểm cháy nhập tay)'],
    ['alerts.verify', 'Xác minh điểm nóng, vùng biến động; khoanh vùng; báo chủ rừng'],
    ['alerts.approve', 'Phê duyệt công bố cảnh báo nguy cơ cháy rừng'],
    ['tasks.assign', 'Giao nhiệm vụ hiện trường; báo chủ rừng'],
    ['field.verify', 'Nộp kết quả xác minh hiện trường (MobileGIS)'],
    ['field.survey', 'Khảo sát hiện trạng rừng tại hiện trường (MobileGIS)'],
    ['field.review', 'Duyệt hoặc trả lại kết quả xác minh, khảo sát'],
  ]],
  ['Phản ánh, tin tức', [
    ['reports.view', 'Xem hồ sơ phản ánh (kể cả thông tin người gửi)'],
    ['reports.manage', 'Cập nhật trạng thái, phân công, phản hồi, cho phép công khai phản ánh'],
    ['reports.own', 'Gửi phản ánh và theo dõi phản ánh của mình'],
    ['news.manage', 'Soạn, sửa tin tức; duyệt bình luận'],
    ['news.publish', 'Xuất bản, gỡ, lưu trữ tin tức'],
    ['mobile.sync', 'Đồng bộ dữ liệu ngoại tuyến trên MobileGIS'],
  ]],
];

const regulation = {
  title: 'Quy chế quản lý, vận hành, khai thác và sử dụng hệ thống WebGIS, MobileGIS giám sát tài nguyên rừng',
  status: 'DỰ THẢO – chưa ban hành',
  version: '0.1',
  date: '2026-11-29',
  lead: 'Dự thảo do nhóm xây dựng hệ thống soạn theo đúng các chức năng, vai trò và luồng xử lý đang chạy trên phần mềm, để cơ quan chủ quản rà soát, chỉnh sửa và ban hành. Văn bản chỉ có hiệu lực sau khi được người có thẩm quyền ký ban hành.',
  editNotes: [
    'Các giá trị trong ngoặc vuông […] (tên cơ quan, thời hạn, chu kỳ) là đề xuất, cơ quan ban hành quyết định.',
    'Căn cứ pháp lý cần được bộ phận pháp chế rà soát lại hiệu lực (văn bản sửa đổi, bổ sung, thay thế) tại thời điểm ban hành.',
    'Bảng phân quyền ở Phụ lục I lấy trực tiếp từ cấu hình phần mềm. Nếu Quy chế ban hành khác với bảng này thì phải điều chỉnh cấu hình phần mềm cho khớp trước khi áp dụng.',
  ],
  basis: [
    'Luật Lâm nghiệp năm 2017 và các văn bản quy định chi tiết thi hành;',
    'Quy định của Chính phủ về quản lý, kết nối và chia sẻ dữ liệu số của cơ quan nhà nước;',
    'Quy định của pháp luật về an toàn thông tin mạng, an ninh mạng và bảo vệ dữ liệu cá nhân;',
    'Quy định của Bộ quản lý ngành về điều tra, kiểm kê, theo dõi diễn biến rừng và về phòng cháy, chữa cháy rừng;',
    '[Quyết định phê duyệt nhiệm vụ/dự án xây dựng hệ thống; chức năng, nhiệm vụ của cơ quan chủ quản];',
  ],
  chapters: [
    {
      title: 'Quy định chung',
      articles: [
        { title: 'Phạm vi điều chỉnh, đối tượng áp dụng', clauses: [
          'Quy chế này quy định việc quản lý, vận hành, cập nhật dữ liệu, khai thác và sử dụng hệ thống WebGIS và ứng dụng MobileGIS giám sát tài nguyên rừng (sau đây gọi là Hệ thống), gồm: cổng thông tin công khai, trang quản trị, ứng dụng di động, cơ sở dữ liệu không gian và các dịch vụ chia sẻ dữ liệu (API).',
          'Quy chế áp dụng đối với [cơ quan chủ quản], đơn vị vận hành kỹ thuật, lãnh đạo và cán bộ chuyên môn, kiểm lâm được cấp tài khoản, cán bộ được giao nhiệm vụ hiện trường, chủ rừng và tổ chức, cá nhân khai thác thông tin trên Hệ thống.',
        ] },
        { title: 'Giải thích từ ngữ', clauses: [
          'Điểm nóng là vị trí có dị thường nhiệt do vệ tinh ghi nhận (NASA FIRMS). Điểm nóng chưa phải là đám cháy rừng cho đến khi được xác minh.',
          'Dự báo nguy cơ cháy rừng là cấp nguy cơ do Hệ thống tính tự động từ số liệu khí tượng. Dự báo chỉ trở thành cảnh báo chính thức sau khi được phê duyệt công bố.',
          'Vùng biến động nghi vấn là vùng có chỉ số thực vật suy giảm do Hệ thống phát hiện từ ảnh vệ tinh; là thông tin để kiểm tra, chưa phải kết luận mất rừng.',
          'Vùng khoanh là vùng do cán bộ tự vẽ trên bản đồ để theo dõi, giao kiểm tra hoặc báo chủ rừng.',
          'Số liệu công bố là số liệu hiện trạng rừng theo quyết định công bố hằng năm của cấp có thẩm quyền; là số liệu pháp lý của Hệ thống.',
          'Địa bàn phụ trách là danh sách xã, phường gán cho tài khoản cán bộ; cán bộ có địa bàn chỉ xem và thao tác được trên dữ liệu thuộc các xã, phường đó.',
        ] },
        { title: 'Nguyên tắc quản lý, vận hành', clauses: [
          'Dữ liệu trên Hệ thống phải là dữ liệu thật, có nguồn gốc; không đưa dữ liệu giả lập, dữ liệu thử nghiệm vào hệ thống chính thức.',
          'Tách bạch quản trị kỹ thuật với nghiệp vụ chuyên môn: Quản trị hệ thống không xác minh, không kết luận nghiệp vụ; người xác minh không tự duyệt kết quả của chính mình.',
          'Thông tin do máy tính tự động tạo ra (điểm nóng, dự báo, vùng biến động nghi vấn) phải ghi rõ là chưa xác minh hoặc chưa phê duyệt; chỉ công bố là thông tin chính thức sau khi người có thẩm quyền xác minh, phê duyệt.',
          'Số liệu thống kê lấy từ số liệu công bố và nguồn dữ liệu đã được kiểm chứng; bản đồ ảnh, bản đồ PDF do các đơn vị cung cấp chỉ dùng để tham khảo, tra cứu, không dùng để tính số liệu thống kê.',
          'Mọi thao tác xác minh, phê duyệt, công bố, thay đổi dữ liệu, thay đổi tài khoản đều được ghi nhật ký và không được sửa, xoá nhật ký.',
          'Bảo vệ thông tin cá nhân của người gửi phản ánh và của chủ rừng theo quy định của pháp luật.',
        ] },
      ],
    },
    {
      title: 'Tài khoản và phân quyền',
      articles: [
        { title: 'Vai trò người dùng', clauses: [
          'Quản trị hệ thống: quản lý tài khoản, cấu hình, lịch chạy tự động, dữ liệu nền; duyệt xuất bản bản đồ; công bố kết quả phân tích ảnh; không xác minh và không phê duyệt nghiệp vụ.',
          'Lãnh đạo: theo dõi tổng quan; phê duyệt công bố cảnh báo nguy cơ cháy rừng; giao nhiệm vụ; duyệt kết quả xác minh, khảo sát; xem nhật ký hệ thống.',
          'Cán bộ chuyên môn, kiểm lâm: cập nhật dữ liệu; xác minh điểm nóng, vùng biến động; khoanh vùng; giao và thực hiện nhiệm vụ hiện trường; báo chủ rừng; xử lý phản ánh; soạn và xuất bản tin tức.',
          'Người dân (tài khoản tự đăng ký trên web hoặc MobileGIS): xem thông tin công khai, gửi và theo dõi phản ánh, bình luận tin bài, tải dữ liệu đã công bố.',
          'Chi tiết quyền của từng vai trò theo Phụ lục I.',
        ] },
        { title: 'Cấp, thay đổi, khoá tài khoản', clauses: [
          'Tài khoản cán bộ do Quản trị hệ thống tạo theo đề nghị bằng văn bản (hoặc thư điện tử công vụ) của [thủ trưởng đơn vị quản lý cán bộ], ghi rõ họ tên, vai trò, địa bàn phụ trách.',
          'Mỗi cán bộ một tài khoản; không dùng chung tài khoản. Hệ thống cấp mật khẩu tạm hiển thị một lần; người dùng phải đổi mật khẩu ngay lần đăng nhập đầu tiên (tối thiểu 10 ký tự).',
          'Khi cán bộ chuyển công tác, nghỉ việc hoặc thay đổi nhiệm vụ, đơn vị quản lý cán bộ báo Quản trị hệ thống trong [01 ngày làm việc] để khoá tài khoản hoặc điều chỉnh vai trò, địa bàn. Khoá tài khoản thay cho xoá để giữ lịch sử thao tác; khi khoá, các phiên đang đăng nhập bị thu hồi.',
          'Hệ thống tạm khoá đăng nhập khi nhập sai mật khẩu quá 10 lần trong 15 phút. Việc cấp lại mật khẩu do Quản trị hệ thống thực hiện và được ghi nhật ký.',
          'Quản trị hệ thống rà soát danh sách tài khoản, vai trò, địa bàn [mỗi quý một lần] và báo cáo [lãnh đạo cơ quan chủ quản].',
        ] },
        { title: 'Phân quyền theo địa bàn', clauses: [
          'Cán bộ phụ trách cấp xã, trạm, hạt được gán một hoặc nhiều xã, phường. Cán bộ có địa bàn chỉ xem và thao tác được trên cảnh báo, phản ánh, nhiệm vụ, vùng khoanh, thông báo chủ rừng và báo cáo thuộc địa bàn của mình; việc giới hạn được kiểm tra tại máy chủ.',
          'Tài khoản không gán địa bàn có phạm vi toàn vùng; chỉ cấp cho lãnh đạo, cán bộ cấp tỉnh và Quản trị hệ thống.',
        ] },
        { title: 'Trách nhiệm của người được cấp tài khoản', clauses: [
          'Bảo mật mật khẩu; đăng xuất khi rời máy, nhất là máy dùng chung; không cho người khác mượn tài khoản.',
          'Chịu trách nhiệm về mọi thao tác thực hiện bằng tài khoản của mình.',
          'Báo ngay cho Quản trị hệ thống khi nghi ngờ lộ mật khẩu, mất thiết bị di động có cài MobileGIS hoặc phát hiện truy cập bất thường.',
        ] },
      ],
    },
    {
      title: 'Cập nhật và quản lý dữ liệu',
      articles: [
        { title: 'Dữ liệu cập nhật tự động', clauses: [
          'Hệ thống tự động cập nhật theo lịch: điểm nóng (30 phút/lần); khí tượng và dự báo nguy cơ cháy (3 giờ/lần); tái phân tích khí tượng và nhiệt độ bề mặt (hằng ngày); ảnh Sentinel-2 tổng hợp tháng, phân tích biến động rừng, lớp phủ (ngày 05 hằng tháng hoặc hằng quý).',
          'Chỉ Quản trị hệ thống và cán bộ chuyên môn được đổi lịch chạy, bật/tắt chạy tự động, chạy tay tác vụ. Khi chạy tay với thông số khác mặc định (khoảng tháng, độ phủ mây, độ phân giải) Hệ thống ghi lại thông số đã dùng.',
          'Quản trị hệ thống kiểm tra trang Phân tích và Cài đặt [mỗi ngày làm việc]; tác vụ lỗi quá 03 lần liên tiếp phải được xử lý và ghi nhận nguyên nhân.',
        ] },
        { title: 'Số liệu rừng công bố hằng năm', clauses: [
          'Sau khi có quyết định công bố hiện trạng rừng hằng năm, cán bộ chuyên môn được phân công nạp số liệu theo xã và phụ lục của quyết định vào Hệ thống trong [10 ngày làm việc], kèm số, ngày quyết định.',
          'Số liệu công bố không tự thay đổi khi chỉnh sửa lô rừng hoặc khi có kết quả phân tích ảnh. Chỉ thay đổi khi có quyết định công bố mới hoặc quyết định đính chính.',
        ] },
        { title: 'Lớp dữ liệu, bản đồ lô rừng', clauses: [
          'Dữ liệu kiểm kê, hiện trạng rừng theo lô được nhập từ tệp gốc (MapInfo, Shapefile, KML, GeoJSON), lưu cả hình học và thuộc tính, ghi rõ năm dữ liệu, bộ dữ liệu, hệ toạ độ gốc (VN-2000: kinh tuyến trục, múi chiếu). Khi Hệ thống cảnh báo chưa xác định chắc chắn hệ toạ độ, người nhập phải chọn đúng theo bản đồ gốc rồi nhập lại.',
          'Mọi thay đổi trên từng lô (thêm, sửa thuộc tính, vẽ lại ranh, xoá) phải ghi lý do; Hệ thống lưu người thực hiện, thời điểm, giá trị trước và sau.',
          'Khi có dữ liệu kỳ mới: nhập thành lớp mới ở trạng thái chờ duyệt, so sánh với kỳ trước, tạo vùng cần xác minh cho các lô sai khác, đối chiếu tổng diện tích theo xã với số liệu công bố; chỉ công bố kỳ mới sau khi các sai khác lớn đã được xác minh hoặc giải trình.',
        ] },
        { title: 'Bản đồ ảnh, bản đồ PDF, tài liệu', clauses: [
          'Bản đồ ảnh (GeoTIFF, ảnh quét) và bản đồ PDF theo quy trình: tải lên, xử lý, nắn chỉnh (nếu cần), gửi duyệt, xuất bản. Người tải lên khai đủ tên, chuyên đề, năm, tỷ lệ, đơn vị cung cấp, phạm vi truy cập.',
          'Việc duyệt xuất bản, trả về hiệu chỉnh, thu hồi bản đồ do Quản trị hệ thống thực hiện sau khi có ý kiến của [bộ phận chuyên môn phụ trách dữ liệu]. Người tải lên không tự duyệt bản đồ của mình.',
          'Tài liệu, văn bản đưa lên trang Tài liệu phải là bản đã ban hành hoặc được phép phổ biến.',
        ] },
      ],
    },
    {
      title: 'Giám sát, giao nhiệm vụ, xác minh và phê duyệt',
      articles: [
        { title: 'Điểm nóng, điểm cháy', clauses: [
          'Điểm nóng mới được Hệ thống thông báo trên MobileGIS theo xã. Cán bộ chuyên môn tiếp nhận và cập nhật trạng thái theo trình tự: Mới phát hiện, Cần xác minh, Đang xác minh, Xác nhận cháy hoặc Không phải cháy rừng, Đang xử lý, Kết thúc.',
          'Tin báo cháy không đến từ vệ tinh được nhập tay. Quản trị hệ thống và lãnh đạo chỉ nhập ở trạng thái “Mới phát hiện”; chỉ cán bộ chuyên môn đã kiểm tra hiện trường mới nhập hoặc chuyển sang “Xác nhận cháy”.',
          'Khi một điểm được “Xác nhận cháy”, Hệ thống thông báo tới người dân và thiết bị theo dõi xã đó; cán bộ xác nhận chịu trách nhiệm về tính chính xác của xác nhận.',
        ] },
        { title: 'Cảnh báo nguy cơ cháy rừng', clauses: [
          'Hệ thống tự động tính cấp dự báo nguy cơ cháy theo xã. Các xã, ngày có cấp III trở lên được đưa vào danh sách chờ phê duyệt.',
          'Cán bộ chuyên môn hoặc lãnh đạo xem xét và chọn “Phê duyệt công bố” hoặc “Không công bố”. Chỉ cảnh báo đã phê duyệt mới là cảnh báo chính thức; dự báo chưa phê duyệt hiển thị kèm ghi chú “tự động – chưa phê duyệt”.',
        ] },
        { title: 'Biến động rừng và kết quả phân tích ảnh', clauses: [
          'Kết quả phân tích tự động theo lịch và phân tích theo yêu cầu nằm ở trạng thái chờ công bố. Quản trị hệ thống, cán bộ chuyên môn hoặc lãnh đạo xem xét rồi công bố ra bản đồ; khi công bố, các vùng mang trạng thái “nghi vấn – chưa xác minh”.',
          'Cán bộ chuyên môn xác minh từng vùng nghi vấn và kết luận: Xác nhận mất rừng, Không phải mất rừng, hoặc Rụng lá theo mùa, kèm nguyên nhân. Không kết luận mất rừng chỉ dựa trên ảnh vệ tinh đối với rừng khộp trong mùa khô.',
        ] },
        { title: 'Khoanh vùng nghi vấn', clauses: [
          'Cán bộ chuyên môn khoanh vùng nghi vấn trên ảnh vệ tinh hoặc nhập vùng từ tệp, ghi tên, loại, nguồn ảnh. Cán bộ có địa bàn chỉ khoanh vùng trong địa bàn của mình.',
          'Vùng khoanh được theo dõi theo trạng thái: Mới khoanh, Đã giao kiểm tra, Đã xác nhận, Không có vi phạm, Đã xử lý xong.',
        ] },
        { title: 'Giao nhiệm vụ hiện trường', clauses: [
          'Cán bộ chuyên môn hoặc lãnh đạo giao nhiệm vụ xác minh (điểm nóng, vùng biến động, vùng khoanh, phản ánh) hoặc khảo sát hiện trạng cho cán bộ cụ thể, hoặc để cán bộ phụ trách xã tự nhận, kèm hạn hoàn thành.',
          'Cán bộ được giao nhận nhiệm vụ trên MobileGIS, đến hiện trường và nộp kết quả gồm: vị trí GPS kèm sai số, ảnh hoặc video, kết luận, kiến nghị. Khi không có mạng, ứng dụng lưu lại và tự gửi khi có mạng.',
          'Nhiệm vụ được theo dõi theo trạng thái: Mới giao, Đã nhận, Đang thực hiện, Đã nộp kết quả, Đã duyệt, Trả lại làm lại, Huỷ. Thời hạn xử lý theo Phụ lục III.',
        ] },
        { title: 'Duyệt kết quả xác minh, khảo sát', clauses: [
          'Kết quả xác minh, khảo sát do cán bộ chuyên môn khác hoặc lãnh đạo duyệt hoặc trả lại. Không ai được duyệt kết quả do chính mình nộp.',
          'Khi kết quả được duyệt, Hệ thống tự cập nhật trạng thái của đối tượng tương ứng (điểm nóng, vùng biến động, phản ánh). Kết quả trả lại phải ghi rõ lý do và yêu cầu bổ sung.',
          'Trường hợp dữ liệu trên máy chủ đã thay đổi trong lúc cán bộ làm việc ngoại tuyến, Hệ thống không ghi đè mà báo xung đột để cán bộ chọn cách xử lý.',
        ] },
        { title: 'Thông báo cho chủ rừng', clauses: [
          'Khi phát hiện điểm nóng, vùng biến động hoặc vùng khoanh trong diện tích có chủ quản lý, cán bộ chuyên môn hoặc lãnh đạo tạo thông báo cho chủ rừng trên Hệ thống. Hệ thống xác định chủ rừng theo lớp bản đồ chủ rừng hoặc theo danh bạ chủ rừng.',
          'Hệ thống không tự gửi tin nhắn, thư điện tử. Cán bộ gửi nội dung và đường liên kết của thông báo cho chủ rừng qua điện thoại, Zalo, thư điện tử hoặc văn bản, rồi ghi nhận hình thức đã báo trên Hệ thống.',
          'Chủ rừng mở liên kết để xem vị trí, xác nhận đã nhận và phản hồi kết quả kiểm tra. Cán bộ theo dõi các thông báo quá hạn chưa phản hồi để đôn đốc.',
          'Danh bạ chủ rừng (tên, người liên hệ, điện thoại, địa bàn) do cán bộ chuyên môn cập nhật; chỉ dùng cho công tác quản lý, bảo vệ rừng.',
        ] },
        { title: 'Tiếp nhận, xử lý phản ánh hiện trường', clauses: [
          'Phản ánh của người dân và ghi nhận của cán bộ được phân biệt theo nguồn. Hồ sơ được xử lý theo trạng thái: Đã tiếp nhận, Đang xác minh, Đang xử lý, Đã xử lý hoặc Không đủ căn cứ, Đã đóng.',
          'Người xử lý đánh dấu đã kiểm tra, phân công cán bộ xác minh khi cần, ghi chú nội bộ và ghi phản hồi công khai cho người gửi. Phản ánh cháy rừng được chuyển thành điểm cháy chờ xác minh.',
          'Chỉ đánh dấu “Cho phép công khai” đối với phản ánh đã kiểm tra và không gây ảnh hưởng tới công tác xử lý. Họ tên, số điện thoại của người gửi không được công khai trong mọi trường hợp.',
        ] },
      ],
    },
    {
      title: 'Công bố thông tin, báo cáo và chia sẻ dữ liệu',
      articles: [
        { title: 'Tin tức, bình luận', clauses: [
          'Tin tức, thông báo do Quản trị hệ thống hoặc cán bộ chuyên môn soạn và xuất bản; nội dung phải ghi nguồn. [Tin về vụ việc đang xử lý phải được lãnh đạo đồng ý trước khi xuất bản.]',
          'Bình luận của bạn đọc chỉ hiển thị sau khi được duyệt; bình luận vi phạm pháp luật, xúc phạm, quảng cáo bị ẩn hoặc xoá.',
        ] },
        { title: 'Báo cáo', clauses: [
          'Hệ thống xuất các báo cáo: hiện trạng rừng theo xã, nghi vấn mất rừng, phản ánh hiện trường, ghi nhận hiện trường; theo mẫu chung hoặc theo mẫu Excel của đơn vị đã nạp vào Hệ thống.',
          'Người xuất báo cáo chịu trách nhiệm kiểm tra số liệu trước khi sử dụng trong văn bản chính thức. Báo cáo có số liệu chưa xác minh phải ghi rõ trạng thái xác minh.',
          'Khi biểu mẫu báo cáo thay đổi, cán bộ được phân công nạp mẫu mới và kiểm tra việc gán cột trước khi sử dụng.',
        ] },
        { title: 'Tải dữ liệu, chia sẻ qua API', clauses: [
          'Người dùng đã đăng nhập được tải các lớp dữ liệu đã công bố theo định dạng và hệ toạ độ do Hệ thống hỗ trợ; việc tải được ghi nhật ký. Dữ liệu từ phân tích ảnh là thông tin tham khảo, phải ghi nguồn khi sử dụng.',
          'Việc cấp khoá API, chia sẻ dữ liệu cho cơ quan, đơn vị khác do [lãnh đạo cơ quan chủ quản] quyết định; Quản trị hệ thống thực hiện, theo dõi và thu hồi khi hết nhu cầu.',
          'Không chia sẻ dữ liệu nội bộ, dữ liệu chưa công bố, thông tin cá nhân của người gửi phản ánh và của chủ rừng ra ngoài phạm vi nhiệm vụ.',
        ] },
      ],
    },
    {
      title: 'An toàn thông tin, sao lưu và bảo trì',
      articles: [
        { title: 'An toàn thông tin', clauses: [
          'Khoá dịch vụ, mật khẩu cơ sở dữ liệu, tệp cấu hình chỉ lưu trên máy chủ, do Quản trị hệ thống quản lý; không đưa vào kho mã nguồn, không gửi qua kênh không bảo mật.',
          'Máy chủ chỉ mở các cổng dịch vụ cần thiết; truy cập quản trị máy chủ giới hạn cho người được phân công. Hệ thống công khai chạy qua kết nối HTTPS.',
          'Chức năng đăng nhập nhanh theo vai trò của ứng dụng MobileGIS chỉ dùng trong môi trường thử nghiệm và phải tắt khi vận hành chính thức.',
        ] },
        { title: 'Sao lưu, phục hồi', clauses: [
          'Đơn vị vận hành kỹ thuật sao lưu cơ sở dữ liệu [hằng ngày], sao lưu tệp tải lên và dữ liệu thu thập [hằng tuần], lưu giữ tối thiểu [30 ngày] và có bản sao đặt ngoài máy chủ.',
          'Thử phục hồi từ bản sao lưu [06 tháng một lần] và lập biên bản.',
        ] },
        { title: 'Cập nhật phần mềm, xử lý sự cố', clauses: [
          'Việc cập nhật phiên bản phần mềm trên máy chủ thực hiện theo tài liệu hướng dẫn triển khai, có sao lưu trước khi cập nhật, ngoài giờ cao điểm và thông báo trước cho người dùng khi phải dừng dịch vụ.',
          'Khi Hệ thống ngừng hoạt động hoặc dữ liệu tự động ngừng cập nhật, Quản trị hệ thống báo [lãnh đạo phụ trách] và đơn vị vận hành kỹ thuật, ghi nhận thời điểm, nguyên nhân, cách khắc phục.',
          'Trong thời gian Hệ thống gián đoạn, việc tiếp nhận tin báo cháy, phá rừng và chỉ đạo xử lý thực hiện theo quy trình thông thường của đơn vị; số liệu được cập nhật bổ sung sau khi Hệ thống hoạt động lại.',
        ] },
        { title: 'Nhật ký hệ thống', clauses: [
          'Hệ thống ghi nhật ký đăng nhập, xác minh, phê duyệt, công bố, thay đổi dữ liệu, tải dữ liệu, thay đổi tài khoản và lịch chạy. Nhật ký chỉ được xem bởi Quản trị hệ thống và lãnh đạo; không ai được sửa, xoá.',
          'Nhật ký được lưu giữ tối thiểu [24 tháng] và cung cấp cho cơ quan có thẩm quyền khi được yêu cầu.',
        ] },
      ],
    },
    {
      title: 'Trách nhiệm và tổ chức thực hiện',
      articles: [
        { title: 'Trách nhiệm của các đơn vị', clauses: [
          '[Cơ quan chủ quản]: ban hành và tổ chức thực hiện Quy chế; phân công lãnh đạo phụ trách; quyết định việc chia sẻ dữ liệu; bố trí kinh phí vận hành, duy trì.',
          '[Đơn vị chuyên môn, kiểm lâm]: cập nhật dữ liệu chuyên ngành; xác minh, phê duyệt, giao nhiệm vụ, báo chủ rừng, xử lý phản ánh theo Quy chế.',
          '[Đơn vị vận hành kỹ thuật]: bảo đảm hạ tầng, an toàn thông tin, sao lưu, cập nhật phần mềm; hỗ trợ người dùng.',
          'Uỷ ban nhân dân cấp xã và chủ rừng: phối hợp kiểm tra, phản hồi thông tin khi nhận được thông báo từ Hệ thống.',
        ] },
        { title: 'Chế độ báo cáo, kiểm tra', clauses: [
          'Quản trị hệ thống tổng hợp tình hình vận hành (tài khoản, tình trạng cập nhật dữ liệu, sự cố) báo cáo [lãnh đạo phụ trách] [hằng quý].',
          '[Đơn vị chuyên môn] tổng hợp kết quả xử lý điểm nóng, vùng biến động, phản ánh, nhiệm vụ quá hạn [hằng tháng].',
        ] },
        { title: 'Xử lý vi phạm, sửa đổi Quy chế', clauses: [
          'Tổ chức, cá nhân vi phạm Quy chế, tuỳ tính chất, mức độ bị thu hồi tài khoản và xử lý theo quy định của pháp luật và của cơ quan.',
          'Khi phần mềm được bổ sung, thay đổi chức năng, vai trò, luồng xử lý, [đơn vị vận hành kỹ thuật] đề xuất sửa đổi Quy chế cho phù hợp.',
        ] },
      ],
    },
  ],
  // Phụ lục II: luồng trạng thái (đối tượng, trình tự, người thực hiện, người duyệt)
  flows: [
    ['Điểm nóng, điểm cháy', 'Mới phát hiện → Cần xác minh → Đang xác minh → Xác nhận cháy / Không phải cháy rừng → Đang xử lý → Kết thúc', 'Cán bộ chuyên môn', 'Kết quả xác minh hiện trường: cán bộ chuyên môn khác hoặc lãnh đạo'],
    ['Cảnh báo nguy cơ cháy', 'Tự động – chưa phê duyệt → Đã phê duyệt công bố / Không công bố', 'Hệ thống tính tự động', 'Cán bộ chuyên môn hoặc lãnh đạo'],
    ['Kết quả phân tích ảnh', 'Chờ công bố → Đã công bố (vùng ở trạng thái nghi vấn – chưa xác minh)', 'Hệ thống hoặc người chạy phân tích', 'Quản trị hệ thống, cán bộ chuyên môn hoặc lãnh đạo'],
    ['Vùng biến động nghi vấn', 'Nghi vấn – chưa xác minh → Xác nhận mất rừng / Không phải mất rừng / Rụng lá theo mùa', 'Cán bộ chuyên môn', 'Cán bộ chuyên môn khác hoặc lãnh đạo (khi xác minh qua nhiệm vụ hiện trường)'],
    ['Vùng khoanh', 'Mới khoanh → Đã giao kiểm tra → Đã xác nhận / Không có vi phạm → Đã xử lý xong', 'Cán bộ chuyên môn', 'Theo kết quả nhiệm vụ hiện trường'],
    ['Nhiệm vụ hiện trường', 'Mới giao → Đã nhận → Đang thực hiện → Đã nộp kết quả → Đã duyệt / Trả lại làm lại (hoặc Huỷ)', 'Giao: cán bộ chuyên môn, lãnh đạo. Thực hiện: cán bộ được giao', 'Cán bộ chuyên môn khác hoặc lãnh đạo; không tự duyệt'],
    ['Thông báo chủ rừng', 'Đã gửi → Chủ rừng đã mở xem → Đã xác nhận → Đã phản hồi → Đóng', 'Cán bộ chuyên môn hoặc lãnh đạo', 'Không cần duyệt; người gửi theo dõi phản hồi'],
    ['Phản ánh hiện trường', 'Đã tiếp nhận → Đang xác minh → Đang xử lý → Đã xử lý / Không đủ căn cứ → Đã đóng', 'Quản trị hệ thống, lãnh đạo, cán bộ chuyên môn', 'Cho phép công khai: người xử lý hồ sơ'],
    ['Bản đồ ảnh, bản đồ PDF', 'Đã tải lên → Đang xử lý → Cần nắn chỉnh / Chờ gửi duyệt → Chờ duyệt → Đã xuất bản (hoặc Trả về hiệu chỉnh, Thu hồi)', 'Quản trị hệ thống, cán bộ chuyên môn', 'Quản trị hệ thống'],
    ['Tin tức', 'Bản nháp → Chờ duyệt → Đã xuất bản → Lưu trữ', 'Quản trị hệ thống, cán bộ chuyên môn', 'Người có quyền xuất bản tin'],
    ['Bình luận của bạn đọc', 'Chờ duyệt → Đã duyệt / Đã ẩn', 'Người dân', 'Quản trị hệ thống, cán bộ chuyên môn'],
  ],
  // Phụ lục III: thời hạn xử lý – toàn bộ là ĐỀ XUẤT, cơ quan ban hành quyết định
  deadlines: [
    ['Tiếp nhận điểm nóng mới, chuyển trạng thái “Cần xác minh” hoặc giao xác minh', '[02 giờ] trong mùa khô; [trong ngày làm việc] ngoài mùa khô'],
    ['Xác minh hiện trường điểm nóng, nộp kết quả', '[24 giờ] kể từ khi được giao'],
    ['Xem xét phê duyệt cảnh báo nguy cơ cháy cấp IV, V', '[trong ngày] kể từ khi Hệ thống đưa vào danh sách'],
    ['Tiếp nhận phản ánh của người dân (đánh dấu đã kiểm tra)', '[01 ngày làm việc]; tin báo cháy: [ngay khi nhận]'],
    ['Xác minh vùng biến động, vùng khoanh được giao', '[10 ngày làm việc]'],
    ['Duyệt hoặc trả lại kết quả xác minh, khảo sát', '[03 ngày làm việc] kể từ khi nộp'],
    ['Chủ rừng phản hồi thông báo', '[05 ngày làm việc]; cháy rừng: [trong ngày]'],
    ['Xem xét công bố kết quả phân tích ảnh hằng tháng', '[05 ngày làm việc] kể từ khi có kết quả'],
    ['Khoá tài khoản khi cán bộ chuyển công tác, nghỉ việc', '[01 ngày làm việc]'],
  ],
};

module.exports = { regulation, PERMISSION_LABELS };
