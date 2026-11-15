// Quy đổi nhãn giữa các ngôn ngữ giao diện Odoo (src/bdd/i18n.ts): kịch bản viết lẫn Anh/Việt vẫn chạy khi tài khoản đổi ngôn ngữ.
import assert from 'node:assert/strict';
import test from 'node:test';
import { labelAliases, localizeMenu } from '../../src/bdd/i18n.ts';

const vi = new Map([['New', 'Mới'], ['Save', 'Lưu'], ['Validate', 'Xác nhận'], ['Confirm', 'Xác nhận']]);

test('tài khoản tiếng Việt: nhãn tiếng Anh trong kịch bản có thêm nhãn Việt', () => {
  assert.deepEqual(labelAliases({ cur: 'vi_VN', fwd: new Map([['vi_VN', vi]]) }, 'New'), ['Mới']);
});

test('tài khoản tiếng Anh: nhãn tiếng Việt đổi về msgid tiếng Anh, nhãn trùng bản dịch cho ra mọi msgid', () => {
  const pack = { cur: 'en_US', fwd: new Map([['vi_VN', vi]]) };
  assert.deepEqual(labelAliases(pack, 'Mới'), ['New']);
  assert.deepEqual(labelAliases(pack, 'Xác nhận').sort(), ['Confirm', 'Validate']);
  assert.deepEqual(labelAliases(pack, 'Chữ tự đặt'), []);
});

const menus = [
  { id: 1, parent: false, names: { en_US: 'Purchase Requests', vi_VN: 'Yêu cầu mua hàng' } },
  { id: 2, parent: false, names: { en_US: 'Purchase', vi_VN: 'Mua hàng' } },
  { id: 3, parent: 2, names: { en_US: 'Orders', vi_VN: 'Đơn hàng' } },
  { id: 4, parent: 3, names: { en_US: 'Requests for Quotation', vi_VN: 'Yêu cầu báo giá' } },
  { id: 5, parent: 1, names: { en_US: 'Configuration', vi_VN: 'Cấu hình' } },
  { id: 6, parent: 5, names: { en_US: 'Contact Information', vi_VN: 'Thông tin liên hệ' } },
  { id: 7, parent: 6, names: { en_US: 'Ages', vi_VN: 'Độ Tuổi' } },
];

test('menu: đường dẫn tiếng Việt hay Anh đều đổi sang tên theo ngôn ngữ tài khoản, đi đúng app', () => {
  assert.deepEqual(localizeMenu(menus, 'en_US', ['Mua hàng', 'Đơn hàng', 'Yêu cầu báo giá']), ['Purchase', 'Orders', 'Requests for Quotation']);
  assert.deepEqual(localizeMenu(menus, 'vi_VN', ['Purchase', 'Orders']), ['Mua hàng', 'Đơn hàng']);
  assert.deepEqual(localizeMenu(menus, 'vi_VN', ['Mua hàng', 'Cấu hình']), ['Mua hàng', 'Cấu hình']); // "Cấu hình" không thuộc app Mua hàng: giữ nguyên
});

test('menu: tên không có trên máy chủ được giữ nguyên', () => {
  assert.deepEqual(localizeMenu(menus, 'vi_VN', ['POS', 'Cấu hình']), ['POS', 'Cấu hình']);
});

test('menu: mục nằm dưới tiêu đề nhóm của dropdown (Cấu hình > Thông tin liên hệ > Độ Tuổi) vẫn được đổi tên', () => {
  assert.deepEqual(localizeMenu(menus, 'en_US', ['Yêu cầu mua hàng', 'Cấu hình', 'Độ Tuổi']), ['Purchase Requests', 'Configuration', 'Ages']);
});
