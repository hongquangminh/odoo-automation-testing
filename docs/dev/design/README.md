# Odoo QC — Bản mẫu UX/UI

Dev bắt đầu tại [HANDOFF.md](HANDOFF.md) để xem quyết định thiết kế, điểm tích hợp và tiêu chí nghiệm thu.

Mở `prototype.html` qua máy chủ HTTP cùng thư mục. Giữ `workflow.js`, `upgrades.js` và `evidence-demo.svg` cạnh HTML.

## Luồng có thể trải nghiệm

- Chọn dự án và môi trường; tạo dự án bằng nút riêng hiện với Admin hệ thống và Admin dự án.
- Lọc kịch bản theo bộ test, phân hệ, kết quả; thêm bộ test mẫu.
- Chọn file Gherkin, xem tên kịch bản rồi nhập vào dự án; từ chối file trùng tên.
- Chọn Excel: chỉ mô phỏng bước xem trước và thêm một hàng, chưa phân tích bảng tính.
- Chạy mô phỏng: tiến độ, bước hiện tại, dừng, trở về theo dõi từ trang khác, mở kết quả.
- Kết quả lỗi: mong đợi/thực tế, hình minh họa, gợi ý và log thu gọn.
- Dự án mới: thêm môi trường → thêm kịch bản → chạy thử.
- Cấu hình: trạng thái chưa lưu; ở lại, bỏ thay đổi hoặc lưu trước khi chuyển trang, tab hay dự án.
- Tài khoản QC toàn hệ thống tách khỏi quyền truy cập từng dự án.

## Giới hạn

Đây là bản mẫu, chưa tích hợp vào web chạy thật. Các lần chạy, hình bằng chứng và kết quả đều mô phỏng. Cấu hình, kịch bản và lịch sử mới chỉ giữ trong bộ nhớ của phiên trang; tải lại sẽ khôi phục dữ liệu mẫu. Không gửi yêu cầu tới Odoo/AI, không lưu mật khẩu hoặc API key. Bộ chuyển Admin hệ thống/Admin dự án/User chỉ mô phỏng UI, không thay thế phân quyền máy chủ.

## Kiểm tra đã thực hiện

Chromium ở desktop 1440px và mobile 390px: chạy hoàn tất/dừng, hiển thị lỗi, tạo dự án trống, lưu môi trường, thêm mẫu, nhập Gherkin, lưu kịch bản, cảnh báo chưa lưu, bỏ thay đổi, lưu và tiếp tục, dữ liệu riêng từng dự án/môi trường, giữ lịch sử khi đổi tên môi trường và ẩn quản trị với QC. Không ghi nhận lỗi JavaScript trong các luồng đã kiểm tra.

## Cập nhật theo source ngày 28/10/2026

Đối chiếu main `1825b97`. Chi tiết: [SOURCE-ALIGNMENT.md](SOURCE-ALIGNMENT.md).

- Tổng quan: bộ lọc 7/30/90 ngày, môi trường, chỉ số và phân hệ từ dữ liệu mô phỏng.
- Ba vai trò, dự án riêng, đổi vai trò/xóa tài khoản có xác nhận hậu quả.
- Lịch chạy: tạo/sửa/bật/tắt/xóa, giờ Việt Nam, ngày trong tuần, môi trường, tag, chỉ báo lỗi.
- Thông báo: Telegram, Zalo, Teams, webhook; lưu trạng thái, xóa kênh, gửi thử mô phỏng.
- AI: nhập mô tả/chọn tài liệu → xem bản nháp và cảnh báo → chỉnh sửa → lưu trong bộ test.
- Môi trường: kiểm tra kết nối mô phỏng, dữ liệu bộ mẫu, xóa kèm lịch liên quan.

Lịch không thực thi theo thời gian; AI trả bản nháp cố định; không gửi thông báo hoặc kết nối Odoo. Dashboard chỉ tổng hợp các lần chạy mẫu, chưa dựng biểu đồ theo ngày/flaky. Trường dữ liệu bộ mẫu minh họa cách trình bày, chưa thay placeholder khi sao chép mẫu.

Kiểm tra bổ sung ngày 28/10: Chromium desktop 1440px/mobile 390px; lịch thêm/sửa/bật/tắt/xóa, validation ngày, lưu trước chuyển tab, xóa môi trường kèm lịch; thông báo thiếu cấu hình/lưu/gửi thử; phân tách dự án theo ba vai trò; xác nhận đổi vai trò/xóa tài khoản; AI chuyển editor/lưu; chạy hoàn tất và bằng chứng lỗi. Không ghi nhận lỗi JavaScript ở các luồng này.

## Vòng cải tiến trải nghiệm

Dashboard có Cần xử lý và mở đúng lỗi; nhãn dự án chung/riêng; lịch hiển thị lần tiếp theo và tóm tắt trước lưu; AI có nguồn, xác nhận duyệt và trạng thái; menu Thêm kịch bản và menu mobile. Mở “Thử tình huống UX” ở cuối trang để trải nghiệm loading/mất kết nối/lưu lỗi/hết phiên/chưa được giao dự án, hoặc trạng thái chờ/thất bại của lịch đã tạo.

Giữ thêm `experience.js` cạnh HTML. File xem nhanh độc lập: `prototype-preview.html`. Tạo lại bằng `python3 docs/dev/design/build-preview.py`.

## Xử lý lỗi và bộ lọc

Kết quả → So sánh hai lần chạy (#127/#128 có dữ liệu mẫu) hoặc Chạy lại kịch bản lỗi. Chi tiết lỗi có liên kết ticket và tóm tắt sao chép. Kịch bản có lọc tag và bộ lọc cá nhân lưu theo dự án trong phiên. Các luồng này nằm trong `triage.js`; giữ file cạnh HTML khi dùng bản nhiều file. [USABILITY-TEST.md](USABILITY-TEST.md) là hướng dẫn buổi dùng thử QC/Admin trên web thật (bản mẫu chỉ để làm quen, xem phụ lục), [BIEN-BAN-R4.md](BIEN-BAN-R4.md) là mẫu biên bản; chưa phải kết quả nghiên cứu.

Kiểm tra vòng xử lý lỗi: Chromium desktop 1440px/mobile 390px; phân loại so sánh, URL ticket hợp lệ/không hợp lệ, dùng lại ticket, chạy lại tạo run mới và giữ snapshot gốc, lưu/áp dụng bộ lọc tag và tách tài khoản. Không ghi nhận lỗi JavaScript trong các luồng này.
