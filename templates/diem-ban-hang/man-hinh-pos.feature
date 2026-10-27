# language: vi
Tính năng: Điểm bán hàng (Point of Sale) - kiểm tra màn hình

  @smoke
  Kịch bản: Bảng điều khiển có cửa hàng và nút mở quầy
    Biết mở menu "Point of Sale > Dashboard"
    Thì kiểm tra thấy chữ "Cửa Hàng POS"
    Và kiểm tra thấy chữ "Open Register"

  Kịch bản: Mở danh sách phiên bán hàng
    Biết mở menu "Point of Sale > Orders > Sessions"
    Thì kiểm tra thấy chữ "Session ID"

  Kịch bản: Mở danh sách thanh toán
    Biết mở menu "Point of Sale > Orders > Payments"
    Thì kiểm tra thấy chữ "Payment Method"
