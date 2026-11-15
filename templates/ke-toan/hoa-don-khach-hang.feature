# language: vi
Tính năng: Hóa đơn bán hàng (Customer Invoices)

  @smoke
  Kịch bản: Tạo hóa đơn khách hàng nháp
    Biết mở menu "Accounting > Customers > Invoices"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Dịch vụ tư vấn triển khai" số lượng "1"
    Và lưu
    Và sửa dòng "Dịch vụ tư vấn triển khai > Price" là "700000"
    Và lưu
    Thì kiểm tra trạng thái là "Draft"
    Và kiểm tra trường "Customer" là "Công ty TNHH Demo An Phát"
    Và kiểm tra tổng "Untaxed Amount" là "700000"

  Kịch bản: Xác nhận (ghi sổ) hóa đơn khách hàng
    Biết mở menu "Accounting > Customers > Invoices"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty CP Demo Bình Minh"
    Và thêm dòng sản phẩm "Dịch vụ bảo trì hằng tháng" số lượng "2"
    Và lưu
    Và sửa dòng "Dịch vụ bảo trì hằng tháng > Price" là "150000"
    Và lưu
    Khi bấm nút "Confirm"
    Thì kiểm tra trạng thái là "Posted"
    Và kiểm tra tổng "Untaxed Amount" là "300000"
    Và kiểm tra thanh toán là "Not Paid"
