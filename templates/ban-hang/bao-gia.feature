# language: vi
Tính năng: Báo giá bán hàng

  @smoke
  Kịch bản: Tạo báo giá mới và lưu nháp
    Biết mở menu "Sales > Orders > Quotations"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Dịch vụ tư vấn triển khai" số lượng "1"
    Và lưu
    Thì kiểm tra trạng thái là "Quotation"
    Và kiểm tra trường "Customer" là "Công ty TNHH Demo An Phát"
    Và kiểm tra dòng "Dịch vụ tư vấn triển khai > Quantity" là "1"

  Kịch bản: Báo giá có nhiều dòng sản phẩm
    Biết mở menu "Sales > Orders > Quotations"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty CP Demo Bình Minh"
    Và thêm dòng sản phẩm "Máy in laser A4" số lượng "2"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "5"
    Và lưu
    Thì kiểm tra dòng "Máy in laser A4 > Quantity" là "2"
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "5"

  Kịch bản: Sửa số lượng dòng sản phẩm của báo giá
    Biết mở menu "Sales > Orders > Quotations"
    Khi bấm nút "New"
    Và nhập "Customer" là "Công ty TNHH Demo An Phát"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "3"
    Và lưu
    Khi sửa dòng "Mực in (hộp) > Quantity" là "8"
    Và lưu
    Thì kiểm tra dòng "Mực in (hộp) > Quantity" là "8"
