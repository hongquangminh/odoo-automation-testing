# Odoo Automation Testing

Bộ test E2E tự động cho Odoo dùng **Playwright + TypeScript**. Hỗ trợ chính thức **Odoo 17, 18, 19** (20 khi phát hành: chưa kiểm chứng, đang giả định giống 18/19). Phiên bản được tự nhận qua `/web/webclient/version_info`, engine tự chọn kiểu URL phù hợp (`src/odoo-version.ts`). Kiểm tra lệch phiên bản: `npm run test:matrix` hoặc workflow **Odoo matrix** (cần Docker). Môi trường dùng thử: `https://o19e.m4x.id.vn` (Odoo 19 Enterprise).

## Đọc gì, theo vai trò

| Bạn là | Đọc |
|---|---|
| QC viết và chạy kịch bản | [docs/qc/](docs/qc/HUONG-DAN-QC.md): hướng dẫn trên web (`/huong-dan`) và viết kịch bản Excel/Gherkin |
| Người vận hành (VPS, Docker, CI/CD) | [docs/admin/](docs/admin/TRIEN-KHAI-WEB.md): triển khai web, [CI/CD](docs/admin/CI-CD.md) |
| Lập trình viên | Phần dưới của README này, [docs/dev/](docs/dev/PR-AGENT.md) (PR-Agent, thiết kế) |

## 1. Cài đặt (1 lần)

Yêu cầu: **Node.js 22+**.

```bash
npm install
npx playwright install chromium
cp .env.example .env
```

Mở `.env` và điền thông tin:

| Biến | Ý nghĩa |
|------|---------|
| `ODOO_URL` | Địa chỉ Odoo, vd `https://o19e.m4x.id.vn` (thiếu `https://` sẽ tự thêm; nếu trống thì dùng `ODOO19E_URL`/`ODOO19E_DB`) |
| `ODOO_DB` | Tên database. Bỏ trống nếu server chỉ có 1 database |
| `ODOO_USER` | Tài khoản test (nên dùng user riêng cho QC, có quyền Sales) |
| `ODOO_PASSWORD` | Mật khẩu |

> ⚠️ File `.env` chứa mật khẩu, đã nằm trong `.gitignore`. **Không commit file này.**

## QC không viết code: Excel hoặc Gherkin

Viết kịch bản bằng **Excel** (`testcases/<dự án>/*.xlsx`; bản mẫu ở `examples/testcases/`, mỗi dòng 1 bước, chọn hành động từ dropdown) hoặc **Gherkin tiếng Việt** (`features/**/*.feature`). Cả 2 dùng chung bộ từ khóa tìm theo chữ trên màn hình. Chạy: `npm run test:qc`.

👉 Xem **[docs/qc/HUONG-DAN-QC.md](docs/qc/HUONG-DAN-QC.md)**.

## Trang web cho QC (không cần git/npm)

QC mở trình duyệt để chọn bộ test mẫu theo phân hệ (`templates/`), tải mẫu Excel, upload hoặc soạn Gherkin, bấm Chạy, xem báo cáo; admin cấu hình kết nối Odoo và AI kiểm tra kịch bản trên web. Chạy bằng `docker compose up -d --build`.

👉 Triển khai: **[docs/admin/TRIEN-KHAI-WEB.md](docs/admin/TRIEN-KHAI-WEB.md)**.

👉 Hướng dẫn sử dụng có ảnh (đăng nhập, bộ mẫu, viết kịch bản, chạy, đọc kết quả, cấu hình cho admin): mục **Hướng dẫn** trên chính trang web, nguồn ở [docs/qc/huong-dan/index.html](docs/qc/huong-dan/index.html).

## 2. Chạy test

| Lệnh | Mục đích |
|------|----------|
| `npm test` | Chạy toàn bộ test: code + Excel + Gherkin (chạy ngầm, không mở trình duyệt) |
| `npm run test:qc` | Chỉ chạy kịch bản Excel + Gherkin của QC |
| `npm run excel:template` | Tạo lại các file Excel mẫu `examples/testcases/*.xlsx` (sau khi thêm từ khóa) |
| `npm run test:headed` | Chạy và xem trình duyệt thao tác |
| `npm run test:ui` | Giao diện Playwright UI: chọn test, chạy từng bước, xem lại |
| `npx playwright test tests/sales` | Chỉ chạy 1 thư mục |
| `npx playwright test -g "xác nhận"` | Chỉ chạy test có tên chứa chữ "xác nhận" |
| `npm run report` | Mở báo cáo HTML của lần chạy gần nhất |

Báo cáo HTML nằm ở `playwright-report/`. Test lỗi có **ảnh chụp màn hình và video**. Trace được tắt vì có thể chứa mật khẩu và cookie Odoo trong request đăng nhập. Các báo cáo cũ có trace cần được admin xử lý riêng trước khi chia sẻ (theo dõi #122).

## 3. Cấu trúc thư mục

```
├── .env.example          # Mẫu cấu hình
├── playwright.config.ts  # Cấu hình Playwright (timeout, report, trình duyệt)
├── examples/             # Kịch bản mẫu trong git: testcases/*.xlsx (Excel), features/**/*.feature (Gherkin)
├── testcases/, features/ # Kịch bản thật của QC (không nằm trong git; trên VPS là data/testcases, data/features)
├── templates/            # Bộ test mẫu theo phân hệ (manifest.json + <phân hệ>/*.feature), QC chọn trên web để chép vào dự án
├── scripts/              # Chuyển Excel → .feature, kiểm tra Gherkin, tạo file Excel mẫu
├── web/                  # Trang web cho QC
│   ├── server.mjs        # Máy chủ HTTP: phiên đăng nhập, chọn dự án/môi trường, chuyển request cho routes/
│   ├── routes/           # Các nhóm route: auth, static, runs, admin, ai, cases (mỗi file export handle(ctx))
│   ├── lib/              # Logic dùng chung: cấu hình, http, auth, store, cases, runs, runner (chạy + lịch), kết quả, thống kê, AI, nhãn Odoo
│   ├── public/           # Giao diện: *.html, ui.css, nav.js, ai.js
│   └── test/             # Test của web (npm run test:web)
├── Dockerfile, docker-compose.yml  # Đóng gói trang web
├── docs/
│   ├── qc/               # Cho QC: hướng dẫn có ảnh (hiện ở /huong-dan trên web), viết kịch bản Excel/Gherkin
│   ├── admin/            # Cho người vận hành: triển khai VPS, CI/CD
│   └── dev/              # Cho lập trình viên: PR-Agent, tài liệu bàn giao thiết kế
├── tools/pr-review-bench/  # Bộ case đo chất lượng PR-Agent (không vào Docker image)
├── .github/workflows/    # CI/CD (deploy.yml), Odoo matrix, PR-Agent
├── src/
│   ├── bdd/              # Bộ từ khóa dùng chung cho Excel và Gherkin
│   ├── config.ts         # Đọc biến môi trường từ .env
│   ├── fixtures.ts       # Khai báo các Page Object dùng trong test
│   ├── odoo-rpc.ts       # Gọi API Odoo: tạo dữ liệu test, kiểm tra kết quả
│   ├── odoo-version.ts   # Nhận phiên bản Odoo (17/18/19), chọn kiểu URL phù hợp
│   └── pages/            # Page Object
│       ├── LoginPage.ts      # Màn hình đăng nhập
│       ├── OdooApp.ts        # Mở app, mở menu, đi tới action
│       ├── FormView.ts       # Thao tác form chung: nhập field, many2one, lưu, bấm nút
│       ├── ListView.ts       # Thao tác list chung: tìm kiếm, mở dòng, tạo mới
│       ├── SaleOrderPage.ts  # Form Báo giá / Đơn bán hàng
│       └── PosTerminal.ts    # Màn hình bán hàng POS (mở/đóng quầy, bàn phím số, thanh toán)
├── src/setup/auth.setup.ts  # Đăng nhập 1 lần, lưu session (cả web QC cũng dùng, đừng xóa)
└── tests/
    ├── login.spec.ts     # Test đăng nhập
    ├── sales/quotation.spec.ts  # Test Báo giá → Xác nhận đơn
    └── form-view, bdd-assertions, odoo-selection .spec.ts  # Regression DOM giả lập, không cần Odoo thật (chạy trong CI)
```

## 4. Viết test mới

Ví dụ test mới trong `tests/sales/my-test.spec.ts`:

```ts
import { test, expect, uniq } from '../../src/fixtures';

test('tạo báo giá cho khách mới', async ({ odoo, list, saleOrder, rpc }) => {
  // Chuẩn bị dữ liệu qua API (nhanh, ổn định)
  const customer = uniq('QC Customer');
  await rpc.create('res.partner', { name: customer });

  // Thao tác trên giao diện
  await odoo.gotoAction('sale.action_quotations_with_onboarding');
  await list.clickNew();
  await saleOrder.setCustomer(customer);
  await saleOrder.addProduct('Tên sản phẩm có sẵn', 2);
  await saleOrder.save();

  // Kiểm tra kết quả
  const id = await saleOrder.recordId();
  expect((await rpc.read('sale.order', id, ['state'])).state).toBe('draft');
});
```

### Các thao tác có sẵn

**`odoo`** (điều hướng)
- `gotoAction('sale.action_quotations_with_onboarding')`: mở thẳng màn hình theo XML ID (nhanh, không phụ thuộc ngôn ngữ)
- `openApp('Sales')`: mở app theo tên hiển thị
- `openMenu('Orders', 'Quotations')`: mở menu con trên thanh menu

**`form`** (mọi form view, field gọi theo **tên kỹ thuật**)
- `fill('name', 'abc')`: nhập text
- `selectMany2one('partner_id', 'Azure Interior')`: chọn giá trị dropdown many2one
- `clickButton('action_confirm')`: bấm nút theo `name`
- `save()`, `expectStatus('Sales Order')`, `recordId()`

**`list`**: `search('abc')`, `row('abc')`, `openRow('abc')`, `clickNew()`, `expectCount(3)`

**`rpc`** (API Odoo): `create(model, values)`, `read(model, id, fields)`, `call(model, method, args, kwargs)`

### Mẹo cho QC

- **Tìm tên kỹ thuật của field / XML ID của action**: bật *Developer mode* (Settings → Activate the developer mode, hoặc thêm `?debug=1` vào URL), rồi rê chuột vào nhãn field.
- **Ưu tiên chọn phần tử theo `name` kỹ thuật** thay vì chữ hiển thị: test không bị vỡ khi đổi ngôn ngữ giao diện (EN ↔ VI).
- **Kiểm tra kết quả bằng `rpc.read`** (vd `state === 'sale'`) thay vì đọc chữ trên màn hình.
- **Dùng `uniq('...')`** để tạo tên dữ liệu không trùng giữa các lần chạy.
- **Ghi lại thao tác thành code**: `npm run codegen -- https://o19e.m4x.id.vn` mở trình duyệt, bạn thao tác, Playwright sinh code. Sau đó chuyển code sinh ra sang dùng Page Object.

## 5. Lưu ý

- Test **tạo dữ liệu thật** (khách hàng, sản phẩm, báo giá có tiền tố `QC ...`) trên database đang trỏ tới. Chỉ chạy trên **database test/staging**, không chạy trên production.
- Mặc định chạy tuần tự (1 worker) cho ổn định. Muốn chạy song song: `npx playwright test --workers=3`.

## 6. Khác biệt giữa Odoo 17 / 18 / 19

Bộ `templates/` (47 kịch bản) chạy xanh trên Odoo 17, 18 và 19 Community (`TEMPLATES=1 npm run test:matrix`, workflow **Odoo matrix**: PR chỉ chạy Odoo 19, đủ 17/18/19 chạy mỗi đêm 01:00 giờ VN và khi chạy tay). Kịch bản viết theo nhãn của bản 19; engine bù các khác biệt sau (`src/bdd/compat.ts`, `src/pages/`):

| Chỗ khác | Odoo 17 | Odoo 18 | Cách xử lý |
|---|---|---|---|
| Nút chuyển kiểu xem `List View` | chỉ có icon + tooltip | như 17 | `bấm nút "List View"` tìm thêm theo `.o_switch_view[data-tooltip="List"]` |
| Hủy đơn bán: hộp thoại xác nhận `Ok` | không có | không có | bước `bấm nút "Ok"` ở bản < 19 chờ 3 giây, thấy hộp thoại thì bấm, không thấy thì bỏ qua |
| Hủy lệnh sản xuất: nút xác nhận trong hộp thoại | `Ok` | `Confirm` hoặc `Ok` (chạy xanh, chưa phân biệt) | `Confirm` thử thêm `Ok` |
| Nút nhận hàng trên đơn mua | `Receive Products` | `Receive` | alias `Receive` |
| Hộp thoại tạo hóa đơn từ đơn bán | `Create Draft Invoice` | `Create Draft` hoặc `Create Draft Invoice` (chạy xanh, chưa phân biệt) | alias `Create Draft` |
| Field liên hệ của cơ hội CRM | `Customer` | `Contact` | alias `Contact` → `Customer` |
| Ô many2one ở chế độ sửa | chữ nằm trong `<input>` | như 19 | `kiểm tra trường` đọc cả giá trị `<input>` |
| App kế toán | Community: **Invoicing** | **Invoicing** | `mở menu "Accounting > ..."` thử thêm `Invoicing` |
| POS: nút mở quầy trên bảng điều khiển | `New Session` | `Open Register` | thử cả 2 tên (cả bước `kiểm tra thấy chữ "Open Register"`) |
| POS: bàn phím số, số lượng, nút Payment/Validate/New Order, đóng quầy | nút thường, hiện `1.00`, menu `Close Session`, đóng xong về `/web`; nút Validate là `<div>` | hộp thoại Opening Control hiện sau lưới sản phẩm; đóng xong ở `/pos/ui` | `src/pages/PosTerminal.ts` |

Lưu ý khi chạy trên Odoo mới dựng:
- **Tắt gợi ý "tour" của người dùng test** (Odoo 18+, Preferences > Onboarding hints): con trỏ tour đè lên menu và chặn click, kịch bản treo ở bước mở app. `scripts/matrix/seed.mjs` tắt sẵn cho tài khoản matrix.
- **Hàng hóa dùng cho phiếu giao phải là loại không theo dõi tồn** (Goods, tắt Track Inventory; Odoo 17: Consumable). Hàng theo dõi tồn mà kho trống thì `Validate` phiếu giao báo "Invalid Operation".
- **Phương thức thanh toán POS**: Odoo 17 chỉ có sẵn `Cash` và `Bank`; mẫu dùng `Card` nên cần tạo thêm, và mỗi `Cash` chỉ gắn được vào 1 cửa hàng. Seed làm sẵn.
- **Odoo Enterprise**: matrix chỉ chạy Community (Docker, không có license Enterprise); Enterprise 19 chạy xanh riêng trên `o19e` (lần gần nhất 2026-11-01), Enterprise 18 chạy xanh trên `o18e` (2026-11-03, 47/47). Enterprise 17 chưa thử. Trên Enterprise 18 cần chuẩn bị: ngôn ngữ **English (US)** phải đang bật và là ngôn ngữ của người dùng test (nếu không giao diện ra tiếng Việt, mọi nhãn lệch); người dùng test cần có **email** (mở phiên POS và lưu hóa đơn báo "configure the sender's email address" nếu thiếu); menu `Point of Sale > Orders > Sessions` ở Odoo 18 chỉ hiện cho nhóm **POS Administrator**; phương thức `Cash`/`Card` phải gắn sổ nhật ký (seed làm sẵn, DB nhiều công ty thì sổ phải cùng công ty với cửa hàng).
