# language: vi
Tính năng: Điểm bán hàng (Point of Sale) - bán tại quầy

  Kịch bản: Bán tại quầy trả tiền mặt
    Biết mở quầy "Cửa Hàng POS"
    Khi chọn sản phẩm "Mực in (hộp)" số lượng "2"
    Và chọn sản phẩm "Máy in laser A4" số lượng "1"
    Và thanh toán bằng "Cash"
    Và đóng quầy
    Thì kiểm tra phiên quầy "Cửa Hàng POS" đã đóng và ghi sổ

  Kịch bản: Bán tại quầy quẹt thẻ
    Biết mở quầy "Cửa Hàng POS"
    Khi chọn sản phẩm "Màn hình 24 inch" số lượng "1"
    Và thanh toán bằng "Card"
    Và đóng quầy
    Thì kiểm tra phiên quầy "Cửa Hàng POS" đã đóng và ghi sổ
