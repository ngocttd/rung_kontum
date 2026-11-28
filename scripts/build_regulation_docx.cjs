// Dựng tệp Word của Quy chế vận hành (dự thảo) từ src/content/regulation.js + bảng phân quyền đang áp dụng.
// Chạy lại sau khi sửa nội dung hoặc phân quyền:  node scripts/build_regulation_docx.cjs
// Cần gói `docx` (npm i -g docx hoặc cài ở thư mục người dùng) – không phải phụ thuộc lúc chạy của máy chủ.
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
let docx; try { docx = require('docx'); } catch { docx = require(path.join(require('os').homedir(), 'node_modules/docx')); }
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, ShadingType, BorderStyle, Footer, PageNumber, PageBreak } = docx;
const { regulation: R, PERMISSION_LABELS } = require(path.join(ROOT, 'src/content/regulation'));
const { ROLES, PERMISSIONS } = require(path.join(ROOT, 'src/middleware/security'));

const FONT = 'Times New Roman'; const W = 9355; // A4, lề trái 3 cm, phải 2 cm (DXA)
const run = (text, o = {}) => new TextRun({ text, font: FONT, size: 26, ...o });
const P = (children, o = {}) => new Paragraph({ children: Array.isArray(children) ? children : [run(children)], spacing: { after: 100, line: 320 }, alignment: AlignmentType.JUSTIFIED, ...o });
const center = (text, o = {}, po = {}) => P([run(text, o)], { alignment: AlignmentType.CENTER, ...po });
const border = { style: BorderStyle.SINGLE, size: 4, color: '000000' }; const borders = { top: border, bottom: border, left: border, right: border };
const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }; const noBorders = { top: none, bottom: none, left: none, right: none };
const cell = (text, w, o = {}) => new TableCell({ width: { size: w, type: WidthType.DXA }, borders, margins: { top: 60, bottom: 60, left: 90, right: 90 }, columnSpan: o.span,
  shading: o.head ? { type: ShadingType.CLEAR, fill: 'E7E6E6', color: 'auto' } : undefined,
  children: [new Paragraph({ alignment: o.center ? AlignmentType.CENTER : AlignmentType.LEFT, children: [run(text, { size: 22, bold: o.head || o.bold })] })] });
const table = (widths, head, rows) => new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: widths,
  rows: [new TableRow({ tableHeader: true, children: head.map((h, i) => cell(h, widths[i], { head: true, center: true })) }), ...rows] });
const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

const body = [];
// Quốc hiệu, tên cơ quan (bảng không viền, 2 cột)
const hw = [3800, W - 3800];
const hcell = (lines, w) => new TableCell({ width: { size: w, type: WidthType.DXA }, borders: noBorders, children: lines.map(([t, o]) => new Paragraph({ alignment: AlignmentType.CENTER, children: [run(t, { size: 24, ...o })] })) });
body.push(new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: hw, rows: [new TableRow({ children: [
  hcell([['[TÊN CƠ QUAN CHỦ QUẢN]', {}], ['[TÊN CƠ QUAN BAN HÀNH]', { bold: true }], ['———', {}]], hw[0]),
  hcell([['CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM', { bold: true }], ['Độc lập – Tự do – Hạnh phúc', { bold: true, size: 26 }], ['———————', {}]], hw[1]),
] })] }));
body.push(center(''), center(R.status, { bold: true, color: 'C00000' }), center('QUY CHẾ', { bold: true, size: 30 }, { spacing: { before: 200, after: 60 } }),
  center(R.title.replace(/^Quy chế /, '').replace(/^./, (c) => c.toUpperCase()), { bold: true }),
  center('(Ban hành kèm theo Quyết định số …/QĐ-… ngày … tháng … năm … của …)', { italics: true }, { spacing: { after: 240 } }));
body.push(P([run('Ghi chú của nhóm soạn thảo (xoá khi ban hành): ', { bold: true, italics: true }), run(R.lead, { italics: true })]));
R.editNotes.forEach((n) => body.push(P([run('– ' + n, { italics: true })], { indent: { left: 360 } })));
body.push(P([run('Căn cứ xây dựng Quy chế:', { bold: true })], { spacing: { before: 200, after: 100 } }));
R.basis.forEach((b) => body.push(P([run(b, { italics: true })], { indent: { firstLine: 567 } })));

let no = 0;
R.chapters.forEach((c, i) => {
  body.push(center(`Chương ${roman[i]}`, { bold: true }, { spacing: { before: 320, after: 0 }, keepNext: true }), center(c.title.toUpperCase(), { bold: true }, { spacing: { after: 160 }, keepNext: true }));
  c.articles.forEach((a) => {
    no += 1;
    body.push(P([run(`Điều ${no}. ${a.title}`, { bold: true })], { indent: { firstLine: 567 }, spacing: { before: 160, after: 100 }, keepNext: true }));
    a.clauses.forEach((t, k) => body.push(P(a.clauses.length > 1 ? `${k + 1}. ${t}` : t, { indent: { firstLine: 567 } })));
  });
});

// Phụ lục I: bảng phân quyền (từ PERMISSIONS)
const roles = Object.keys(ROLES); const pw = 3955; const rw = Math.floor((W - pw) / roles.length); const widths1 = [W - rw * roles.length, ...roles.map(() => rw)];
const rows1 = []; const seen = new Set();
const permRow = (label, k) => new TableRow({ children: [cell(label, widths1[0]), ...roles.map((r, i) => cell(PERMISSIONS[k].includes(r) ? '×' : '', widths1[i + 1], { center: true }))] });
PERMISSION_LABELS.forEach(([group, rows]) => {
  rows1.push(new TableRow({ children: [cell(group, W, { bold: true, span: roles.length + 1 })] }));
  rows.filter(([k]) => PERMISSIONS[k]).forEach(([k, label]) => { seen.add(k); rows1.push(permRow(label, k)); });
});
Object.keys(PERMISSIONS).filter((k) => !seen.has(k)).forEach((k) => rows1.push(permRow(k, k)));
const appendix = (n, title) => [new Paragraph({ children: [new PageBreak()] }), center(`Phụ lục ${n}`, { bold: true }, { spacing: { after: 0 } }), center(title.toUpperCase(), { bold: true }, { spacing: { after: 160 } })];
body.push(...appendix('I', 'Bảng phân quyền theo vai trò'), P([run('Lấy từ cấu hình phần mềm tại thời điểm dựng tài liệu (×: được phép). Cán bộ có địa bàn phụ trách chỉ thao tác trên dữ liệu thuộc các xã, phường được gán.', { italics: true, size: 24 })]),
  table(widths1, ['Quyền', ...roles.map((r) => ROLES[r])], rows1));
const w2 = [1500, 3455, 2000, 2400];
body.push(...appendix('II', 'Luồng xử lý và thẩm quyền'), table(w2, ['Đối tượng', 'Trình tự trạng thái', 'Người thực hiện', 'Người duyệt, quyết định'], R.flows.map((f) => new TableRow({ children: f.map((t, i) => cell(t, w2[i], { bold: i === 0 })) }))));
const w3 = [5600, W - 5600];
body.push(...appendix('III', 'Thời hạn xử lý'), P([run('Toàn bộ thời hạn là đề xuất, cơ quan ban hành quyết định. Phần mềm không tự chặn theo các thời hạn này, chỉ hiển thị hạn của từng nhiệm vụ, thông báo.', { italics: true, size: 24 })]),
  table(w3, ['Công việc', 'Thời hạn đề xuất'], R.deadlines.map((d) => new TableRow({ children: d.map((t, i) => cell(t, w3[i])) }))));

const doc = new Document({ creator: 'WebGIS giám sát rừng', title: R.title, sections: [{
  properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1701, right: 850 } } },
  footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [run(`${R.status} · v${R.version} · trang `, { size: 20 }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 20 })] })] }) },
  children: body }] });
const out = path.join(ROOT, 'src/content/files/Quy_che_van_hanh_du_thao.docx'); fs.mkdirSync(path.dirname(out), { recursive: true });
Packer.toBuffer(doc).then((b) => { fs.writeFileSync(out, b); console.log(out, b.length, 'bytes,', no, 'điều'); process.exit(0); });
