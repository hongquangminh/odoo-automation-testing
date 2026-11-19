# Baseline giao diện web QC (#181 Đợt 0, phần đo tự động)

Đo ngày 2026-11-19 trên `main` bằng `node scripts/ui-baseline.mjs` (10 trang × 390, 768, 1024, 1440 px, API giả, trang rỗng; không gọi Odoo hay AI thật). Thêm `--json` để lấy số liệu đầy đủ.

## Đã đo

| Chỉ số | Kết quả |
|---|---|
| Tràn ngang toàn trang | Không có ở 40 tổ hợp trang × khung hình |
| Mỗi trang có đúng một `h1` và `lang="vi"` | Đạt cả 10 trang |
| Điều khiển hiện ra không có tên truy cập được (nhãn, `aria-label`, `title` hoặc chữ) | 0 |
| Vùng chạm < 24×24 CSS px (WCAG 2.5.8) | 1 lỗi thật: hai ô ngày xuất Excel ở `/results` cao 21 px (đã sửa cùng PR này, thêm padding như `select` cùng hàng). Còn lại `/templates` có liên kết "Soạn kịch bản Gherkin mới" cao 17 px nhưng nằm giữa câu, WCAG miễn trừ |

## Chưa đo (đừng đọc kết quả trên như chứng nhận accessibility)

- Độ tương phản màu, thứ tự Tab, focus vào/ra hộp thoại, Escape, đọc bằng screen reader.
- Các trạng thái dữ liệu nhiều hàng, đang tải, lỗi API, offline, hết phiên, thiếu quyền. Script chỉ mở từng trang với dữ liệu rỗng.
- Tên dự án/file dài, zoom 200%, bàn phím ảo trên mobile.
- Ảnh chụp màn hình các luồng (Kịch bản → Soạn → Chạy → Kết quả lỗi → So sánh/retry/ticket) và usability với 5–8 người QC/Admin.
- Mục tiêu chạm 44×44 px cho thao tác thường dùng trên mobile: script mới kiểm ngưỡng tối thiểu 24 px.

## Việc tiếp theo trong #181

Đợt 0 còn thiếu ảnh chụp và baseline usability, cần người chạy giao diện thật. Đợt 1 (tokens/component, validation, focus, trạng thái) nên làm theo từng trang, mỗi trang một PR, sau khi chọn phương án thiết kế. Các việc dọn mã liên quan còn ở #199: gom 5 bản `ask()` về `qcConfirm` và gỡ các luật CSS trong `<style>` từng trang bị `ui.css` đè.
