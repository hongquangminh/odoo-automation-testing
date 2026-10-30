# Đối chiếu thiết kế với source

Ngày 28/10/2026. GitHub main: `1825b97c1161a3c0aade75516c925912c9f122ed` (PR #40). Đã kiểm tra lại đầu nhánh từ GitHub, không dùng bản checkout cũ làm chuẩn. Thay đổi chỉ ở `docs/design/`.

| Source hiện tại | Bổ sung trong thiết kế | Giới hạn / yêu cầu tích hợp |
| --- | --- | --- |
| `web/projects.mjs`: visible, selfManaged; `web/server.mjs`: /api/state, canConfig | Ba vai trò xem trước, bộ chọn dự án theo phạm vi, Admin dự án được cấu hình/tạo dự án riêng | Backend quyết định quyền. Admin hệ thống thấy mọi dự án, kể cả dự án có owner (quyết định 28/10, PR #63). Bộ chọn xem vai trò chỉ dành cho prototype |
| `web/settings.html`: renderUsers, /users/role; `web/projects.mjs`: setRole/deleteUser | Cột vai trò, phạm vi, đổi mật khẩu và Xóa cùng dòng; xác nhận nâng/hạ vai trò và xóa tài khoản | Hạ vai trò chuyển dự án riêng thành dự án chung và giao lại cho chính tài khoản đó, không xóa dữ liệu (PR #63); xóa owner vẫn purge dự án riêng và dữ liệu. Tài khoản .env không sửa vai trò/xóa. Chặn khi đang chạy; cần xử lý lỗi server |
| `web/settings.html`: schForm/renderSchedules; `web/projects.mjs`: saveSchedule | Tab Lịch chạy: tên, envId, tag, time, days, onlyFail, enabled; thêm/sửa/bật/tắt/xóa | Giờ Asia/Ho_Chi_Minh; ít nhất một ngày; tag thật lấy từ project. Hai tag ở prototype là ví dụ; scheduler không chạy trong bản mẫu |
| `web/server.mjs`: scheduler; `web/schedule.mjs`: dueSlot | Giải thích chờ tối đa 3 giờ nếu đang có lần chạy khác; trạng thái lần gần nhất | Production phải hiện kết quả/thông báo lỗi chờ từ server, không suy ra bằng timer client |
| `web/schedule.mjs`: CHANNEL_INFO/sendNotify; settings renderNotify | Tab Thông báo cùng phạm vi dự án: Telegram, Zalo, Teams Workflows, webhook; lưu trước gửi thử; xóa kênh | Tab riêng là lựa chọn UX để dễ tìm. Backend hiện để trong Lịch chạy. Giữ payload/field chính xác từ CHANNEL_INFO, báo kết quả từng kênh; không gửi thật trong prototype |
| `web/generate.html`, `web/ai-generate.mjs`; POST /api/generate | Điều hướng Sinh kịch bản AI; input .xlsx/.csv/.txt/.md hoặc dán văn bản; bản nháp/cảnh báo menu; mở editor để lưu | Đầu ra mẫu cố định, không parse hoặc gọi AI. Production giữ streaming, trạng thái AI chưa cấu hình, lỗi, warnings, menusKnown, kiểm tra file trùng trước ghi đè |
| `web/dashboard.html`, GET /api/dashboard | Tổng quan, 7/30/90 ngày, tất cả/môi trường đang chọn, tỷ lệ đạt, số lần/lượt, phân hệ, kịch bản lỗi và lịch sử | Prototype tổng hợp dữ liệu run mẫu; chưa dựng biểu đồ theo ngày hay thuật toán flaky. Giữ các phần này cùng định nghĩa metric từ backend khi triển khai |
| `web/settings.html`: envForm, slot groups; POST /admin/env/test | Kiểm tra kết nối có phản hồi; dữ liệu mẫu dưới form; xóa môi trường có cảnh báo xóa lịch liên quan | Tên trường mẫu là ví dụ; production sinh trường theo manifest. Để trống dùng demo, chỉ áp dụng bản sao mẫu mới. Prototype chưa thay placeholder |
| `web/index.html`: history tags/by, reports/export | Kết quả và lịch sử trong cùng ngôn ngữ giao diện | Giữ nhãn nguồn chạy lịch, tag, report/log/trace và Excel thật. CSV của prototype chỉ là tải dữ liệu mô phỏng, không thay API xuất Excel |

## Hành vi cần giữ khi dev tích hợp

- Chỉ lấy danh sách dự án được server trả về; không tải dự án riêng rồi lọc bằng CSS. Khi không có quyền/dự án, dùng trạng thái trống; không tự chọn dự án ngoài phạm vi.
- Không xóa dự án cuối cùng của cùng chủ sở hữu. Xóa môi trường xóa lịch dùng môi trường đó. Xóa lịch không xóa lịch sử.
- Chuyển scope phải hủy/loại bỏ phản hồi cũ; không để bản nháp AI hay cấu hình của dự án trước xuất hiện trong dự án sau.
- Lưu thành công mới bỏ dirty state. Các panel mới dùng cùng cơ chế ở lại/bỏ/lưu trước chuyển trang. Gửi thử dùng cấu hình đã lưu.
- Token/mật khẩu/URL webhook thật không trả lại client; chỉ cờ đã lưu. Prototype xóa giá trị nhập sau thao tác và không gọi dịch vụ ngoài.
- Nâng cấp UI không được bỏ login/logout, trợ giúp, gợi ý Odoo, keyword validation, AI review hiện có. Các chức năng này không được làm lại toàn bộ trong lần bổ sung thiết kế này.

## Cách xem nhanh

1. Admin hệ thống → Cấu hình → Lịch chạy → tạo lịch; sang Thông báo → lưu kênh → gửi thử mô phỏng.
2. Chuyển Admin dự án → thấy dự án riêng trống, không thấy Tài khoản/Quyền truy cập; tạo dự án riêng mới.
3. Trở về Admin hệ thống → bản mẫu hiện chỉ hiện dự án chung (mô phỏng quyền cũ, chưa cập nhật). Production theo quyết định 28/10 (PR #63) thấy cả dự án riêng vừa tạo.
4. Tài khoản → đổi qc.binh thành Admin dự án, thử hạ về User để xem cảnh báo; có thể Hủy. Cảnh báo xóa vĩnh viễn trong bản mẫu là hành vi cũ; production chuyển dự án riêng thành dự án chung, không xóa dữ liệu.
5. User → Sinh kịch bản AI → nhập mô tả → xem cảnh báo → mở editor và lưu.
6. Tổng quan → thay khoảng ngày/môi trường; dữ liệu chỉ phản ánh các run mô phỏng hoàn tất.

Các lựa chọn riêng của thiết kế: tách Tài khoản toàn hệ thống khỏi Quyền truy cập dự án; tách Thông báo thành tab; giữ Tạo dự án ở nhóm sau hai bộ chọn; bước AI mở editor trước lưu. Đây là tổ chức UX, không phải yêu cầu thay backend.
