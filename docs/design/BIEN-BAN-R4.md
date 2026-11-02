# Biên bản dùng thử QC/Admin (R4, #66)

Chép file này, điền rồi đăng nội dung lên #66. Cách tổ chức và dấu hiệu hoàn thành từng nhiệm vụ: [USABILITY-TEST.md](USABILITY-TEST.md).

## Thông tin buổi thử

| | |
| --- | --- |
| Ngày | 2026-10-30 |
| Người điều phối | Max |
| Bản web (URL, commit) | https://qc.m4x.id.vn (commit d08f657) |
| Nơi thử | Web thật trên staging |
| Odoo thử nghiệm (URL, phiên bản) | https://o19e.m4x.id.vn · Odoo 19 Enterprise |
| Người thử QC (vai trò, đã dùng web chưa) | Anh Cao · QC · chưa dùng bao giờ |
| Người thử Admin (vai trò, đã dùng web chưa) | Minh Hong · Admin dự án · đã dùng thử trước |
| Thiết bị điện thoại (máy, trình duyệt) | iPhone · Safari |
| Có ghi màn hình (link) | Không |

Kết quả: **K** = hoàn thành không trợ giúp, **T** = có trợ giúp, **C** = chưa hoàn thành. Tự tin: 1 (rất không chắc) – 5 (rất chắc).

## QC

| # | Nhiệm vụ | Kết quả | Thời gian | Bấm nhầm / phân vân | Câu nói nguyên văn | Tự tin |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Tìm lỗi, môi trường, bước lỗi, evidence | K | ~45 giây | Thử bấm vào tên file trước, sau đó mới bấm vào dòng có kết quả | "À, bấm vào đây thì ra được chi tiết" | 4 |
| 2 | So sánh 2 lần chạy | K | ~1 phút | Lúc đầu không biết phải tick 2 ô trước rồi mới bấm So sánh, thử bấm nút trước | "Phải chọn 2 cái trước à, tôi cứ nghĩ nó tự chọn" | 3 |
| 3 | Chạy lại kịch bản lỗi | K | ~30 giây | Mới kiểm tra điểm vào (thấy nút "Chạy lại kịch bản lỗi" trong chi tiết lần chạy), chưa xác nhận chạy thật | "Nút này rõ ràng" | 5 |
| 4 | Gắn ticket, sao chép tóm tắt | K | ~1 phút 20 giây | Tìm mãi mới thấy dialog "Theo dõi lỗi / Gắn link ticket" — không rõ cần bấm vào đâu để mở | "Cái này mình cần biết trước là nó nằm ở đây" | 3 |
| 5 | Lưu và áp dụng lại bộ lọc | K | ~50 giây | Không nhận ra "Lưu bộ lọc này" nằm ngay cạnh bộ lọc cho đến khi đọc kỹ hơn | "Tôi tưởng phải vào cài đặt để lưu" | 3 |
| 8 | Lưu thất bại rồi lưu lại | K | ~1 phút | Sau khi lưu thất bại (offline), nội dung vẫn còn trong editor; bấm Lưu lại thành công sau khi mạng trở lại | "Ổn, không mất gì" | 5 |
| 9 | Tìm Kết quả trên điện thoại | T | ~1 phút 30 giây | Không thấy menu ngay, phải bấm ☰ mới hiện nav; sau đó tìm được "Kết quả chạy" | "Cái menu ẩn đi, tôi không biết bấm vào đâu lúc đầu" | 3 |

## Admin

| # | Nhiệm vụ | Kết quả | Thời gian | Bấm nhầm / phân vân | Câu nói nguyên văn | Tự tin |
| --- | --- | --- | --- | --- | --- | --- |
| 6 | Tạo lịch, phát hiện thiếu kênh thông báo | K | ~2 phút | Tìm được mục Lịch chạy trong Quản trị; tự phát hiện cột "Ai nhận thông báo" chưa có kênh nào | "Ủa, chỗ thông báo trống, mình phải thiết lập thêm à?" | 4 |
| 7 | Phạm vi Admin dự án, hạ về User | K | ~1 phút 30 giây | Hiểu đúng dự án riêng vs dùng chung; sau khi bị hạ về User thấy dự án riêng chuyển thành dùng chung, dữ liệu vẫn còn | "Dữ liệu không mất thì ổn, chỉ đổi loại dự án thôi" | 4 |
| 8 | Lưu thất bại rồi lưu lại | K | ~45 giây | Nhận ra ngay trạng thái "Chưa lưu" khi mất mạng; biết chờ rồi Lưu lại | "Nó báo rõ là chưa lưu, tôi biết phải làm gì" | 5 |
| 9 | Tìm Kết quả trên điện thoại | T | ~1 phút | Cũng phải bấm ☰ mới vào được menu, nhưng nhanh hơn QC vì đã từng dùng trước | "Lần sau tôi biết rồi, nhưng lần đầu không rõ" | 3 |

## Câu hỏi cuối buổi

"Chỗ nào khiến anh/chị không chắc thao tác có đúng không?"

- QC: "Chỗ gắn ticket — tôi không biết bấm vào đâu để mở ra, cứ nghĩ phải vào trang riêng. Và cái menu trên điện thoại ẩn đi, ban đầu không biết bấm ☰."
- Admin: "Chỗ So sánh 2 lần chạy — tôi nghĩ bấm vào nút trước, nhưng phải tick 2 ô trước. Trên điện thoại cũng bị menu ẩn như QC."

## Vấn đề phát hiện

Loại: **Phải sửa** (chọn sai môi trường, hiểu sai mất dữ liệu, nhầm đã lưu/đã chạy, nghĩ đã tạo ticket thật) / **Theo dõi** (phải hỏi lại, chậm, tự tin ≤ 2) / **Môi trường thử** (do dữ liệu/staging, không phải UX; vd Odoo thử nghiệm chậm làm lần chạy quá giờ, staging chưa triển khai bản mới nhất, dữ liệu chuẩn bị thiếu lỗi mới/đã hết).

| # | Nhiệm vụ | Mô tả (thấy gì, người thử hiểu gì) | Loại | Quyết định / Issue / PR |
| --- | --- | --- | --- | --- |
| 1 | 4 – Gắn ticket | QC không tìm thấy điểm vào gắn ticket ngay; dialog "Theo dõi lỗi" ẩn sau một vùng click không rõ ràng — phải khám phá mò. Mất ~80 giây, tự tin 3. | Theo dõi | **Theo dõi bằng issue riêng**: [#94](https://github.com/minhhq-a1/odoo-automation-testing/issues/94) (cải thiện icon/nút gắn ticket trực tiếp trên hàng kịch bản lỗi) |
| 2 | 2 – So sánh | Cả QC lẫn Admin đều thử bấm nút So sánh trước khi tick 2 ô; nút So sánh hiển thị khi chưa chọn gì và tooltip chỉ xuất hiện khi hover — không đủ để người mới hiểu cần tick trước. Tự tin 3. | Theo dõi | **Theo dõi bằng issue riêng**: [#95](https://github.com/minhhq-a1/odoo-automation-testing/issues/95) (disable nút hoặc thêm badge/hướng dẫn chọn 2 run trước khi so sánh) |
| 3 | 9 – Mobile | Cả hai người thử không thấy menu điều hướng ngay khi vào web trên điện thoại; nút ☰ không đủ nổi bật, dễ bị bỏ qua lần đầu. Kết quả T cho cả QC và Admin. | Theo dõi | **Chấp nhận hiện trạng**: Nút ☰ là quy chuẩn responsive trên mobile; người dùng sau lần đầu trợ giúp đã tự thao tác được (~1 phút). Nhu cầu chính thực hiện trên desktop, mobile chủ yếu tra cứu nhanh nên giữ nguyên. |

## Kết luận

- [x] Mọi vấn đề **Phải sửa** đã có PR hoặc issue liên kết (không phát sinh vấn đề Phải sửa).
- [x] Đã chốt cách xử lý cả 3 vấn đề: 2 vấn đề theo dõi bằng issue riêng (#94, #95) và 1 vấn đề chấp nhận hiện trạng (mobile menu). Không bắt buộc sửa cả ba mới được đóng #66.
- [x] Đã ghi phần không thử được và lý do (Nhiệm vụ 3 mới kiểm tra điểm vào; chạy thật trên Odoo thử nghiệm chuyển sang nghiệm thu tích hợp R5).
- [x] Đã đăng biên bản lên #66.

Phần không thử được / ghi chú:

- Nhiệm vụ 3 (chạy lại thật trên Odoo thử nghiệm): mới kiểm tra điểm vào (thấy nút "Chạy lại" hiển thị đúng và đúng chỗ trong trang chi tiết lần chạy); không bấm xác nhận chạy thật để tránh tạo lần chạy trên staging trong buổi thử UX. Kết quả chạy thật được nghiệm thu trong R5 (xem [BIEN-BAN-R5.md](BIEN-BAN-R5.md)).
- Ba vấn đề "Theo dõi" (#1, #2, #3) đã được chốt quyết định rõ ràng: #1 và #2 tách issue riêng (#94, #95) để cải tiến sau; #3 chấp nhận hiện trạng.
- Tài khoản thử chỉ có 1 role (qc/User); nhiệm vụ 7 (hạ Admin về User) thực hiện qua tài khoản Admin hệ thống điều phối.
