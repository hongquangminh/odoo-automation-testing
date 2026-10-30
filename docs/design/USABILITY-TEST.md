# Kịch bản dùng thử cùng QC và Admin

Mục tiêu: kiểm chứng mức dễ hiểu và thao tác của prototype trước khi dev tích hợp. Chưa thực hiện thử nghiệm với người dùng thật. Chủ dự án mời một QC và một Admin; không cần dữ liệu/mật khẩu thật.

Mở `prototype-preview.html`. Mỗi người bắt đầu bằng tải lại trang; mọi trạng thái chỉ giữ trong phiên. Thời lượng đề xuất: 15–20 phút/người. Người quan sát không chỉ sẵn nút; ghi lại cách người dùng tìm và điểm họ phân vân.

| Người thử | Nhiệm vụ | Dấu hiệu hoàn thành |
| --- | --- | --- |
| QC | Từ Tổng quan, tìm lỗi cần xử lý và xác định môi trường/bước lỗi | Mở đúng evidence, đọc được dự án và UAT |
| QC | So sánh #127 với #128 | Nhận biết một lỗi mới, một lỗi đã hết; không nhầm thứ tự |
| QC | Chạy lại kịch bản lỗi của #128 | Hiểu chỉ chạy test lỗi trên UAT, tạo run mới; run cũ vẫn còn |
| QC | Liên kết ticket mẫu rồi sao chép tóm tắt | Tìm thấy ticket ở lần chạy lại cùng kịch bản/môi trường; không nghĩ hệ thống đã tạo ticket thật |
| QC | Lọc @smoke + Có lỗi, lưu tên “Smoke lỗi UAT”, bỏ lọc rồi áp dụng lại | Khôi phục đúng môi trường và điều kiện; hiểu bộ lọc cá nhân |
| Admin | Tạo lịch ngày làm việc, kiểm tra giờ/lần tiếp theo/nơi nhận | Phát hiện nếu chưa cấu hình kênh thông báo |
| Admin | Đổi sang Admin dự án, kiểm tra phạm vi | **Tạm hoãn đến khi bản mẫu được cập nhật.** Bản mẫu (`prototype-preview.html`) vẫn mô phỏng quyền cũ: Admin hệ thống không thấy dự án riêng, hạ về User xóa dữ liệu riêng. Yêu cầu production (quyết định 28/10, PR #63): Admin hệ thống thấy dự án riêng; hạ về User thì dự án riêng thành dự án chung, không mất dữ liệu. Không chấm nhiệm vụ này trên bản mẫu hiện tại; người tham gia làm theo giao diện là không sai |
| Cả hai | Sửa tên dự án (Admin), chọn tình huống Lưu thất bại rồi thử lại | Nội dung được giữ; phân biệt chưa lưu/đã lưu |
| Cả hai | Mở menu và tìm Kết quả trên điện thoại | Không cần đoán có điều hướng cuộn ngang |

Ghi cho mỗi nhiệm vụ: hoàn thành không trợ giúp / có trợ giúp / chưa hoàn thành; thời gian; chỗ bấm nhầm; câu nói nguyên văn; mức tự tin 1–5. Hỏi cuối buổi: “Chỗ nào khiến anh/chị không chắc thao tác có đúng không?”

Ưu tiên sửa lỗi dẫn tới chọn sai môi trường, hiểu sai mất dữ liệu hoặc nhầm trạng thái đã lưu/đã chạy. Không dùng thời gian của hai người làm kết luận thống kê. Phân biệt lỗi prototype (dữ liệu mô phỏng, không backend) với vấn đề UX.
