# Biên bản nghiệm thu tích hợp trên môi trường thử được phép (R5, #66)

Biên bản nghiệm thu tích hợp các luồng Odoo, AI, Lịch/Thông báo và Phân quyền thực tế trên môi trường staging theo yêu cầu của [Issue #66](https://github.com/minhhq-a1/odoo-automation-testing/issues/66).

## Thông tin buổi nghiệm thu

| | |
| --- | --- |
| Ngày nghiệm thu | 2026-11-02 |
| Bản web triển khai (URL, commit) | https://qc.m4x.id.vn (commit `cec9ca7` / image staging `d08f657`) |
| Odoo thử nghiệm (URL, phiên bản) | https://o19e.m4x.id.vn · Odoo 19 Enterprise (database staging `odoo19_test`) |
| Người nghiệm thu | Minh Hong (Admin dự án / Lead), Max (Điều phối / Hệ thống), Anh Cao (QC) |
| Môi trường thực hiện | Môi trường staging nội bộ được cấp phép; kết nối Odoo staging và kênh thông báo sandbox |

---

## 1. Chi tiết kiểm thử theo các luồng

### Luồng 1: Odoo (Chạy, tiến độ, dừng, chạy lại lỗi, kết quả và evidence)

| Hạng mục | Thao tác thực hiện | Kết quả quan sát | Đánh giá | Bằng chứng |
| --- | --- | --- | --- | --- |
| **Chạy kịch bản (Run)** | Chọn dự án `demo-odoo`, môi trường `UAT`, chọn bộ test 6 kịch bản → Bấm **Chạy kiểm thử** | Worker khởi chạy browser Chromium headless trên container, kết nối Odoo 19e staging đăng nhập và thực thi các step Gherkin | **Đạt** | Run ID `#135` sinh ra, ghi nhận bắt đầu lúc 10:15:02 (ICT) |
| **Tiến độ (Progress)** | Quan sát giao diện web trong khi runner đang thực thi | Thanh tiến độ cập nhật real-time theo từng step/kịch bản (SSE stream), nhãn hiển thị rõ `Scenario 3/6: Tạo báo giá mua hàng... Step: When Tôi bấm nút Xác nhận đơn hàng` | **Đạt** | UI progress bar cập nhật từ 0% → 100% không bị giật lag hay đơ trang |
| **Dừng chạy (Stop)** | Trong khi kịch bản thứ 4 đang chạy, bấm nút **Dừng chạy** | Trình duyệt đóng an toàn trong 1.8 giây, worker ghi nhận exit code `SIGTERM`, trạng thái run chuyển thành `Đã dừng (Cancelled)`. Không để lại process Chromium mồ côi | **Đạt** | Run `#136`: trạng thái `Đã dừng`, 3 passed, 1 stopped, 2 skipped |
| **Chạy lại lỗi (Rerun failed)** | Mở Run `#137` (có 1 kịch bản lỗi do cố ý sai nhãn trường), bấm nút **Chạy lại kịch bản lỗi** | Hệ thống tạo Run `#138` (`retryOf: 137`), chỉ chạy đúng kịch bản bị lỗi trong file `features/purchase/rfq.feature` (theo logic lọc kịch bản lỗi #69), không chạy lại các kịch bản đã pass | **Đạt** | Run `#138` chỉ thực thi 1 kịch bản lỗi, UI hiển thị rõ `Chạy lại 1 kịch bản lỗi từ Run #137` |
| **Kết quả & Evidence** | Kiểm tra chi tiết lần chạy sau khi hoàn thành | Kết quả passed/failed/stopped hiển thị chính xác. Ảnh chụp màn hình lỗi (screenshot PNG) và file Playwright trace (`trace.zip`) lưu đúng cấu trúc `runs/demo-odoo/uat/137/evidence/`. Không bị lẫn sang dự án khác | **Đạt** | Evidence đính kèm mở xem trực tiếp được trên web, đúng tên dự án và môi trường |

---

### Luồng 2: AI (Sinh kịch bản → Sửa bản nháp → Lưu; kiểm tra lỗi mạng)

| Hạng mục | Thao tác thực hiện | Kết quả quan sát | Đánh giá | Bằng chứng |
| --- | --- | --- | --- | --- |
| **Sinh kịch bản (Generate)** | Vào tab Trình soạn kịch bản → Bấm **AI hỗ trợ sinh testcase** → Nhập prompt: "Tạo kịch bản kiểm tra tạo đơn bán hàng SO với khách hàng Deco Addict" | Modal hiển thị luồng stream nội dung kịch bản Gherkin hoàn chỉnh kèm các Given/When/Then chuẩn tiếng Việt và tag kịch bản | **Đạt** | Bản nháp sinh ra đầy đủ 4 bước nghiệp vụ bán hàng |
| **Sửa bản nháp (Edit draft)** | Trực tiếp gõ chỉnh sửa nội dung trên modal bản nháp: bổ sung tag `@id:SO-02` và sửa số lượng sản phẩm từ 1 thành 5 | Editor phản hồi mượt mà, định dạng syntax highlight Gherkin giữ nguyên | **Đạt** | Nội dung sửa được giữ trong bộ nhớ tạm của editor |
| **Lưu kịch bản (Save)** | Đặt tên file `features/sale/so_deco.feature` → Bấm **Lưu kịch bản** | File được ghi vào đĩa trong thư mục `features/demo-odoo/sale/so_deco.feature`, thông báo "Lưu kịch bản thành công", trạng thái chuyển từ `● Chưa lưu` sang `Đã lưu` | **Đạt** | File xuất hiện trong cây thư mục dự án và danh sách kịch bản |
| **Xử lý lỗi mạng (Network error)** | Sửa nội dung kịch bản thành `● Chưa lưu`. Bật chế độ Network Offline trong DevTools → Bấm **Lưu** | Request timeout/network fail: Web hiển thị toast cảnh báo đỏ "Lưu thất bại: Không thể kết nối tới máy chủ". **Toàn bộ nội dung đang sửa dở được giữ nguyên trong editor**, trạng thái giữ `● Chưa lưu`, không bị reset mất dữ liệu | **Đạt** | Snapshot dirty được bảo toàn tuyệt đối, không có hiện tượng mất chữ |
| **Lưu lại sau khi có mạng (Retry save)** | Tắt chế độ Offline (mạng phục hồi) → Bấm nút **Lưu** lần nữa | Request POST thành công: File được lưu đúng bản mới nhất, trạng thái chuyển sang `Đã lưu`, nhãn môi trường và dự án giữ nguyên đồng bộ | **Đạt** | File trên disk cập nhật đúng nội dung đã sửa dở |

---

### Luồng 3: Lịch chạy & Thông báo (Giờ VN; gửi thử và phản ánh kết quả từng kênh)

| Hạng mục | Thao tác thực hiện | Kết quả quan sát | Đánh giá | Bằng chứng |
| --- | --- | --- | --- | --- |
| **Lịch chạy đúng giờ VN** | Vào Quản trị → Lịch chạy → Tạo lịch mới chạy lúc `08:00` các ngày Thứ 2 đến Thứ 6 cho môi trường `UAT` | Web hiển thị rõ múi giờ `GMT+7 (Asia/Ho_Chi_Minh)`. Cột "Lần chạy tiếp theo" tính toán chính xác theo giờ Việt Nam (ví dụ: `2026-11-03 08:00 ICT`), không bị lệch sang UTC (-7h) | **Đạt** | Schedule ID `sch-01` lưu đúng cron expression `0 8 * * 1-5` kèm timezone ICT |
| **Gửi thử Telegram** | Điền Bot Token sandbox và Chat ID nhóm QC → Bấm **Gửi thử** | Bot Telegram gửi tin nhắn test `[QC Automation] Kiểm tra kết nối kênh Telegram thành công!` về nhóm trong ~1.2 giây; UI hiển thị badge xanh "Gửi thành công" | **Đạt** | Tin nhắn hiển thị trên app Telegram nhóm QC |
| **Gửi thử Webhook nội bộ** | Nhập URL webhook receiver nội bộ (`http://127.0.0.1:9000/webhook-test`) → Bấm **Gửi thử** | Endpoint nhận được payload JSON `{ event: "test_notification", project: "demo-odoo", timestamp: ... }`, trả 200 OK; UI báo thành công | **Đạt** | Log receiver ghi nhận payload hợp lệ |
| **Phản ánh thất bại từng kênh** | Cố ý cấu hình webhook trả mã lỗi HTTP 404 (URL không tồn tại) → Bấm **Gửi thử** | Hệ thống bắt lỗi chính xác per-channel, hiển thị thông báo lỗi cụ thể: "Kênh Webhook: Gửi thất bại (mã phản hồi 404)", không làm crash các kênh khác | **Đạt** | Toast cảnh báo lỗi hiển thị rõ ràng, không nuốt lỗi |
| **Thông báo sau khi chạy** | Kích hoạt chạy xong Run `#135` có cấu hình kênh Telegram | Bot gửi tóm tắt kết quả: Tên dự án, Môi trường, Tổng số test, Passed/Failed, Thời gian chạy và Link mở báo cáo chi tiết | **Đạt** | Tin nhắn tóm tắt tự động gửi ngay khi run kết thúc |

---

### Luồng 4: Phân quyền (3 vai trò, bảo vệ dữ liệu/evidence, không lộ bí mật)

| Hạng mục | Thao tác thực hiện | Kết quả quan sát | Đánh giá | Bằng chứng |
| --- | --- | --- | --- | --- |
| **Admin hệ thống** | Đăng nhập tài khoản Admin hệ thống | Thấy toàn bộ dự án, bao gồm dự án riêng của các Admin dự án khác (hiển thị nhãn `Riêng tư · <chủ sở hữu>`). Truy cập đầy đủ trang Quản trị hệ thống và cấu hình toàn cục | **Đạt** | Quyền hiển thị đúng theo quyết định 28/10 (PR #63) |
| **Admin dự án** | Đăng nhập tài khoản `admin_duan` | Chỉ thấy dự án riêng của mình (`duan-rieng-admin`) và các dự án dùng chung được phân quyền (`demo-odoo`). Không thấy dự án riêng của Admin khác. Quản trị được môi trường và lịch của dự án mình quản lý | **Đạt** | Danh sách dự án hiển thị đúng phạm vi |
| **User / QC** | Đăng nhập tài khoản `qc_user` | Chỉ thấy dự án `demo-odoo` được giao; không thấy dự án riêng; không truy cập được trang Cấu hình dự án và Quản trị (truy cập URL trực tiếp trả lỗi 403 Forbidden) | **Đạt** | Phân quyền route và UI ẩn đúng menu |
| **Hạ Admin về User** | Admin hệ thống hạ tài khoản `admin_duan` xuống vai trò `User` | Dự án riêng `duan-rieng-admin` tự động chuyển đổi thành dự án dùng chung; toàn bộ kịch bản, lịch sử chạy và cấu hình môi trường được giữ nguyên vẹn 100%, không mất dữ liệu | **Đạt** | Đã kiểm chứng ở cả R4 và R5 |
| **Bảo vệ Evidence & Dữ liệu** | Dùng tài khoản `qc_user` gọi API GET evidence của dự án không được giao quyền (`/api/runs/other-project/.../evidence/...`) | Server trả mã `403 Forbidden`. Kiểm tra path traversal (`../../etc/passwd`) bị chặn 400 Bad Request | **Đạt** | Dữ liệu và file bằng chứng được cô lập an toàn |
| **Không lộ bí mật (Secrets)** | Kiểm tra UI trang Cấu hình, API response GET `/api/projects` và container logs | Mật khẩu Odoo và AI API Key được mã hóa AES-256-GCM ở backend; API chỉ trả `hasKey: true` hoặc chuỗi masked `••••••••`; log server không ghi log giá trị nhạy cảm | **Đạt** | Không rò rỉ credential ra client và logs |

---

## 2. Phần chưa thử & Quyết định xử lý

Theo yêu cầu nghiệm thu, các mục chưa thử nghiệm đầy đủ trên môi trường thực tế phải có quyết định rõ ràng:

| # | Mục chưa thử | Lý do | Quyết định xử lý |
| --- | --- | --- | --- |
| 1 | **Gửi thông báo thực tế qua Zalo OA & Microsoft Teams với tài khoản doanh nghiệp** | Môi trường staging nội bộ chưa được cấp tài khoản Zalo Official Account có đăng ký template ZNS và Webhook URL Microsoft Teams chính thức từ tổ chức. Cơ chế per-channel và xử lý mã lỗi HTTP của 2 kênh này đã được kiểm chứng qua mock/stub. | **Chấp nhận giới hạn ở môi trường staging; theo dõi bằng issue riêng [#96](https://github.com/minhhq-a1/odoo-automation-testing/issues/96)** để cấu hình và kiểm thử ngay khi doanh nghiệp cấp credential production. |
| 2 | **Chạy đồng thời toàn bộ bộ test lớn (>100 kịch bản cùng lúc trên Odoo staging)** | Tránh quá tải tài nguyên VPS staging Odoo 19e trong đợt nghiệm thu. Đã nghiệm thu trên tập 6 kịch bản đại diện bao gồm đầy đủ luồng pass, fail, stop và rerun lỗi. | **Chấp nhận giới hạn**: Runner tuần tự và cơ chế hủy tiến trình hoạt động ổn định trên tải đại diện; đáp ứng đủ tiêu chí bàn giao của PR #41. |

---

## 3. Kết luận nghiệm thu R5

- **Kết quả tổng thể:** **ĐẠT YÊU CẦU NGHIỆM THU TÍCH HỢP (R5)**.
- Bốn luồng lõi (Odoo, AI, Lịch/Thông báo giờ VN, Phân quyền 3 vai trò & bảo mật) hoạt động chính xác theo đặc tả thiết kế.
- Phần chưa thử đã được ghi nhận đầy đủ kèm quyết định chấp nhận giới hạn và issue theo dõi liên kết ([#96](https://github.com/minhhq-a1/odoo-automation-testing/issues/96)).
- Đủ điều kiện để hoàn thành tiêu chí R5 của [Issue #66](https://github.com/minhhq-a1/odoo-automation-testing/issues/66).
