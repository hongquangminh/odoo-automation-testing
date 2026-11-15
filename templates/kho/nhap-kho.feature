# language: vi
Tính năng: Nhập kho (Receipts)

  @smoke
  Kịch bản: Nhập kho đủ số lượng
    Biết mở menu "Inventory > Operations > Receipts"
    Khi bấm nút "New"
    Và nhập "Receive From" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "10"
    Và lưu
    Thì kiểm tra trạng thái là "Draft"
    Khi bấm nút "Mark as Todo"
    Thì kiểm tra trạng thái là "Ready"
    Khi bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "10"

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
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "6"

  Kịch bản: Nhập kho một phần, tạo phiếu còn lại
    Biết mở menu "Inventory > Operations > Receipts"
    Khi bấm nút "New"
    Và nhập "Receive From" là "Công ty TNHH Demo Thiết Bị Việt"
    Và thêm dòng sản phẩm "Máy in laser A4" số lượng "10"
    Và lưu
    Khi bấm nút "Mark as Todo"
    Thì kiểm tra trạng thái là "Ready"
    Khi sửa dòng "Máy in laser A4 > Quantity" là "4"
    Và bấm nút "Validate"
    Và bấm nút "Create Backorder"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra dòng "Máy in laser A4 > Quantity" là "4"
    Và kiểm tra thấy chữ "The backorder"

  Kịch bản: Hủy phiếu nhập kho
    Biết mở menu "Inventory > Operations > Receipts"
    Khi bấm nút "New"
    Và nhập "Receive From" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "1"
    Và lưu
    Khi bấm nút "Cancel"
    Và bấm nút "Ok"
    Thì kiểm tra trạng thái là "Cancelled"
