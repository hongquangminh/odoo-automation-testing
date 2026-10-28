# PR review qua custom provider

Workflow dùng API HTTP trực tiếp, không phụ thuộc Codex CLI. Endpoint mặc định `https://9r.m4x.id.vn/v1`, model `kr/claude-sonnet-4.5`. Hỗ trợ Chat Completions (mặc định) hoặc Responses qua variable `REVIEW_API_STYLE`.

## Kích hoạt

1. Merge cấu hình vào main. Workflow chạy trên các sự kiện opened/synchronize/reopened/ready_for_review của PR, dùng bản workflow từ nhánh đích.
2. Settings → Secrets and variables → Actions: thêm secret `REVIEW_API_KEY`. Dùng key mới; không ghi key vào source/comment/chat.
3. Variables tùy chọn: `REVIEW_BASE_URL`, `REVIEW_MODEL`, `REVIEW_API_STYLE` (`chat-completions` hoặc `responses`).
4. Actions → AI PR review → Run workflow: chọn main và nhập số PR đang mở. Commit mới kích hoạt tự động.

Khóa API của provider có thể bị tính phí theo tài khoản provider. Chưa thử gọi provider thật; cần xác nhận endpoint hỗ trợ style/model và chạy workflow đầu tiên để nghiệm thu.

## Phạm vi và quyền

- Gửi tiêu đề, mô tả và diff văn bản của PR tới provider đã cấu hình. Không gửi API key trong nội dung review; key chỉ dùng trong Authorization header của request API. Không đưa secret Odoo vào job.
- Không checkout hoặc chạy bất kỳ code/script/dependency từ PR. Model không có tools, không nhận GITHUB_TOKEN, không quyết định API GitHub được gọi.
- pull_request_target chạy workflow tin cậy từ base, job chỉ dùng API GitHub để đọc diff và comment; không được thêm checkout/chạy mã PR vào job này trong tương lai.
- Chỉ review PR cùng repository, không draft/đóng/fork; người kích hoạt cần quyền write/maintain/admin. Bỏ qua các bot không có quyền tương ứng.
- Một comment mỗi SHA, kiểm tra head lần nữa trước khi đăng. Không auto approve/merge. CI test tiếp tục độc lập.
- Giới hạn 120000 ký tự diff; bỏ binary/patch thiếu/phần quá giới hạn và nêu rõ phần bỏ qua. Reviewer chỉ đọc diff, không xác nhận toàn bộ repo, không chạy test. Dùng chat review thủ công để điều tra sâu khi cần.
- Lỗi provider/thiếu key/đầu ra bị cắt làm workflow fail, không báo review pass. HTTP redirect bị chặn để không chuyển khóa sang host khác.

Sau khi Action hoạt động ổn định, tắt lịch review trong chat để tránh hai hệ thống cùng comment.
