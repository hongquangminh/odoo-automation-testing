# Bàn giao triển khai UX/UI Odoo QC

## Bắt đầu

Đây là thiết kế đã trao đổi với chủ dự án và prototype để tham chiếu. Triển khai vào ứng dụng hiện có; không thay ứng dụng bằng prototype hoặc coi dữ liệu mô phỏng là kết quả thật.

```bash
python3 -m http.server 4173 --directory docs/dev/design
```

Mở `http://localhost:4173/prototype.html`. Không cần cài thư viện để xem bản mẫu. `prototype.html`, `workflow.js`, `upgrades.js` và `evidence-demo.svg` phải ở cùng thư mục.

## Quyết định thiết kế đã thống nhất

- Giữ tiếng Việt, vàng A1 `#ffb700`, chữ `#212121`, nền sáng; ưu tiên rõ thao tác và dễ đọc.
- Thanh trên: **Dự án → Môi trường | ＋ Tạo dự án**. Hai bộ chọn nằm cạnh nhau; nút tạo ở nhóm riêng, nhìn thấy trực tiếp và dành cho Admin hệ thống và Admin dự án.
- Cấu hình dự án chỉ quản lý dự án đang chọn: thông tin, môi trường, quyền truy cập (Admin hệ thống), AI, lịch chạy và thông báo.
- Tài khoản QC là quản trị toàn hệ thống; cấp quyền QC thuộc từng dự án. Hai phạm vi tách riêng.
- Bộ test giúp chọn nhóm kịch bản; có bộ mẫu, nhập Excel/Gherkin và trình soạn thảo.
- Khi chạy: hiện dự án/môi trường, tiến độ, bước hiện tại, khả năng quay lại theo dõi và mở kết quả.
- Kết quả lỗi: bước thất bại, mong đợi/thực tế, ảnh bằng chứng, gợi ý; log kỹ thuật thu gọn.
- Cấu hình có trạng thái chưa lưu, lưu thành công/thất bại; cảnh báo khi chuyển trang, tab, môi trường hoặc dự án.
- Dự án mới đi theo ba bước: thêm môi trường → thêm kịch bản → chạy thử.

## Phạm vi tích hợp

Prototype tập trung vào các luồng chính, không phải danh mục đầy đủ mọi tính năng production. Giữ các chức năng đang có như đăng nhập/đăng xuất, dashboard, xuất Excel, lịch sử/báo cáo/trace, gợi ý từ Odoo, kiểm tra AI, dữ liệu mẫu theo môi trường, lịch chạy và thông báo.

Đã đối chiếu main `1825b97c1161a3c0aade75516c925912c9f122ed` ngày 28/10/2026. Bản mẫu đã bổ sung lịch chạy, Telegram/Zalo/Teams/webhook, ba vai trò và dự án riêng, sinh kịch bản AI, tổng quan, kiểm tra kết nối và dữ liệu bộ mẫu. Xem [SOURCE-ALIGNMENT.md](SOURCE-ALIGNMENT.md) để phân biệt hành vi đã thiết kế, mô phỏng và phần cần giữ khi tích hợp.

Admin hệ thống quản lý dự án chung và tài khoản. Admin dự án chỉ thấy và cấu hình dự án riêng của mình, không quản lý tài khoản hoặc giao quyền. User chỉ thấy dự án được giao, không có quyền cấu hình. **Admin hệ thống thấy cả dự án riêng của Admin dự án** (quyết định 28/10, triển khai ở PR #63; trước đây bản mẫu ẩn dự án riêng). Dùng `canConfig` cùng phạm vi tài khoản từ server, không suy luận mọi quyền từ `role === 'admin'`.

Nâng User thành Admin dự án: giữ các dự án chung đã được giao, có thêm 1 dự án riêng trống. Hạ về User: **không xóa dữ liệu**, các dự án riêng chuyển thành dự án chung và vẫn giao cho chính tài khoản đó (quyết định 28/10, PR #63). Xóa Admin dự án vẫn xóa dự án riêng và dữ liệu. Cả hai thao tác phải có xác nhận rõ hậu quả, trạng thái đang xử lý và lỗi API; không được báo thành công trước phản hồi server. Tài khoản cấu hình qua `.env` không có đổi vai trò/xóa trên UI.

Điểm xuất phát trong code: `web/nav.js`, `web/ui.css`, `web/index.html`, `web/dashboard.html`, `web/editor.html`, `web/templates.html`, `web/settings.html`, `web/server.mjs`. Đọc phiên bản mới nhất trên main trước khi sửa. Không copy các handler mô phỏng trong `workflow.js`/`upgrades.js` vào production; file này bổ sung/ghi đè handler của HTML chỉ để thử UX.

## Ánh xạ API để đối chiếu

Các endpoint sau đã thấy trong source lúc khảo sát; kiểm tra lại contract/payload trên main trước khi tích hợp.

| Luồng | Điểm tích hợp |
| --- | --- |
| Ngữ cảnh, dữ liệu chạy | `GET /api/state`; header `x-project`, `x-env` trong `web/nav.js` |
| Tạo/sửa/xóa dự án | `/api/admin/projects`, `/api/admin/project`, `/api/admin/project/delete` |
| Môi trường và kiểm tra kết nối | `/api/admin/env`, `/api/admin/env/delete`, `/api/admin/env/test` |
| Tài khoản / quyền | `/api/admin/users`, `/api/admin/users/delete`, `/api/admin/users/role`, `/api/admin/project-users` |
| Bộ mẫu / nhập | `/api/templates`, `/api/template/use`, `/api/upload` |
| Soạn / kiểm tra / gợi ý | `/api/file`, `/api/save`, `/api/check`, `/api/keywords`, `/api/suggest` |
| Chạy và báo cáo | `/api/run`, `/api/state`, `/api/dashboard`, `/api/export` |
| AI | `/api/generate`, `/api/ai`, `/api/admin/ai-models`, cấu hình qua `/api/admin/project` |

| Lịch chạy | `/api/admin/schedule`, `/api/admin/schedule/delete` |
| Nơi nhận | `/api/admin/notify`, `/api/admin/notify/test` |

Nút dừng và tiến độ từng bước trong prototype là đề xuất UX; đối chiếu khả năng backend, bổ sung cơ chế hủy/trạng thái đúng hoặc ghi rõ giới hạn. Không hiển thị tiến độ giả cho test thật.

## Tiêu chí nghiệm thu

- [ ] Admin hệ thống và Admin dự án thấy nút tạo dự án trực tiếp; User không thấy và server từ chối API quản trị trái quyền.
- [ ] Chuyển dự án/môi trường đồng bộ dữ liệu; không hiển thị nhầm kết quả cũ trong khi tải; xử lý phản hồi API đến trễ.
- [ ] Kịch bản dùng chung trong dự án, kết quả tách theo môi trường; đổi tên môi trường không làm mất lịch sử (dùng ID ổn định).
- [ ] Upload Excel/Gherkin được parse và kiểm tra thật; quy tắc file trùng tên rõ ràng; bộ mẫu không nhân bản ngoài ý muốn.
- [ ] Lưu cấu hình có validation, pending/success/error; chỉ bỏ trạng thái chưa lưu khi lưu thành công.
- [ ] Test đang chạy và hoàn tất thể hiện dữ liệu thật; tải lại trang hoặc quay lại không làm mất trạng thái.
- [ ] Ảnh/log/trace thật thuộc đúng lần chạy và được bảo vệ bởi quyền truy cập.
- [ ] Không đưa mật khẩu/API key vào localStorage, HTML, log hoặc phản hồi API; dùng cơ chế bảo vệ hiện có của server.
- [ ] Hỗ trợ bàn phím, focus, nhãn input và trạng thái không chỉ dựa vào màu; desktop 1440px và mobile 390px không tràn toàn trang.
- [ ] Lịch chạy dùng ID môi trường, giờ Việt Nam, ít nhất một ngày; xóa môi trường xóa lịch liên quan; giữ lịch sử khi xóa lịch.
- [ ] Thông báo lưu trước gửi thử, hỗ trợ nhiều kênh, báo thành công/lỗi từng kênh; bí mật đã lưu chỉ trả về cờ tồn tại.
- [ ] Sinh AI hiển thị cảnh báo menu/nhãn, cho chỉnh sửa, xác nhận trùng file trước lưu; không tự chạy.
- [ ] Giữ biểu đồ theo ngày, flaky, báo cáo/trace và xuất Excel thật trong production.

## Kiểm chứng và giới hạn

Đã kiểm tra trên Chromium các luồng mô phỏng: chạy/dừng, xem lỗi, bộ mẫu, nhập Gherkin, soạn/lưu, cảnh báo chưa lưu, tạo dự án, chuyển dự án/môi trường, quyền hiển thị và mobile. Chưa kiểm chứng tích hợp API thật. Excel chỉ minh họa bước nhập, hình bằng chứng là SVG minh họa. Dữ liệu nghiệp vụ mới chủ yếu giữ trong phiên và được reset khi tải lại.

Tài liệu và prototype là nguồn tham chiếu hiện tại. File Figma đã tạo nhưng chưa có thiết kế do giới hạn công cụ/kết nối; không dùng file trống đó làm nguồn triển khai.

Nhánh bàn giao được tạo trên main `1825b97c1161a3c0aade75516c925912c9f122ed` (PR #40, ngày 28/10/2026). Main đã có thêm chỉnh sửa bảng tài khoản QC; dev cần đối chiếu những thay đổi này khi tích hợp. PR thiết kế chỉ thêm tài liệu/prototype trong `docs/dev/design/`, không thay code ứng dụng.

## Cải tiến UX đã duyệt — vòng tiếp theo

- Dashboard đặt Cần xử lý trước số liệu: phân loại lỗi lần gần nhất/lặp lại theo môi trường và kịch bản, mở đúng run + evidence. Thiếu lịch sử phải ghi rõ, không khẳng định lỗi mới phát sinh. Lịch thất bại dẫn tới cấu hình lịch. Production phải lọc lịch theo cùng khoảng thời gian/môi trường và chỉ cho người có quyền cấu hình mở trang quản trị; User xem kết quả hoặc thông báo liên hệ admin.
- Nhãn Dự án chung/Riêng tư cạnh tên dự án; vai trò ở hồ sơ. Nút Thêm kịch bản tập hợp tự soạn, bộ mẫu, nhập file và AI. Mobile dùng menu có trạng thái mở/đóng, Escape và tự đóng khi chọn.
- Lịch hiện lần tiếp theo UTC+7, gần nhất, nơi nhận; form có tóm tắt trước lưu. Prototype tự tính lần tiếp theo để xem UX, production ưu tiên lịch và trạng thái server, xử lý queue/chờ quá hạn. Công cụ xem thử có trạng thái chờ/lỗi/đạt.
- AI có nguồn đầu vào, checklist cảnh báo và xác nhận đã xem; trạng thái bản nháp/đã lưu/chạy mô phỏng tách biệt. Production chỉ ghi đã kiểm chứng sau run thật; lỗi save không được chuyển trạng thái thành đã lưu.
- Công cụ “Thử tình huống UX” minh họa loading, offline, save error, hết phiên và chưa được giao dự án. Loading/hết phiên khóa tương tác nội dung; chưa có dự án hiện trạng thái trống. Lưu thất bại giữ form và dirty state; khôi phục phiên không xóa dữ liệu đang nhập. Đây là công cụ review, không đưa bộ chọn tình huống vào production.

Bổ sung `experience.js` vào cùng thư mục. Chạy `python3 docs/dev/design/build-preview.py` để tạo `prototype-preview.html` độc lập mỗi khi thay thiết kế. Không chỉnh trực tiếp bản HTML đóng gói. Nội dung đang nhập chỉ giữ trong phiên trang, không qua reload; không lưu thông tin bí mật vào storage.

## Luồng xử lý test số lượng lớn

Bổ sung `triage.js` sau `experience.js`; bản đóng gói đã chứa cả hai.

- So sánh hai run hoàn tất cùng dự án/môi trường, theo ID kịch bản ổn định (đã triển khai #66: tag tùy chọn `@id:<mã>` trên dòng Kịch bản; chưa gắn thì ghép theo file + tên, đổi tên là mất liên kết — giới hạn được chủ dự án chấp nhận): passed→failed là lỗi mới, failed→passed là đã hết, failed→failed là còn lỗi. Thiếu/skip/pending là chưa đủ dữ liệu, không tự đánh dấu đã hết lỗi. Seed #127/#128 minh họa một lỗi mới và một lỗi đã hết. Kiểm tra thứ tự thời gian từ server khi tích hợp.
- Chạy lại lỗi xác nhận số lượng, môi trường, nguồn run và dùng phiên bản kịch bản hiện tại; giữ snapshot/bằng chứng gốc. Kịch bản đã xóa bị loại và hiển thị số lượng; không chạy khi không còn mục hợp lệ hoặc có run đang chạy. Run mới có retryOf. Đã triển khai (#51, #66): chỉ chạy lại các kịch bản lỗi (lọc theo tên kịch bản trong file lỗi), hộp xác nhận hiện số kịch bản và số file. Giới hạn chấp nhận: kịch bản cùng file có tên kết thúc bằng tên kịch bản lỗi cũng chạy theo (chạy thừa, không bỏ sót).
- Bộ lọc lưu điều kiện tên/từ khóa, suite, phân hệ, tag, kết quả và envId; cá nhân theo tài khoản + dự án. Không lưu tập kết quả cố định. Thêm/xóa bộ lọc trong phiên; môi trường đã xóa có phản hồi. Tag demo chỉ gán cho seed, production lấy tags thật. Backend/persistence chưa tích hợp.
- Ticket liên kết theo dự án/envId/caseId (đã triển khai #66: caseId = `@id`; ticket gắn trước khi có `@id` vẫn tra theo file + tên), dùng lại giữa các run; chỉ http/https không có credentials. Không gửi thông báo, tạo ticket hoặc đồng bộ trạng thái với tracker. Tóm tắt lỗi và link evidence có thể sao chép; fallback chọn text khi clipboard bị từ chối. Link run mới chỉ tồn tại trong phiên; production cần permalink và kiểm tra quyền server, không dùng URL prototype làm link bàn giao thật.
- [USABILITY-TEST.md](USABILITY-TEST.md) có nhiệm vụ QC/Admin trên web thật và cách ghi nhận; điền kết quả vào [BIEN-BAN-R4.md](BIEN-BAN-R4.md). Biên bản dùng thử UX ([BIEN-BAN-R4.md](BIEN-BAN-R4.md)) và biên bản nghiệm thu tích hợp thật ([BIEN-BAN-R5.md](BIEN-BAN-R5.md)) cho Odoo, AI, Lịch/Thông báo và Phân quyền đã hoàn tất tại issue #66 (R4, R5).
