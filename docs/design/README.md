# Odoo QC — Bản mẫu UX/UI

Dev bắt đầu tại [HANDOFF.md](HANDOFF.md) để xem quyết định thiết kế, điểm tích hợp và tiêu chí nghiệm thu.

Mở `prototype.html` qua máy chủ HTTP cùng thư mục. Giữ `workflow.js` và `evidence-demo.svg` cạnh HTML.

## Luồng có thể trải nghiệm

- Chọn dự án và môi trường; tạo dự án bằng nút riêng chỉ hiện với Admin.
- Lọc kịch bản theo bộ test, phân hệ, kết quả; thêm bộ test mẫu.
- Chọn file Gherkin, xem tên kịch bản rồi nhập vào dự án; từ chối file trùng tên.
- Chọn Excel: chỉ mô phỏng bước xem trước và thêm một hàng, chưa phân tích bảng tính.
- Chạy mô phỏng: tiến độ, bước hiện tại, dừng, trở về theo dõi từ trang khác, mở kết quả.
- Kết quả lỗi: mong đợi/thực tế, hình minh họa, gợi ý và log thu gọn.
- Dự án mới: thêm môi trường → thêm kịch bản → chạy thử.
- Cấu hình: trạng thái chưa lưu; ở lại, bỏ thay đổi hoặc lưu trước khi chuyển trang, tab hay dự án.
- Tài khoản QC toàn hệ thống tách khỏi quyền truy cập từng dự án.

## Giới hạn

Đây là bản mẫu, chưa tích hợp vào web chạy thật. Các lần chạy, hình bằng chứng và kết quả đều mô phỏng. Cấu hình, kịch bản và lịch sử mới chỉ giữ trong bộ nhớ của phiên trang; tải lại sẽ khôi phục dữ liệu mẫu. Không gửi yêu cầu tới Odoo/AI, không lưu mật khẩu hoặc API key. Bộ chuyển Admin/QC chỉ mô phỏng UI, không thay thế phân quyền máy chủ.

## Kiểm tra đã thực hiện

Chromium ở desktop 1440px và mobile 390px: chạy hoàn tất/dừng, hiển thị lỗi, tạo dự án trống, lưu môi trường, thêm mẫu, nhập Gherkin, lưu kịch bản, cảnh báo chưa lưu, bỏ thay đổi, lưu và tiếp tục, dữ liệu riêng từng dự án/môi trường, giữ lịch sử khi đổi tên môi trường và ẩn quản trị với QC. Không ghi nhận lỗi JavaScript trong các luồng đã kiểm tra.
