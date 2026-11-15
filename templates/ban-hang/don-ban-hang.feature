# language: vi
Tính năng: Đơn bán hàng

  @smoke
  Kịch bản: Xác nhận báo giá thành đơn bán hàng
    Biết mở menu "Sales > Orders > Quotations"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Dịch vụ tư vấn triển khai" số lượng "3"
    Và lưu
    Và sửa dòng "Dịch vụ tư vấn triển khai > Unit Price" là "1000000"
    Và lưu
    Thì kiểm tra trạng thái là "Quotation"
    Khi bấm nút "Confirm"
    Thì kiểm tra trạng thái là "Sales Order"
    Và kiểm tra trường "Customer" là "Công ty TNHH Demo An Phát"
    Và kiểm tra tổng "Untaxed Amount" là "3000000"

  Kịch bản: Hủy báo giá
    Biết mở menu "Sales > Orders > Quotations"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty CP Demo Thịnh Vượng"
    Và thêm dòng sản phẩm "Màn hình 24 inch" số lượng "1"
    Và lưu
    Khi bấm nút "Cancel"
    Và bấm nút "Ok"
    Thì kiểm tra trạng thái là "Cancelled"

  Kịch bản: Xác nhận đơn hàng hàng hóa tạo phiếu giao hàng
    Biết mở menu "Sales > Orders > Quotations"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty TNHH Demo Hoàng Long"
    Và thêm dòng sản phẩm "Máy in laser A4" số lượng "2"
    Và lưu
    Khi bấm nút "Confirm"
    Thì kiểm tra trạng thái là "Sales Order"
    Và kiểm tra nút thống kê "Delivery" là "1"
    Khi bấm nút "Delivery"
    Thì kiểm tra dòng "Máy in laser A4 > Demand" là "2"
    Và kiểm tra trường "Delivery Address" là "Công ty TNHH Demo Hoàng Long"

  Kịch bản: Tạo hóa đơn nháp từ đơn bán hàng
    Biết mở menu "Sales > Orders > Quotations"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Dịch vụ bảo trì hằng tháng" số lượng "1"
    Và lưu
    Và sửa dòng "Dịch vụ bảo trì hằng tháng > Unit Price" là "400000"
    Và lưu
    Khi bấm nút "Confirm"
    Và bấm nút "Create Invoice"
    Và bấm nút "Create Draft"
    Thì kiểm tra trạng thái là "Draft"
    Và kiểm tra trường "Customer" là "Công ty TNHH Demo An Phát"
    Và kiểm tra tổng "Untaxed Amount" là "400000"
