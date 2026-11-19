# Tài liệu

Chia theo người đọc. Trang hướng dẫn cho QC được web phục vụ ở `/huong-dan` (nguồn `qc/huong-dan/index.html`, ảnh `qc/huong-dan/img/`).

| Thư mục | Người đọc | Nội dung |
|---|---|---|
| `qc/` | QC, không cần biết lập trình | `HUONG-DAN-QC.md` (viết kịch bản Excel/Gherkin), `huong-dan/` (hướng dẫn có ảnh dùng trang web) |
| `admin/` | Người vận hành | `TRIEN-KHAI-WEB.md` (docker compose, Cloudflare), `CI-CD.md` (GitHub Actions, deploy VPS), `SAO-LUU.md` (dữ liệu `data/`, sao lưu, khôi phục) |
| `dev/` | Lập trình viên | `PR-AGENT.md` (review PR bằng AI, chọn model), `UIUX-BASELINE.md` (số đo giao diện, #181), `design/` (tài liệu bàn giao thiết kế UX) |

`tools/pr-review-bench/` ở thư mục gốc là bộ case đo chất lượng PR-Agent (không nằm trong Docker image).
