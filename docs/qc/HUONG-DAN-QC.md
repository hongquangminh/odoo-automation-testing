# Hướng dẫn QC: viết test tự động không cần code

Có 2 cách viết, chạy chung một bộ **từ khóa**. Chọn cách nào cũng được, kết quả ra cùng một báo cáo.

- **Excel**: mỗi dòng là 1 bước. Dễ nhất, dùng các file mẫu trong `examples/testcases/`: `BanHang.xlsx` (bán hàng), `MuaHang.xlsx` (mua hàng, nhận hàng), `KhoHang.xlsx` (nhập kho, xuất kho).
- **Gherkin**: viết câu tiếng Việt trong file `.feature` (thư mục `features/`).

Mọi thứ được tìm theo **chữ đang hiển thị trên màn hình Odoo**: tên menu, chữ trên nút, nhãn của ô nhập. Không cần biết tên kỹ thuật.

> **Lưu ý:** gõ đúng chữ như trên màn hình của tài khoản test. Tài khoản đang dùng tiếng Anh thì ghi `Customer`, `Confirm`; nếu đổi sang tiếng Việt thì ghi `Khách hàng`, `Xác nhận`.

## 1. Danh sách từ khóa

| Hành động | Đối tượng | Giá trị | Ví dụ |
|-----------|-----------|---------|-------|
| **Mở menu** | Đường dẫn menu, ngăn cách bằng `>` | | `Sales > Orders > Quotations` |
| **Bấm nút** | Chữ trên nút | | `New`, `Confirm`, `Cancel` |
| **Nhập** | Nhãn ô nhập | Nội dung | `Customer` / `Công ty TNHH Demo An Phát` |
| **Thêm dòng sản phẩm** | Tên sản phẩm | Số lượng | `Dịch vụ tư vấn triển khai` / `3` |
| **Sửa dòng** | `chữ trên dòng > tên cột` | Giá trị mới | `Mực in (hộp) > Quantity` / `6` |
| **Lưu** | | | |
| **Quay lại** | | | (quay về màn hình trước, vd từ phiếu nhận hàng về đơn mua) |
| **Kiểm tra trạng thái** | | Trạng thái đang sáng trên thanh trạng thái | `Sales Order` |
| **Kiểm tra trường** | Nhãn ô | Giá trị mong đợi | `Customer` / `Công ty TNHH Demo An Phát` |
| **Kiểm tra dòng** | `chữ trên dòng > tên cột` | Giá trị mong đợi | `Mực in (hộp) > Quantity` / `5` |
| **Kiểm tra tổng** | Nhãn dòng tổng cuối form | Số tiền mong đợi (không ghi ký hiệu tiền) | `Untaxed Amount` / `500000`; `Total` |
| **Kiểm tra nút thống kê** | Nhãn nút thống kê trên đầu form | Số hiện trên nút | `Delivery` / `1`; `Receipt` / `2` |
| **Kiểm tra thanh toán** | | `Not Paid`, `Partial`, `In Payment` hoặc `Paid` (dấu trên hóa đơn) | `Partial` |
| **Ghi nhớ số tiền đã thanh toán** | | | |
| **Kiểm tra số tiền đã thanh toán** | Mức tăng | | `100000` |
| **Ghi nhớ tồn kho** | Tên sản phẩm (phải theo dõi tồn kho) | | `Mực in (hộp)` |
| **Kiểm tra tồn kho** | Tên sản phẩm | Tồn kho thay đổi so với lúc ghi nhớ (`10`, `+10` hoặc `-4`) | `Mực in (hộp)` / `-4` |
| **Ghi nhớ mã chứng từ hiện tại** | | | (nhớ mã đơn đang mở, vd `P00008`) |
| **Nhập mã đã ghi nhớ** | Nhãn ô nhập | | `Auto-Complete` |
| **Mở bản ghi** | Chữ có trên đúng 1 dòng của danh sách đang mở | | `Phần mềm ERP` (mở tài sản/hóa đơn có sẵn) |
| **Chọn các dòng** | Chữ có trên các dòng cần chọn trong danh sách đang mở | | `Nháp` (tích mọi dòng Nháp rồi `bấm menu tác vụ` `Phát hành hóa đơn hàng loạt`) |
| **Bấm menu tác vụ** | Tên mục trong menu bánh răng (Actions) trên đầu form | | `Nhân bản` (Duplicate), `Lưu trữ` |
| **Kiểm tra thấy chữ** | Đoạn chữ phải xuất hiện | | `Quotation sent` |
| **Kiểm tra không thấy chữ** | Đoạn chữ không được xuất hiện (test phân quyền) | | `Quotations` |
| **Đăng nhập với vai trò** | Tên vai trò khai báo trên môi trường | | `Kế toán` |
| **Mở quầy** | Tên cửa hàng POS | | `Cửa Hàng POS` |
| **Chọn sản phẩm** | Tên sản phẩm | Số lượng | `Mực in (hộp)` / `2` |
| **Thanh toán** | Phương thức thanh toán | | `Cash`, `Card` |
| **Đóng quầy** | | | |
| **Kiểm tra phiên quầy** | Tên cửa hàng POS | | `Cửa Hàng POS` |
| **Kiểm tra bút toán đảo** | | | |

Ghi chú:
- **Bấm nút** bấm được cả nút trên màn hình lẫn giai đoạn trên thanh trạng thái (vd CRM: `Qualified`, `Proposition`), và nút chuyển kiểu xem (`List View`). Hộp thoại xác nhận khi Hủy (Sales, Kho) thì bấm tiếp `Ok`.
- **Nhập** vào ô chọn từ danh sách (Khách hàng, Sản phẩm...): test tự gõ và chọn dòng gợi ý khớp. Giá trị phải là **dữ liệu có sẵn** trong Odoo.
- **Thêm dòng sản phẩm** dùng được cho đơn bán, đơn mua và phiếu kho (bảng dòng đầu tiên trên màn hình). Ở phiếu kho, số lượng là cột *Demand*.
- **Sửa dòng** / **Kiểm tra dòng**: tìm dòng có chứa chữ ở bên trái dấu `>`, rồi lấy ô ở cột có tiêu đề bên phải dấu `>`. Vd sửa số lượng thực nhận trên phiếu nhập kho: `Mực in (hộp) > Quantity`.
- **Mở quầy / Chọn sản phẩm / Thanh toán / Đóng quầy** chạy trên màn hình bán hàng tại quầy (Point of Sale > Open Register), theo đúng thứ tự: mở quầy → chọn sản phẩm (nhiều lần) → thanh toán (xong tự sang đơn mới, thanh toán được nhiều đơn) → đóng quầy. Phiên đang mở dở từ lần chạy lỗi trước sẽ được mở tiếp, không tạo thêm. Sản phẩm phải được bật **Available in POS**. Mỗi lần chạy tạo thật 1 phiên và đơn bán trên cửa hàng, nên chạy trên cửa hàng thử. Đóng quầy để trống ô đếm tiền, POS báo lệch tiền và test tự bấm *Proceed Anyway*.
- **Kiểm tra phiên quầy** đặt sau **Đóng quầy**: đọc phiên đã bắt đầu gần nhất của quầy và báo lỗi nếu nó chưa ở trạng thái Closed & Posted. Dùng thay cho `kiểm tra thấy chữ "Closed & Posted"` trên danh sách Sessions, vì danh sách luôn có phiên cũ cùng trạng thái nên kiểm chữ luôn đúng.
- **Kiểm tra bút toán đảo** đặt sau khi bấm `Reverse` trên hóa đơn: báo lỗi nếu bản ghi đang mở không có hóa đơn gốc. Kiểm Draft, khách hàng và số tiền không đủ vì hóa đơn nháp thường cũng qua.
- **Kiểm tra tổng**: số tiền cuối form (đơn bán, đơn mua, hóa đơn). Dùng `Untaxed Amount` (chưa thuế) để kết quả không đổi theo thuế mặc định của công ty. Muốn kiểm số tiền đúng thì đặt giá trước bằng `sửa dòng "<sản phẩm> > Unit Price" là "500000"` (cột giá là `Price` trên hóa đơn), vì giá niêm yết ở mỗi môi trường mỗi khác.
- **Ghi nhớ số tiền đã thanh toán** / **Kiểm tra số tiền đã thanh toán**: ghi nhớ trước khi bấm `Pay`, kiểm sau khi `Create Payment` rằng số đã trả **tăng** đúng mức (vd `100000`). Kiểm mức tăng thay vì số còn phải trả vì tổng tiền phụ thuộc thuế mặc định của công ty, và Odoo 19 chưa trừ khoản thanh toán đang xử lý khỏi số còn lại.
- **Kiểm tra nút thống kê**: nút tròn đầu form kiểu `1 Delivery`, `2 Receipts`. Cũng bấm được bằng **Bấm nút** theo chữ nhãn (vd `bấm nút "Delivery"` để mở phiếu giao).
- **Kiểm tra thanh toán**: đọc dấu Paid / Partial / In Payment trên hóa đơn; `Not Paid` nghĩa là chưa có dấu nào. `Paid` và `Partial` chấp nhận cả `In Payment` (Odoo Enterprise chỉ đổi sang Paid sau khi khớp sao kê ngân hàng, và hóa đơn mới trả một phần vẫn hiện In Payment cho tới lúc đó).
- **Ghi nhớ tồn kho / Kiểm tra tồn kho**: so tồn kho (On Hand) trước và sau thao tác. Sản phẩm phải **theo dõi tồn kho** (Track Inventory), nếu không Odoo luôn tính tồn bằng 0 và test báo rõ lý do.
- **Ghi nhớ mã chứng từ hiện tại / Nhập mã đã ghi nhớ**: chọn đúng chứng từ vừa tạo (vd tạo hóa đơn từ đơn mua vừa nhận hàng) thay vì đoán tên. Đặt ngay sau một bước kiểm tra để chắc chắn đã sang màn hình mới.
- **Kiểm tra trường** `{có giá trị}`: chỉ cần ô có chữ, dùng cho giá trị hệ thống tự sinh không biết trước (Số HĐ, Mã CQT của hóa đơn điện tử).
- **Mở bản ghi**: nếu chữ trùng với nhiều dòng thì ưu tiên dòng có **ô đầu tiên đúng bằng** chữ đó (vd `Thuế GTGT hàng nhập khẩu 10%` không bị lẫn với bản `... (bản sao)`).
- **Bấm menu tác vụ** `Nhân bản`: Odoo tạo ngay bản sao tên `<tên cũ> (bản sao)` và mở nó. Đặt `kiểm tra trường "Tên" là "<tên cũ> (bản sao)"` trước khi `nhập` tên mới để chắc chắn đang ở bản sao, không sửa nhầm bản gốc.
- **Bấm nút** bấm được cả tab của form (vd `Phân bổ phân tích`). **Nhập** / **Bấm nút** `lưu` trên bảng sửa trực tiếp (dòng mới của danh sách, như Mô hình phân bổ phân tích): sau `bấm nút "Mới"`, các ô nhập vào dòng đang sửa; `lưu` lưu dòng đó.
- **Nhập** ô tên cần khác nhau mỗi lần chạy (tên thuế, mã tài khoản... Odoo không cho trùng): ghi `{mã duy nhất}` trong giá trị, vd `UAT Thuế bán 10% {mã duy nhất}`. Test thay bằng 6 ký tự khác nhau mỗi lần chạy, và `kiểm tra trường` / `kiểm tra thấy chữ` cùng giá trị đó vẫn khớp.
- **Nhập** khoảng ngày (Giai đoạn của ngân sách là hai ô ngày liền nhau): ghi `2026-01-01 → 2026-12-31`.
- **Nhập** ô *Phân bổ phân tích*: ghi tên tài khoản phân tích (vd `POS HCM-14TK`), test tự chọn đúng cột kế hoạch có tài khoản đó, phần trăm 100.
- **Nhập** vào hộp thoại đang mở (vd *Điều chỉnh tài sản*): nhãn tìm trong hộp thoại; `bấm nút` ưu tiên nút ở chân hộp thoại khi trùng tên với lựa chọn (*Thanh lý* vừa là ô chọn vừa là nút).
- **Kiểm tra trường** với ô tích chọn: ghi `true` hoặc `false`.
- **Nhập** ngày: ghi `2026-01-15`, test tự đổi sang định dạng ngày của tài khoản (01/15/2026 hay 15/01/2026).
- Tài khoản QC không có quyền tạo sản phẩm: chỉ dùng sản phẩm đã có. Phiếu kho chỉ nhận sản phẩm hàng hóa (vd `Mực in (hộp)`, `Máy in laser A4`), không nhận sản phẩm dịch vụ.
- Tài khoản QC cần quyền **Purchase** và **Inventory** (mức *User*) thì mới chạy được kịch bản mua hàng/kho.

## 2. Cách 1: Excel

1. Copy một file mẫu (vd `examples/testcases/BanHang.xlsx`) thành file mới trong thư mục `testcases/`, vd `testcases/TraHang.xlsx`.
2. **Mỗi sheet là 1 kịch bản**, tên sheet là tên kịch bản (hiện trong báo cáo).
3. Mỗi dòng 1 bước:

| Bước | Hành động | Đối tượng (chữ trên màn hình) | Giá trị | Ghi chú |
|------|-----------|-------------------------------|---------|---------|
| 1 | Mở menu | Sales > Orders > Quotations | | |
| 2 | Bấm nút | New | | |
| 3 | Nhập | Customer | Công ty TNHH Demo An Phát | |
| 4 | Thêm dòng sản phẩm | Dịch vụ tư vấn triển khai | 3 | |
| 5 | Lưu | | | |
| 6 | Kiểm tra trạng thái | | Quotation | |
| 7 | Bấm nút | Confirm | | |
| 8 | Kiểm tra trạng thái | | Sales Order | |

- Cột **Hành động** có danh sách thả xuống, chỉ chọn trong danh sách.
- Cột **Bước** và **Ghi chú** chỉ để đọc, test không dùng.
- Muốn thêm sheet mới: chuột phải vào sheet mẫu → *Move or Copy* → *Create a copy*, để giữ danh sách thả xuống.
- **Tag** (để chạy theo bộ, vd bộ chạy nhanh trước khi giao bản): thêm 1 dòng Hành động `Tag`, cột Đối tượng ghi tên tag, nhiều tag cách nhau bằng dấu cách, vd `smoke hoi-quy`. Tag gắn cho kịch bản của sheet đó.
- Không xóa/sửa sheet ẩn `_TuKhoa`. Sheet có tên bắt đầu bằng `_` sẽ bị bỏ qua.

## 3. Cách 2: Gherkin

Tạo file `.feature` trong `features/`, vd `features/ban-hang/tao-don-ban-hang.feature` (bản mẫu: `examples/features/ban-hang/`):

```gherkin
# language: vi
Tính năng: Bán hàng

  Kịch bản: Tạo đơn bán hàng và xác nhận
    Biết mở menu "Sales > Orders > Quotations"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Dịch vụ tư vấn triển khai" số lượng "3"
    Và lưu
    Thì kiểm tra trạng thái là "Quotation"
    Khi bấm nút "Confirm"
    Thì kiểm tra trạng thái là "Sales Order"
```

Ví dụ nhập kho một phần (file mẫu `examples/features/kho/phieu-kho.feature`):

```gherkin
  Kịch bản: Nhập kho một phần, không tạo phiếu còn lại
    Biết mở menu "Inventory > Operations > Receipts"
    Khi bấm nút "New"
    Và nhập "Receive From" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "10"
    Và lưu
    Khi bấm nút "Mark as Todo"
    Thì kiểm tra trạng thái là "Ready"
    Khi sửa dòng "Mực in (hộp) > Quantity" là "6"
    Và bấm nút "Validate"
    Và bấm nút "No Backorder"
    Thì kiểm tra trạng thái là "Done"
```

Hộp thoại bật lên (vd hỏi tạo phiếu còn lại) cũng bấm bằng **Bấm nút** như nút thường. Mua hàng: xem `examples/features/mua-hang/tao-don-mua-hang.feature`.

- Dòng đầu phải là `# language: vi`.
- Đầu bước dùng `Biết` / `Khi` / `Thì` / `Và` (chỉ để dễ đọc, nghĩa như nhau).
- Mẫu câu (chữ trong ngoặc kép là phần bạn điền):

```
mở menu "..."
bấm nút "..."
nhập "<nhãn ô>" là "<nội dung>"
thêm dòng sản phẩm "<tên sản phẩm>" số lượng "<số>"
sửa dòng "<chữ trên dòng> > <tên cột>" là "<giá trị>"
lưu
kiểm tra trạng thái là "..."
kiểm tra trường "<nhãn ô>" là "<giá trị>"
kiểm tra dòng "<chữ trên dòng> > <tên cột>" là "<giá trị>"
kiểm tra thấy chữ "..."
```

**Mẹo khi tài khoản để tiếng Việt (UAT):** ghi nhãn, tên menu, trạng thái đúng chữ đang hiện trên màn hình (vd `Hoá đơn` có dấu "oá", `Mới`, `Xác nhận`, `Đã vào sổ`). Tên sản phẩm cũng theo tiếng Việt đang hiện (vd sản phẩm mã CCDC-MAYIN hiện là "Máy in").
- `bấm nút "SHOPEE > Giao dịch"`: bấm nút nằm trong thẻ có chữ SHOPEE (bảng điều khiển Kế toán có mỗi sổ nhật ký một thẻ, nút cùng nhãn lặp ở mọi thẻ).
- `sửa dòng "<dòng> > <cột>" là "<chữ>"` chọn được cả cột dạng danh sách chọn (vd `Phương thức tách` là `Theo số tiền` ở Chi phí nhập kho). Cột chọn bản ghi (vd `Product`) thì test tự gõ và chọn dòng gợi ý khớp. Đang mở hộp thoại có form thì sửa bảng dòng trong hộp thoại.
- Màn hình Khớp ngân hàng: sau `bấm nút "Mới"` nhập các ô bằng nhãn `Số tiền`, `Diễn giải`, `Đối tượng công nợ`, rồi `bấm nút "Thêm & Đóng"`.
- Ô nhập nhiều giá trị (vd `Lệnh chuyển hàng`): nhập tên đầy đủ của một bản ghi (`HCM-KCL/IN/00151`, không chỉ `HCM-KCL/IN`).

**Vai trò Odoo (test phân quyền):** môi trường trên web QC có thể khai báo nhiều vai trò, mỗi vai trò một tài khoản Odoo. Gắn tag `@vai-tro-<tên viết liền không dấu>` (vd `@vai-tro-ke-toan` cho vai trò "Kế toán") trên `Kịch bản:` hoặc `Tính năng:` để chạy bằng tài khoản đó (tag kịch bản thắng tag tính năng; Excel dùng dòng `Tag`), hoặc dùng bước `đăng nhập với vai trò "Kế toán"` để đổi giữa chừng. Không gắn thì chạy bằng tài khoản chính (vai trò "Mặc định"). Chạy tay không qua web: đặt biến `ODOO_ROLES` (JSON `[{"name","slug","user","password"}]`).

**Tag trong Gherkin:** ghi `@tên-tag` ở dòng ngay trên `Tính năng:` (áp cho mọi kịch bản trong file) hoặc ngay trên `Kịch bản:`, vd `@smoke @hoi-quy`. Tên tag không có dấu cách.

**ID kịch bản `@id:…` (tùy chọn):** so sánh 2 lần chạy và link ticket mặc định ghép kịch bản theo *file + tên kịch bản*, nên đổi tên hoặc chuyển file là mất liên kết. Kịch bản cần theo dõi lâu thì gắn tag `@id:<mã>` ngay trên `Kịch bản:` (Excel: dòng `Tag`, vd `id:SO-001`); khi đó ghép theo ID, đổi tên/chuyển file vẫn giữ lịch sử so sánh và ticket. Mỗi kịch bản tối đa 1 ID, không trùng trong cả dự án (chép file cũ làm kịch bản mới thì nhớ đổi ID; lưu/nhập file trùng ID với file khác sẽ bị chặn và báo tên file đang dùng ID đó), không đặt trên `Tính năng:` và không dùng cho `Khung kịch bản` có bảng `Dữ liệu`; sai thì bị báo lỗi khi kiểm tra. Ticket gắn trước khi có ID vẫn tra được theo tên cũ. Lần chạy đầu tiên sau khi mới gắn ID chưa so sánh được với lần chạy trước đó.

## 4. Chạy test và xem báo cáo

### Trên trang web (không cần cài gì)

> Có bản hướng dẫn **kèm ảnh màn hình** ngay trên web: bấm mục **Hướng dẫn** ở thanh bên trái.

Mở địa chỉ trang web nhóm dev gửi, đăng nhập bằng tài khoản QC.

0. **Chưa biết bắt đầu từ đâu?** Bấm **Chọn bộ test mẫu theo phân hệ** (CRM, Bán hàng, Mua hàng, Kho, Kế toán), bấm **Dùng bộ này** để chép bộ mẫu vào dự án của bạn, rồi tick chạy luôn hoặc bấm **Sửa** để đổi tên khách hàng, sản phẩm cho khớp dữ liệu Odoo của bạn. Bộ mẫu gốc không bị đổi, chép nhiều lần được. Muốn tự thiết kế thì làm tiếp bước 1 hoặc 2 bên dưới. Mỗi phân hệ ghi rõ app và quyền tài khoản test cần có; thiếu quyền thì kịch bản báo không thấy menu/nút.
1. **Tải file Excel mẫu** → điền kịch bản → **Upload file Excel / Gherkin**. File sai mẫu (hành động không có trong danh sách, thiếu giá trị...) bị từ chối ngay kèm dòng lỗi.
2. Hoặc bấm **Soạn kịch bản Gherkin mới**: gõ vài chữ ở ô *Thêm bước* rồi Enter, hoặc bấm vào bước có sẵn bên phải để chèn; điền chữ trên màn hình Odoo vào giữa dấu `""`. Khi con trỏ nằm trong dấu `""`, khung **Gợi ý từ Odoo** bên phải hiện menu, nút, ô, trạng thái và tên khách hàng/sản phẩm có thật trên Odoo (ô và nút lấy theo form của bước *mở menu* phía trên), bấm vào để điền. Bấm **Kiểm tra cú pháp** trước khi lưu; lỗi đơn giản (dấu nháy cong “ ”, thiếu dấu nháy quanh giá trị, sai chính tả nhẹ của bước, `Given/When/Then` tiếng Anh, thiếu dòng `Tính năng:`, tag `@id` trùng) được gợi ý **Sửa nhanh** ngay dưới thông báo lỗi: bấm *Sửa* từng dòng hoặc *Sửa tất cả* (không dùng AI, chưa lưu cho tới khi bấm Lưu). Cảnh báo vàng "nhãn không thấy trên Odoo" cũng có gợi ý khi có đúng một nhãn gần giống trên Odoo (vd `Confirn` → `Confirm`), nhưng chỉ sửa từng dòng vì nút/ô nằm trong cửa sổ bật lên có thể không cần sửa. Giá trị giữ chỗ do AI hoặc Excel để lại (`<QC điền kho>`, `[QC điền kho nhận]`, `Kho hàng cần QC điền`) không bị báo là "Odoo chưa có": được gom theo ô vào khung **Cần QC điền giá trị thật**, chọn giá trị có thật trên Odoo (hoặc gõ tay) rồi bấm *Áp dụng* để thay ở mọi dòng của nhóm. Nhiều nhóm thì bấm **Tự điền dữ liệu test** đầu khung: máy điền sẵn mọi ô (ưu tiên khách hàng, sản phẩm, điều khoản... có thật trên Odoo; ô chữ/mã thì dùng dữ liệu mẫu kèm 4 ký tự riêng để không trùng lần chạy khác; tên menu/nút/ô thì để trống cho QC chọn; khách hàng/nhà cung cấp bỏ qua tài khoản đăng nhập như Administrator). Dưới ô lấy từ Odoo có vài nút **Chọn khác**. Xem lại, sửa ô nào cần, bấm **Áp dụng tất cả**; muốn quay lại bấm **Hoàn tác** (chưa lưu cho tới khi bấm Lưu). Các bước trong màn hình bán hàng POS (sau *mở quầy*, hoặc trong menu Point of Sale) không đối chiếu với form Odoo vì chạy ở màn hình khác; đầu hộp cảnh báo có dòng *Tổng hợp* đếm theo loại.
   - Kiểm tra cú pháp, lưu và upload Excel đều báo **cảnh báo** nếu menu/ô/nút/trạng thái không thấy trên Odoo, hoặc giá trị chưa có để chọn. Cảnh báo không chặn lưu: nút/ô nằm trong cửa sổ bật lên (vd khi bấm *Create Invoice*) không có trên form chính nên có thể bị cảnh báo nhầm.
3. Nếu admin đã bật AI, sau khi upload sẽ có **AI nhận xét** (trang Soạn kịch bản thì bấm **AI kiểm tra**, bấm Lưu không tự gọi AI): bước có thể sai, thiếu bước kiểm tra, thứ tự chưa hợp lý, kèm bản đề xuất sửa (bấm **AI sửa tất cả** ngay dưới nhận xét: AI sửa mọi chỗ một lần, mở trình soạn thảo với bản đã sửa kèm tóm tắt đã sửa kịch bản nào và nút **Hoàn tác**; chưa lưu cho tới khi bấm Lưu. Nếu AI chỉ nhận xét mà chưa kèm bản sửa thì bấm **Nhờ AI tự sửa các góp ý này**. Muốn bỏ bớt chỗ nào thì mở phần gập *Tuỳ chọn: xem và bỏ bớt chỗ AI sửa*, không bắt buộc). AI chỉ góp ý, vẫn chạy được bình thường.
3b. Đã có file test case viết bằng lời (Excel, CSV, văn bản)? Vào **Sinh bằng AI**, tải file lên hoặc dán nội dung, bấm **Sinh kịch bản**. AI đọc menu thật trên môi trường đang chọn và viết bản nháp dùng đúng bộ từ khóa; phần không tự động được (gọi API, gửi email, hệ thống ngoài Odoo...) thành ghi chú `#` và tag `@fixme` (hiện là *Bỏ qua* khi chạy). Xem lại bản nháp, sửa rồi **Lưu**. File Excel có sheet bảng test case (cột *Bước*, *Kết quả mong muốn*) thì chỉ đọc sheet đó và bỏ các cột kết quả/người test. File dài (hàng trăm test case) được tự chia thành nhiều phần khoảng 20 test case, sinh tối đa 3 phần cùng lúc rồi ghép thành một bản nháp; có thể mất vài phút. Đóng trang vẫn chạy tiếp trên máy chủ, mở **Việc AI** để xem tiến độ và lấy kết quả. Với việc nhiều phần, bấm **Dừng** để thôi sinh phần mới và lấy các phần đã xong sau khi những phần đang xử lý hoàn tất. Phần nào AI lỗi sẽ có ghi chú ghi rõ mã test case để dán sinh lại riêng. Cần admin đã bật AI.
3c. Muốn hỏi AI về dự án (vì sao kịch bản lỗi, viết giúp kịch bản mới, giải thích cảnh báo): vào **Chat AI**. AI biết kịch bản, kết quả vài lần chạy gần nhất và bản Odoo của môi trường đang chọn; chọn thêm một file ở ô *Đính kèm kịch bản* nếu muốn AI đọc riêng file đó. AI chỉ tư vấn, không tự sửa hay lưu: bấm **Mở trong trình soạn thảo** dưới kịch bản AI đề xuất để xem lại rồi tự bấm Lưu. Lịch sử chat lưu theo dự án và tài khoản của bạn (**Xoá cuộc trò chuyện** để bắt đầu lại). Cần admin đã bật AI.
4. Kịch bản được **nhóm theo phân hệ** (Sales, Purchase, Inventory...) lấy theo bước *mở menu* đầu tiên. Bấm tên nhóm để thu gọn, tick ô của nhóm để chọn cả nhóm.
5. Tick các kịch bản cần chạy → **Chạy các file đã chọn**, hoặc chọn tag → **Chạy theo tag** để chạy mọi kịch bản có tag đó. Trang tự cập nhật; mỗi lần chỉ chạy 1 lượt, trong lúc chạy không upload/sửa được.
6. Xong, ở mục *Lịch sử chạy* bấm **Chi tiết N kịch bản**: mỗi kịch bản Đạt hoặc Lỗi; kịch bản lỗi có **bước lỗi**, lý do bằng tiếng Việt và ảnh màn hình lúc lỗi (bấm vào ảnh để phóng to). Cần xem video/từng thao tác thì bấm **Xem báo cáo**.
7. Cột **10 lần chạy gần nhất** cạnh mỗi file: chấm xanh = đạt, đỏ = lỗi, vàng = lần đầu lỗi nhưng chạy lại thì đạt. Rê chuột vào chấm để xem thời gian. **chập chờn** = lúc đạt lúc lỗi mà không sửa gì: thường do Odoo chậm hoặc kịch bản chưa chắc chắn, báo dev xem trước khi ghi nhận là lỗi Odoo. Bấm **N kịch bản** dưới tên file để xem lịch sử 10 lần chạy của *từng kịch bản* trong file (cũng có chấm màu và chập chờn riêng).
8. **Dashboard tổng quan** (link đầu trang): tỷ lệ đạt, số lần chạy, kịch bản đang lỗi (kèm bước lỗi), kịch bản chập chờn, kết quả theo phân hệ Odoo và theo ngày, lọc theo môi trường và 7/30/90 ngày.
9. **Xuất Excel**: ở mục *Lịch sử chạy* bấm **Excel** cạnh một lần chạy, hoặc chọn *từ ngày – đến ngày* rồi **Xuất Excel** (cùng nút trên Dashboard). File có 2 sheet: *Các lần chạy* và *Kịch bản* (mỗi dòng 1 kịch bản: kết quả, bước lỗi, lý do lỗi).
10. **Chạy lại lỗi** (trang Kết quả chạy): chỉ chạy lại các kịch bản lỗi của lần chạy đó, trên đúng môi trường của lần đó, bằng phiên bản kịch bản hiện tại; kịch bản đã đạt trong cùng file không chạy lại, file đã bị xoá thì bỏ qua. Hiếm gặp: kịch bản khác trong cùng file có tên *kết thúc bằng* tên kịch bản lỗi (vd "Kiểm tra Tạo đơn" khi "Tạo đơn" lỗi) cũng chạy theo.

Trên web, chọn **Dự án** và **Môi trường** (Dev, UAT...) ở thanh trên cùng trước khi bấm chạy: cùng một kịch bản chạy được trên môi trường nào cũng được, lịch sử ghi rõ đã chạy trên môi trường nào. Tài khoản Odoo dùng để test do admin cài trong **Cấu hình dự án**, QC không cần biết mật khẩu. Chưa thấy dự án nào trong danh sách thì nhờ admin giao dự án cho tài khoản của bạn.

### Trên máy có cài sẵn bộ test (dành cho dev)

```bash
npm run test:qc          # chạy toàn bộ kịch bản Excel + Gherkin
npm run test:qc -- --headed   # vừa chạy vừa xem trình duyệt
npm run report           # mở báo cáo HTML
```

Báo cáo HTML liệt kê từng kịch bản và từng bước. Bước lỗi có **ảnh chụp màn hình** và video. Trace được tắt để tránh lưu thông tin đăng nhập Odoo trong báo cáo dùng chung.

## 5. Đọc lỗi thường gặp

| Thông báo | Nguyên nhân / cách sửa |
|-----------|------------------------|
| `hành động "..." không có trong danh sách` | Sai tên hành động trong Excel. Chọn lại từ danh sách thả xuống |
| `"Nhập" cần 2 giá trị` | Thiếu cột Đối tượng hoặc Giá trị |
| `Không thấy field có nhãn "..."` | Nhãn gõ sai, hoặc ô đó không có trên màn hình hiện tại (xem ảnh chụp) |
| `Undefined step` / `Missing step definition` / `bước "..." không khớp từ khóa nào` | Câu Gherkin không khớp mẫu câu ở mục 3 |
| `Không đăng nhập được Odoo` (trên web) | Tài khoản test sai hoặc hết hạn, báo admin sửa môi trường đó ở trang Cấu hình dự án |
| Lỗi tại `getByRole('button'...)` | Không có nút với chữ đó, kiểm tra hoa/thường và ngôn ngữ |

Cần từ khóa mới (vd chọn ngày)? Báo nhóm dev: thêm 1 dòng vào `src/bdd/keywords.json` và 1 hàm trong `src/bdd/steps.ts`, rồi chạy `npm run excel:template` để cập nhật dropdown.
