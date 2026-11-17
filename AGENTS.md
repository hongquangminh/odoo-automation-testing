# Hướng dẫn cho agent

Công cụ QC tự động hoá kiểm thử Odoo (Playwright + BDD tiếng Việt) kèm web cho QC. Giao diện, tài liệu và commit viết bằng tiếng Việt.

## Kiểm chứng trước khi báo xong (đều chạy offline, không cần Odoo/AI thật)
```sh
npm ci
npm run typecheck
ODOO_URL=http://odoo.invalid ODOO_USER=ci ODOO_PASSWORD=ci npm run pretest
npm run test:web
ODOO_URL=http://odoo.invalid ODOO_USER=ci ODOO_PASSWORD=ci npx playwright test tests/form-view.spec.ts tests/bdd-assertions.spec.ts tests/odoo-selection.spec.ts --project=chromium --no-deps --trace off
```

## Quy tắc
- Không gọi Odoo hay nhà cung cấp AI thật trong test; dùng DOM/gateway giả như các test hiện có.
- Không sửa hay commit `runs/`, `data/`, `.env`. Không bật lại trace Playwright (chứa mật khẩu Odoo).
- Lỗi sửa kèm test fail trước/pass sau. Chưa chắc thì mở issue, đừng đoán.

## Tài liệu (đọc khi cần, không chép lại)
`docs/README.md` là mục lục; báo cáo audit ở `docs/dev/AUDIT-*.md`; kiến trúc và vận hành ở `docs/admin/`; danh sách bước Gherkin ở `src/bdd/keywords.json`.
