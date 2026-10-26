# language: vi
Tính năng: Kho

  Kịch bản: Nhập kho một phần, không tạo phiếu còn lại
    Biết mở menu "Inventory > Operations > Receipts"
    Khi bấm nút "New"
    Và nhập "Receive From" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "10"
    Và lưu
    Thì kiểm tra trạng thái là "Draft"
    Khi bấm nút "Mark as Todo"
    Thì kiểm tra trạng thái là "Ready"
    Khi sửa dòng "Mực in (hộp) > Quantity" là "6"
    Và bấm nút "Validate"
    Và bấm nút "No Backorder"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "6"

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
