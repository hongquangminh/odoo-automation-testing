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

  Kịch bản: Sản xuất theo định mức tiêu hao nguyên vật liệu
    Biết mở menu "Inventory > Operations > Receipts"
    Khi bấm nút "New"
    Và nhập "Receive From" là "Nhà cung cấp Demo HN"
    Và thêm dòng sản phẩm "Hàng tồn kho Demo" số lượng "10"
    Và lưu
    Và bấm nút "Mark as Todo"
    Và bấm nút "Validate"
    Thì kiểm tra trạng thái là "Done"
    Khi mở menu "Manufacturing > Operations > Manufacturing Orders"
    Và ghi nhớ tồn kho của "Hàng tồn kho Demo"
    Và bấm nút "New"
    Và nhập "Product" là "Thành phẩm lắp ráp Demo"
    Và nhập "Quantity" là "2"
    Và lưu
    Và bấm nút "Confirm"
    Và bấm nút "Produce All"
    Thì kiểm tra trạng thái là "Done"
    Và kiểm tra tồn kho của "Hàng tồn kho Demo" thay đổi "-6"
