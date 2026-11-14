// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkFeature, quickFixes } from '../../scripts/check-feature.mjs';

test('kịch bản mẫu hợp lệ', () => {
  assert.deepEqual(checkFeature(readFileSync('examples/features/ban-hang/tao-don-ban-hang.feature', 'utf8')), []);
});

test('báo bước không có trong từ khóa, kèm số dòng', () => {
  const [e] = checkFeature('Tính năng: A\n  Kịch bản: B\n    Khi bấm nút "New"\n    Và nhảy múa\n', 'a.feature');
  assert.match(e, /^a\.feature \(4\): bước "nhảy múa"/);
});

test('báo lỗi cú pháp dễ hiểu, chỉ lỗi đầu tiên', () => {
  const errors = checkFeature('Tính năng A\n  Kịch bản: B\n', 'a.feature');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\(1\): không hiểu dòng "Tính năng A"/);
});

test('thiếu kịch bản', () => {
  assert.match(checkFeature('Tính năng: A\n')[0], /chưa có "Kịch bản/);
});

test('a rule without scenarios and a scenario without any effective steps are rejected', () => {
  assert.match(checkFeature('Tính năng: A\n  Quy tắc: Empty\n')[0], /chưa có "Kịch bản/);
  assert.match(checkFeature('Tính năng: A\n  Kịch bản: Empty\n')[0], /Empty.*chưa có bước/);
  assert.match(checkFeature('Tính năng: A\n  Quy tắc: Group\n    Kịch bản: Empty\n')[0], /Empty.*chưa có bước/);
});

test('scenarios can consist of inherited feature or rule Background steps', () => {
  assert.deepEqual(checkFeature('Tính năng: A\n  Bối cảnh:\n    Biết lưu\n  Kịch bản: Only background\n'), []);
  assert.deepEqual(checkFeature('Tính năng: A\n  Quy tắc: Group\n    Bối cảnh:\n      Biết lưu\n    Kịch bản: Only background\n'), []);
  assert.deepEqual(checkFeature('Tính năng: A\n  Bối cảnh:\n    Biết lưu\n  Quy tắc: Group\n    Kịch bản: Only inherited background\n'), []);
});

test('"kiểm tra dòng" thiếu "> tên cột" bị báo trước khi chạy', () => {
  const f = (step) => checkFeature(`Tính năng: A\n  Kịch bản: B\n    Khi ${step}\n`, 'a.feature');
  assert.match(f('kiểm tra dòng "Mực in" là "3"')[0], /a\.feature \(3\): .*chữ trên dòng > tên cột/);
  assert.deepEqual(f('kiểm tra dòng "Mực in > Quantity" là "3"'), []);
  assert.match(f('sửa dòng "Mực in" là "3"')[0], /chữ trên dòng/);
});

test('từ khóa vai trò và kiểm tra không thấy chữ hợp lệ', () => {
  assert.deepEqual(checkFeature('Tính năng: A\n\n  @vai-tro-ke-toan\n  Kịch bản: B\n    Khi đăng nhập với vai trò "Kế toán"\n    Thì kiểm tra không thấy chữ "Quotations"\n'), []);
});

test('tag @id: đặt trên Kịch bản, mỗi kịch bản 1 ID riêng, không cho Tính năng hay bảng ví dụ', () => {
  const step = '    Khi bấm nút "New"\n';
  assert.deepEqual(checkFeature(`Tính năng: A\n  @smoke @id:SO-1\n  Kịch bản: B\n${step}  @id:SO-2\n  Kịch bản: C\n${step}`), []);
  assert.match(checkFeature(`@id:SO-1\nTính năng: A\n  Kịch bản: B\n${step}`, 'a.feature')[0], /a\.feature \(1\): .*ngay trên dòng "Kịch bản:"/);
  assert.match(checkFeature(`Tính năng: A\n  @id:SO-1\n  Kịch bản: B\n${step}  @id:SO-1\n  Kịch bản: C\n${step}`)[0], /\(5\): @id:SO-1 bị trùng/);
  assert.match(checkFeature(`Tính năng: A\n  @id:SO-1 @id:SO-2\n  Kịch bản: B\n${step}`)[0], /nhiều hơn 1 tag @id/);
  assert.match(checkFeature(`Tính năng: A\n  @id:\n  Kịch bản: B\n${step}`)[0], /thiếu giá trị/);
  assert.match(checkFeature(`Tính năng: A\n  @id:SO-1\n  Khung kịch bản: B\n    Khi bấm nút "<n>"\n    Dữ liệu:\n      | n |\n      | New |\n`)[0], /bảng Dữ liệu/);
});

// áp gợi ý như trình soạn thảo: thay hoặc chèn từ dưới lên
const applyAll = (text, fixes) => {
  const l = text.split('\n');
  [...fixes].sort((a, b) => b.line - a.line).forEach((f) => l.splice(f.line - 1, f.insert ? 0 : 1, f.text));
  return l.join('\n');
};

test('sửa nhanh: nháy cong, thiếu nháy, sai chính tả, @id trùng; áp xong thì hết lỗi', () => {
  const t = '# language: vi\nTính năng: X\n\n  @id:A-1\n  Kịch bản: a\n    Biết mở menu “Sales > Orders”\n    Khi bấm nút New\n    Và nhap "Customer" là "Azure"\n    Thì lưu\n\n  @id:A-1\n  Kịch bản: b\n    Biết lưu\n';
  const fixes = quickFixes(t, 'x.feature');
  assert.deepEqual(fixes.map((f) => f.line), [6, 7, 8, 11]);
  const fixed = applyAll(t, fixes);
  assert.deepEqual(checkFeature(fixed, 'x.feature'), []);
  assert.match(fixed, /Biết mở menu "Sales > Orders"/);
  assert.match(fixed, /Khi bấm nút "New"/);
  assert.match(fixed, /nhập "Customer" là "Azure"/);
  assert.match(fixed, /@id:A-1-2/);
});

test('sửa nhanh: từ khóa tiếng Anh và thiếu dòng "Tính năng:"', () => {
  const en = 'Feature: X\n  Scenario: a\n    Given lưu\n';
  let t = en;
  for (let i = 0; i < 4 && checkFeature(t).length; i++) t = applyAll(t, quickFixes(t)); // mỗi lần sửa một lỗi cú pháp đầu tiên
  assert.deepEqual(checkFeature(t), []);
  assert.match(t, /^Tính năng: X\n  Kịch bản: a\n    Biết lưu/);
  const noFeature = applyAll('# language: vi\n\n  @id:Z\n  Kịch bản: a\n    Biết lưu\n', quickFixes('# language: vi\n\n  @id:Z\n  Kịch bản: a\n    Biết lưu\n', 'ban-hang.feature'));
  assert.deepEqual(checkFeature(noFeature), []);
  assert.match(noFeature, /# language: vi\n\nTính năng: ban-hang\n  @id:Z/);
});

test('sửa nhanh: không đoán bừa bước lạ, không đụng kịch bản hợp lệ', () => {
  assert.deepEqual(quickFixes('Tính năng: A\n  Kịch bản: B\n    Khi nhảy múa điệu nhạc\n', 'a.feature'), []);
  assert.deepEqual(quickFixes(readFileSync('examples/features/ban-hang/tao-don-ban-hang.feature', 'utf8')), []);
});
