# language: vi
@smoke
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
    Và kiểm tra trường "Customer" là "Công ty TNHH Demo An Phát"
