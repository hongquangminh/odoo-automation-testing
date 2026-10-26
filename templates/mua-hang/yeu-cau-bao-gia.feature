# language: vi
Tính năng: Yêu cầu báo giá nhà cung cấp (RFQ)

  @smoke
  Kịch bản: Tạo RFQ mới và lưu nháp
    Biết mở menu "Purchase > Orders > Requests for Quotation"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "5"
    Và lưu
    Thì kiểm tra trạng thái là "RFQ"
    Và kiểm tra trường "Vendor" là "Nhà cung cấp Demo HN"
    Và kiểm tra dòng "Mực in (hộp) > Quantity" là "5"

  Kịch bản: RFQ có nhiều dòng sản phẩm
    Biết mở menu "Purchase > Orders > Requests for Quotation"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Công ty TNHH Vật tư Demo An Phát"
    Và thêm dòng sản phẩm "Máy in laser A4" số lượng "2"
    Và thêm dòng sản phẩm "Màn hình 24 inch" số lượng "4"
    Và lưu
    Thì kiểm tra dòng "Máy in laser A4 > Quantity" là "2"
    Và kiểm tra dòng "Màn hình 24 inch > Quantity" là "4"

  Kịch bản: Hủy RFQ
    Biết mở menu "Purchase > Orders > Requests for Quotation"
    Khi bấm nút "New"
    Và nhập "Vendor" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Mực in (hộp)" số lượng "1"
    Và lưu
    Khi bấm nút "Cancel"
    Thì kiểm tra trạng thái là "Cancelled"
