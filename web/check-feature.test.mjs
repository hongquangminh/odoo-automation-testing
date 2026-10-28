// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkFeature } from '../scripts/check-feature.mjs';

test('kịch bản mẫu hợp lệ', () => {
  assert.deepEqual(checkFeature(readFileSync('features/ban-hang/tao-don-ban-hang.feature', 'utf8')), []);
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

test('"kiểm tra dòng" thiếu "> tên cột" bị báo trước khi chạy', () => {
  const f = (step) => checkFeature(`Tính năng: A\n  Kịch bản: B\n    Khi ${step}\n`, 'a.feature');
  assert.match(f('kiểm tra dòng "Mực in" là "3"')[0], /a\.feature \(3\): .*chữ trên dòng > tên cột/);
  assert.deepEqual(f('kiểm tra dòng "Mực in > Quantity" là "3"'), []);
  assert.match(f('sửa dòng "Mực in" là "3"')[0], /chữ trên dòng/);
});

test('từ khóa vai trò và kiểm tra không thấy chữ hợp lệ', () => {
  assert.deepEqual(checkFeature('Tính năng: A\n\n  @vai-tro-ke-toan\n  Kịch bản: B\n    Khi đăng nhập với vai trò "Kế toán"\n    Thì kiểm tra không thấy chữ "Quotations"\n'), []);
});
