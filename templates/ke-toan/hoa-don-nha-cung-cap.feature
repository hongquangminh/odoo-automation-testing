# language: vi
Tính năng: Hóa đơn nhà cung cấp (Vendor Bills)

  @smoke
  Kịch bản: Tạo hóa đơn nhà cung cấp nháp
    Biết mở menu "Accounting > Vendors > Bills"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và nhập "Bill Date" là "2026-01-15"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "3"
    Và lưu
    Thì kiểm tra trạng thái là "Draft"
    Và kiểm tra trường "Vendor" là "Nhà cung cấp Demo HN"
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "3"

  Kịch bản: Xác nhận (ghi sổ) hóa đơn nhà cung cấp
    Biết mở menu "Accounting > Vendors > Bills"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và nhập "Bill Date" là "2026-01-15"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "2"
    Và lưu
    Và sửa dòng "Mực in (hộp) > Price" là "150000"
    Và lưu
    Khi bấm nút "Confirm"
    Thì kiểm tra trạng thái là "Posted"
    Và kiểm tra tổng "Untaxed Amount" là "300000"
    Và kiểm tra thanh toán là "Not Paid"

  Kịch bản: Tạo hóa đơn nhà cung cấp từ đơn mua hàng đã nhận
    Biết mở menu "Purchase > Orders > Requests for Quotation"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "4"
    Và lưu
    Và sửa dòng "Mực in (hộp) > Unit Price" là "25000"
    Và lưu
    Và bấm nút "Confirm Order"
    Và bấm nút "Receive"
    Và bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Khi quay lại màn hình trước
    Thì kiểm tra nút thống kê "Receipt" là "1"
    Khi ghi nhớ mã chứng từ hiện tại
    Và mở menu "Accounting > Vendors > Bills"
    Và bấm nút "New"
    Và nhập mã đã ghi nhớ vào "Auto-Complete"
    Và nhập "Bill Date" là "2026-01-15"
    Và lưu
    Thì kiểm tra trạng thái là "Draft"
    Và kiểm tra trường "Vendor" là "Nhà cung cấp Demo HN"
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "4"
    Và kiểm tra tổng "Untaxed Amount" là "100000"
