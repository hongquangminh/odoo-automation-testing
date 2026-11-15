# language: vi
Tính năng: Xuất kho giao hàng (Deliveries)

  @smoke
  Kịch bản: Xuất kho giao hàng cho khách
    Biết mở menu "Inventory > Operations > Deliveries"
    Khi bấm nút "New"
    Và nhập "Delivery Address" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "2"
    Và lưu
    Khi bấm nút "Mark as Todo"
    Thì kiểm tra trạng thái là "Ready"
    Khi bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "2"

  Kịch bản: Giao hàng nhiều sản phẩm
    Biết mở menu "Inventory > Operations > Deliveries"
    Khi bấm nút "New"
    Và nhập "Delivery Address" là "Công ty CP Demo Bình Minh"
    Và thêm dòng sản phẩm "Máy in laser A4" số lượng "1"
    Và thêm dòng sản phẩm "Màn hình 24 inch" số lượng "2"
    Và lưu
    Khi bấm nút "Mark as Todo"
    Và bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra dòng "Máy in laser A4 > Quantity" là "1"
    Và kiểm tra dòng "Màn hình 24 inch > Quantity" là "2"

  Kịch bản: Hủy phiếu giao hàng
    Biết mở menu "Inventory > Operations > Deliveries"
    Khi bấm nút "New"
    Và nhập "Delivery Address" là "Công ty CP Demo Thịnh Vượng"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "1"
    Và lưu
    Khi bấm nút "Cancel"
    Và bấm nút "Ok"
    Thì kiểm tra trạng thái là "Cancelled"
