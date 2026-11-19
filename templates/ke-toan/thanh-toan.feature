# language: vi
Tính năng: Thanh toán hóa đơn và credit note

  Kịch bản: Thu tiền đủ hóa đơn khách hàng
    Biết mở menu "Accounting > Customers > Invoices"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Dịch vụ tư vấn triển khai" số lượng "1"
    Và lưu
    Và sửa dòng "Dịch vụ tư vấn triển khai > Price" là "200000"
    Và lưu
    Và bấm nút "Confirm"
    Thì kiểm tra thanh toán là "Not Paid"
    Khi bấm nút "Pay"
    Và bấm nút "Create Payment"
    Thì kiểm tra thanh toán là "Paid"
    Và kiểm tra tổng "Untaxed Amount" là "200000"

  Kịch bản: Thu tiền hóa đơn khách hàng làm hai đợt
    Biết mở menu "Accounting > Customers > Invoices"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty CP Demo Bình Minh"
    Và thêm dòng sản phẩm "Dịch vụ bảo trì hằng tháng" số lượng "1"
    Và lưu
    Và sửa dòng "Dịch vụ bảo trì hằng tháng > Price" là "400000"
    Và lưu
    Và bấm nút "Confirm"
    Và ghi nhớ số tiền đã thanh toán
    Khi bấm nút "Pay"
    Và nhập "Amount" là "100000"
    Và bấm nút "Create Payment"
    Thì kiểm tra thanh toán là "Partial"
    Và kiểm tra số tiền đã thanh toán tăng "100000"
    Khi bấm nút "Pay"
    Và bấm nút "Create Payment"
    Thì kiểm tra thanh toán là "Paid"

  Kịch bản: Trả tiền hóa đơn nhà cung cấp
    Biết mở menu "Accounting > Vendors > Bills"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và nhập "Bill Date" là "2026-01-15"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "2"
    Và lưu
    Và sửa dòng "Mực in (hộp) > Price" là "150000"
    Và lưu
    Và bấm nút "Confirm"
    Thì kiểm tra thanh toán là "Not Paid"
    Khi bấm nút "Pay"
    Và bấm nút "Create Payment"
    Thì kiểm tra thanh toán là "Paid"
    Và kiểm tra tổng "Untaxed Amount" là "300000"

  Kịch bản: Tạo credit note cho hóa đơn khách hàng
    Biết mở menu "Accounting > Customers > Invoices"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Dịch vụ tư vấn triển khai" số lượng "1"
    Và lưu
    Và sửa dòng "Dịch vụ tư vấn triển khai > Price" là "250000"
    Và lưu
    Và bấm nút "Confirm"
    Và bấm nút "Credit Note"
    Và bấm nút "Reverse"
    Thì kiểm tra trạng thái là "Draft"
    Và kiểm tra bút toán đảo
    Và kiểm tra trường "Customer" là "Công ty TNHH Demo An Phát"
    Và kiểm tra tổng "Untaxed Amount" là "250000"
