# language: vi
Tính năng: Mua hàng

  Kịch bản: Tạo đơn mua hàng, xác nhận và nhận hàng
    Biết mở menu "Purchase > Orders > Requests for Quotation"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "5"
    Và lưu
    Thì kiểm tra trạng thái là "RFQ"
    Khi bấm nút "Confirm Order"
    Thì kiểm tra trạng thái là "Purchase Order"
    Khi bấm nút "Receive"
    Thì kiểm tra trạng thái là "Ready"
    Khi bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "5"
