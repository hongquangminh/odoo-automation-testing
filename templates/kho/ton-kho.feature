# language: vi
Tính năng: Tồn kho thay đổi theo phiếu kho

  Kịch bản: Nhập kho làm tăng tồn kho
    Biết mở menu "Inventory > Operations > Receipts"
    Khi ghi nhớ tồn kho của "Hàng tồn kho Demo"
    Và bấm nút "New"
    Và nhập "Receive From" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Hàng tồn kho Demo" số lượng "10"
    Và lưu
    Và bấm nút "Mark as Todo"
    Và bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra tồn kho của "Hàng tồn kho Demo" thay đổi "10"

  Kịch bản: Xuất kho làm giảm tồn kho
    Biết mở menu "Inventory > Operations > Receipts"
    Khi bấm nút "New"
    Và nhập "Receive From" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Hàng tồn kho Demo" số lượng "10"
    Và lưu
    Và bấm nút "Mark as Todo"
    Và bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Khi mở menu "Inventory > Operations > Deliveries"
    Và ghi nhớ tồn kho của "Hàng tồn kho Demo"
    Và bấm nút "New"
    Và nhập "Delivery Address" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Hàng tồn kho Demo" số lượng "4"
    Và lưu
    Và bấm nút "Mark as Todo"
    Và bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra tồn kho của "Hàng tồn kho Demo" thay đổi "-4"

  Kịch bản: Trả hàng đã nhập kho cho nhà cung cấp
    Biết mở menu "Inventory > Operations > Receipts"
    Khi bấm nút "New"
    Và nhập "Receive From" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Hàng tồn kho Demo" số lượng "6"
    Và lưu
    Và bấm nút "Mark as Todo"
    Và bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Khi ghi nhớ tồn kho của "Hàng tồn kho Demo"
    Và bấm nút "Return"
    Và bấm nút "Return All"
    Thì kiểm tra trạng thái là "Ready"
    Và kiểm tra dòng "Hàng tồn kho Demo > Demand" là "6"
    Khi bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra tồn kho của "Hàng tồn kho Demo" thay đổi "-6"
