# language: vi
Tính năng: Lệnh sản xuất (Manufacturing Orders)

  @smoke
  Kịch bản: Tạo lệnh sản xuất nháp
    Biết mở menu "Manufacturing > Operations > Manufacturing Orders"
    Khi bấm nút "New"
    Và nhập "Product" là "Máy in laser A4"
    Và nhập "Quantity" là "2"
    Và lưu
    Thì kiểm tra trạng thái là "Draft"

  Kịch bản: Xác nhận lệnh sản xuất
    Biết mở menu "Manufacturing > Operations > Manufacturing Orders"
    Khi bấm nút "New"
    Và nhập "Product" là "Máy in laser A4"
    Và nhập "Quantity" là "1"
    Và lưu
    Khi bấm nút "Confirm"
    Thì kiểm tra trạng thái là "Confirmed"

  Kịch bản: Hoàn thành lệnh sản xuất
    Biết mở menu "Manufacturing > Operations > Manufacturing Orders"
    Khi bấm nút "New"
    Và nhập "Product" là "Máy in laser A4"
    Và nhập "Quantity" là "1"
    Và lưu
    Khi bấm nút "Confirm"
    Và bấm nút "Produce All"
    Và bấm nút "Ok"
    Thì kiểm tra trạng thái là "Done"

  Kịch bản: Hủy lệnh sản xuất
    Biết mở menu "Manufacturing > Operations > Manufacturing Orders"
    Khi bấm nút "New"
    Và nhập "Product" là "Mực in (hộp)"
    Và nhập "Quantity" là "1"
    Và lưu
    Khi bấm nút "Confirm"
    Và bấm nút "Cancel"
    Và bấm nút "Confirm"
    Thì kiểm tra trạng thái là "Cancelled"
