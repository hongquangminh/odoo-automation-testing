# language: vi
Tính năng: Đơn mua hàng và nhận hàng

  @smoke
  Kịch bản: Xác nhận RFQ thành đơn mua hàng
    Biết mở menu "Purchase > Orders > Requests for Quotation"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "5"
    Và lưu
    Khi bấm nút "Confirm Order"
    Thì kiểm tra trạng thái là "Purchase Order"
    Và kiểm tra nút thống kê "Receipt" là "1"

  Kịch bản: Mua hàng, nhận đủ hàng
    Biết mở menu "Purchase > Orders > Requests for Quotation"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "5"
    Và lưu
    Khi bấm nút "Confirm Order"
    Và bấm nút "Receive"
    Thì kiểm tra trạng thái là "Ready"
    Khi bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "5"
    Khi quay lại màn hình trước
    Thì kiểm tra dòng "Mực in (hộp) > Received" là "5"

  Kịch bản: Mua hàng, nhận một phần và không đợi phần còn lại
    Biết mở menu "Purchase > Orders > Requests for Quotation"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Công ty CP Thiết bị Demo Sao Mai"
    Và thêm dòng sản phẩm "Màn hình 24 inch" số lượng "10"
    Và lưu
    Khi bấm nút "Confirm Order"
    Và bấm nút "Receive"
    Thì kiểm tra trạng thái là "Ready"
    Khi sửa dòng "Màn hình 24 inch > Quantity" là "4"
    Và bấm nút "Validate"
    Và bấm nút "No Backorder"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra dòng "Màn hình 24 inch > Quantity" là "4"
    Khi quay lại màn hình trước
    Thì kiểm tra dòng "Màn hình 24 inch > Received" là "4"

  Kịch bản: Mua hàng, nhận một phần và đợi phần còn lại
    Biết mở menu "Purchase > Orders > Requests for Quotation"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Máy in laser A4" số lượng "10"
    Và lưu
    Khi bấm nút "Confirm Order"
    Và bấm nút "Receive"
    Thì kiểm tra trạng thái là "Ready"
    Khi sửa dòng "Máy in laser A4 > Quantity" là "4"
    Và bấm nút "Validate"
    Và bấm nút "Create Backorder"
    Thì kiểm tra trạng thái là "Done"
    Khi quay lại màn hình trước
    Thì kiểm tra nút thống kê "Receipt" là "2"
    Và kiểm tra dòng "Máy in laser A4 > Received" là "4"
