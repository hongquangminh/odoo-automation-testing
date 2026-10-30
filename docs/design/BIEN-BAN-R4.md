# Biên bản dùng thử QC/Admin (R4, #66)

Chép file này, điền rồi đăng nội dung lên #66. Cách tổ chức và dấu hiệu hoàn thành từng nhiệm vụ: [USABILITY-TEST.md](USABILITY-TEST.md).

## Thông tin buổi thử

| | |
| --- | --- |
| Ngày | |
| Người điều phối | |
| Bản web (URL, commit) | |
| Nơi thử | Web thật trên staging / Bản mẫu |
| Odoo thử nghiệm (URL, phiên bản) | |
| Người thử QC (vai trò, đã dùng web chưa) | |
| Người thử Admin (vai trò, đã dùng web chưa) | |
| Thiết bị điện thoại (máy, trình duyệt) | |
| Có ghi màn hình (link) | |

Kết quả: **K** = hoàn thành không trợ giúp, **T** = có trợ giúp, **C** = chưa hoàn thành. Tự tin: 1 (rất không chắc) – 5 (rất chắc).

## QC

| # | Nhiệm vụ | Kết quả | Thời gian | Bấm nhầm / phân vân | Câu nói nguyên văn | Tự tin |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Tìm lỗi, môi trường, bước lỗi, evidence | | | | | |
| 2 | So sánh 2 lần chạy | | | | | |
| 3 | Chạy lại kịch bản lỗi | | | | | |
| 4 | Gắn ticket, sao chép tóm tắt | | | | | |
| 5 | Lưu và áp dụng lại bộ lọc | | | | | |
| 8 | Lưu thất bại rồi lưu lại | | | | | |
| 9 | Tìm Kết quả trên điện thoại | | | | | |

## Admin

| # | Nhiệm vụ | Kết quả | Thời gian | Bấm nhầm / phân vân | Câu nói nguyên văn | Tự tin |
| --- | --- | --- | --- | --- | --- | --- |
| 6 | Tạo lịch, phát hiện thiếu kênh thông báo | | | | | |
| 7 | Phạm vi Admin dự án, hạ về User | | | | | |
| 8 | Lưu thất bại rồi lưu lại | | | | | |
| 9 | Tìm Kết quả trên điện thoại | | | | | |

## Câu hỏi cuối buổi

"Chỗ nào khiến anh/chị không chắc thao tác có đúng không?"

- QC:
- Admin:

## Vấn đề phát hiện

Loại: **Phải sửa** (chọn sai môi trường, hiểu sai mất dữ liệu, nhầm đã lưu/đã chạy, nghĩ đã tạo ticket thật) / **Theo dõi** (phải hỏi lại, chậm, tự tin ≤ 2) / **Môi trường thử** (do dữ liệu/staging, không phải UX; vd Odoo thử nghiệm chậm làm lần chạy quá giờ, staging chưa triển khai bản mới nhất, dữ liệu chuẩn bị thiếu lỗi mới/đã hết).

| # | Nhiệm vụ | Mô tả (thấy gì, người thử hiểu gì) | Loại | Issue/PR |
| --- | --- | --- | --- | --- |
| | | | | |

## Kết luận

- [ ] Mọi vấn đề **Phải sửa** đã có PR hoặc issue liên kết.
- [ ] Đã ghi phần không thử được và lý do.
- [ ] Đã đăng biên bản lên #66.

Phần không thử được / ghi chú:
