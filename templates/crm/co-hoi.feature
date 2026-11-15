# language: vi
Tính năng: Cơ hội bán hàng (CRM)

  @smoke
  Kịch bản: Tạo cơ hội mới
    Biết mở menu "CRM > Sales > My Pipeline"
    Khi bấm nút "List View"
    Và bấm nút "New"
    Và nhập "Contact" là "Công ty TNHH Demo An Phát"
    Và nhập "Expected Revenue" là "10000000"
    Và lưu
    Thì kiểm tra trạng thái là "New"
    Và kiểm tra trường "Contact" là "Công ty TNHH Demo An Phát"
    Và kiểm tra trường "Expected Revenue" là "10000000"

  Kịch bản: Chuyển cơ hội qua các giai đoạn
    Biết mở menu "CRM > Sales > My Pipeline"
    Khi bấm nút "List View"
    Và bấm nút "New"
    Và nhập "Contact" là "Công ty CP Demo Bình Minh"
    Và lưu
    Khi bấm nút "Qualified"
    Thì kiểm tra trạng thái là "Qualified"
    Khi bấm nút "Proposition"
    Thì kiểm tra trạng thái là "Proposition"

  Kịch bản: Chốt thắng cơ hội
    Biết mở menu "CRM > Sales > My Pipeline"
    Khi bấm nút "List View"
    Và bấm nút "New"
    Và nhập "Contact" là "Công ty TNHH Demo Hoàng Long"
    Và lưu
    Khi bấm nút "Won"
    Thì kiểm tra trạng thái là "Won"

  Kịch bản: Tạo báo giá từ cơ hội
    Biết mở menu "CRM > Sales > My Pipeline"
    Khi bấm nút "List View"
    Và bấm nút "New"
    Và nhập "Contact" là "Công ty CP Demo Thịnh Vượng"
    Và lưu
    Khi bấm nút "New Quotation"
    Thì kiểm tra trường "Customer" là "Công ty CP Demo Thịnh Vượng"
    Khi thêm dòng sản phẩm "Máy in laser A4" số lượng "1"
    Và lưu
    Và quay lại màn hình trước
    Thì kiểm tra nút thống kê "Quotations" là "1"
