# language: vi
Tính năng: Hóa đơn nhà cung cấp (Vendor Bills)

  @smoke
  Kịch bản: Tạo hóa đơn nhà cung cấp nháp
    Biết mở menu "Accounting > Vendors > Bills"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và nhập "Bill Date" là "01/15/2026"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "3"
    Và lưu
    Thì kiểm tra trạng thái là "Draft"
    Và kiểm tra trường "Vendor" là "Nhà cung cấp Demo HN"

  Kịch bản: Xác nhận (ghi sổ) hóa đơn nhà cung cấp
    Biết mở menu "Accounting > Vendors > Bills"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và nhập "Bill Date" là "01/15/2026"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "2"
    Và lưu
    Và sửa dòng "Mực in (hộp) > Price" là "150000"
    Và lưu
    Khi bấm nút "Confirm"
    Thì kiểm tra trạng thái là "Posted"

  Kịch bản: Tạo hóa đơn nhà cung cấp từ đơn mua hàng
    Biết mở menu "Accounting > Vendors > Bills"
    Khi bấm nút "New"
    Và nhập "Auto-Complete" là "P000"
    Và nhập "Bill Date" là "01/15/2026"
    Và lưu
    Thì kiểm tra trạng thái là "Draft"
