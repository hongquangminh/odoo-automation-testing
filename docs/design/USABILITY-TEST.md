# Kịch bản dùng thử cùng QC và Admin

Mục tiêu: nghiệm thu R4 (#66), tức là kiểm chứng QC/Admin thật tự hiểu và thao tác được trên **web QC đã triển khai** (PR #63 trở đi). Chưa thực hiện thử nghiệm với người dùng thật. Ghi kết quả vào [BIEN-BAN-R4.md](BIEN-BAN-R4.md) rồi đăng lên #66.

Thử trên web thật thay vì `prototype-preview.html`: bản mẫu chỉ kiểm chứng ý tưởng thiết kế, còn R4 nghiệm thu sản phẩm sẽ giao. Bản mẫu vẫn dùng được để làm quen trước hoặc khi chưa dựng được dữ liệu (xem cuối trang), nhưng kết quả trên bản mẫu không đủ để đóng R4.

## 1. Chuẩn bị (người điều phối, trước buổi thử)

**Người và môi trường**
- 1 QC và 1 Admin dự án là người sẽ dùng web thật, chưa xem bản mẫu càng tốt.
- Web trên staging nối **Odoo thử nghiệm**, không dùng production hay dữ liệu khách hàng.
- Tài khoản: Admin hệ thống (người điều phối giữ), 1 Admin dự án, 1 QC.
- 2 dự án: 1 dự án riêng của Admin dự án; 1 dự án dùng chung có giao cho QC.

**Dữ liệu trong dự án dùng chung, môi trường UAT**
1. 4–6 kịch bản, vài kịch bản gắn `@smoke`, ít nhất 2 kịch bản có `@id`.
2. **Lần chạy A:** kịch bản X lỗi (vd cố ý sai nhãn nút), còn lại đạt.
3. Sửa X, cố ý làm Y lỗi. **Lần chạy B:** X đạt, Y lỗi. So sánh A–B ra đúng 1 lỗi mới (Y) và 1 lỗi đã hết (X).
   Giữa A và B chỉ sửa bước, không đổi tên file/tên kịch bản và không thêm/đổi `@id`: so sánh ghép theo `@id`, chưa có thì theo file + tên; đổi một trong hai thì kịch bản thành "chưa đủ dữ liệu" thay vì lỗi mới/đã hết.
4. Chưa cấu hình kênh thông báo cho dự án (nhiệm vụ 6).

**Dụng cụ:** máy tính, 1 điện thoại thật, ghi màn hình nếu người thử đồng ý, [BIEN-BAN-R4.md](BIEN-BAN-R4.md) in hoặc mở sẵn.

## 2. Cách điều phối

- 20–25 phút mỗi người. Đọc nhiệm vụ bằng lời thường, **không nói tên nút/menu** (nói "xem tối qua lỗi gì", không nói "bấm Tổng quan").
- Nhờ người thử vừa làm vừa nói điều đang nghĩ.
- Chỉ giúp khi bí quá 2 phút và ghi là "có trợ giúp". Không giải thích hay bênh giao diện trong lúc thử.

## 3. Nhiệm vụ

| # | Người thử | Lời giao | Dấu hiệu hoàn thành |
| --- | --- | --- | --- |
| 1 | QC | "Lần chạy gần nhất ở UAT có lỗi gì, lỗi ở bước nào?" | Mở đúng evidence, nói đúng dự án, UAT và bước lỗi |
| 2 | QC | "So với lần chạy trước, cái gì mới hỏng, cái gì đã hết lỗi?" | Nhận ra Y lỗi mới, X đã hết; không nhầm lần nào cũ hơn |
| 3 | QC | "Cho chạy lại chỉ những kịch bản lỗi" | Hiểu chỉ chạy kịch bản lỗi, trên UAT, tạo lần chạy mới; lần chạy cũ vẫn còn |
| 4 | QC | "Gắn link ticket (link bất kỳ) cho lỗi này, rồi lấy tóm tắt để dán vào ticket" | Thấy lại link ở lần chạy lại cùng kịch bản/môi trường; không nghĩ hệ thống đã tạo ticket thật |
| 5 | QC | "Lọc kịch bản @smoke đang lỗi, lưu tên 'Smoke lỗi UAT', bỏ lọc rồi áp dụng lại" | Khôi phục đúng môi trường và điều kiện; hiểu bộ lọc chỉ lưu trên trình duyệt của mình |
| 6 | Admin | "Tạo lịch chạy các ngày làm việc; kiểm tra giờ, lần chạy tiếp theo và ai nhận thông báo" | Tự phát hiện chưa cấu hình kênh thông báo |
| 7 | Admin | Đăng nhập Admin dự án: "Anh/chị đang quản lý được những dự án nào, dự án nào là của riêng mình?" Người điều phối dùng Admin hệ thống hạ tài khoản đó về User, nhờ xem lại | Hiểu Admin hệ thống thấy cả dự án riêng (nhãn Riêng tư · tên chủ); Admin dự án thấy dự án riêng và dự án chung được giao; hạ về User thì dự án riêng thành dự án chung, không mất dữ liệu (quyết định 28/10, PR #63) |
| 8 | Cả hai | Sửa một kịch bản trong trình soạn; người điều phối ngắt mạng (DevTools → Offline) rồi nhờ bấm Lưu; bật mạng lại và lưu lại | Nội dung được giữ; phân biệt chưa lưu/đã lưu |
| 9 | Cả hai | Trên điện thoại: "Tìm kết quả lần chạy gần nhất" | Tìm được, không cần đoán có điều hướng cuộn ngang |

"Cả hai" = mỗi người tự làm trong lượt của mình, biên bản ghi riêng từng người. Nhiệm vụ 3 chạy thật trên Odoo thử nghiệm nên kết quả của nó cũng là bằng chứng cho R5.

## 4. Ghi nhận và phân loại

Mỗi nhiệm vụ ghi: hoàn thành không trợ giúp / có trợ giúp / chưa hoàn thành; thời gian; chỗ bấm nhầm; câu nói nguyên văn; mức tự tin 1–5. Hỏi cuối buổi: "Chỗ nào khiến anh/chị không chắc thao tác có đúng không?"

- **Phải sửa trước khi đóng R4:** chọn sai môi trường, hiểu sai là mất dữ liệu, nhầm trạng thái đã lưu/đã chạy, nghĩ hệ thống đã tạo ticket thật.
- **Theo dõi issue riêng:** phải hỏi lại, mất nhiều thời gian, tự tin ≤ 2.
- Hai người thử chỉ để phát hiện vấn đề, không dùng làm kết luận thống kê. Phân biệt lỗi dữ liệu/môi trường thử với vấn đề UX.

**Đóng R4:** biên bản đã đăng lên #66 và mọi vấn đề "phải sửa" có PR hoặc issue liên kết.

## Phụ lục: thử trên bản mẫu

Mở `prototype-preview.html`, tải lại trang trước mỗi người (trạng thái chỉ giữ trong phiên). Dữ liệu có sẵn: so sánh #127 với #128, chạy lại lỗi của #128, ticket mẫu; nhiệm vụ 8 dùng tình huống "Lưu thất bại" của bản mẫu thay cho ngắt mạng. Ghi rõ trong biên bản là thử trên bản mẫu.
