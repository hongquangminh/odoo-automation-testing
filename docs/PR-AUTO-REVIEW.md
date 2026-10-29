# PR review qua custom provider

Workflow dùng API HTTP trực tiếp, không phụ thuộc Codex CLI. Endpoint mặc định `https://9r.m4x.id.vn/v1`, model `kr/claude-sonnet-4.5`. Hỗ trợ Chat Completions (mặc định) hoặc Responses qua variable `REVIEW_API_STYLE`.

## Kích hoạt

1. Merge cấu hình vào main. Workflow chạy trên các sự kiện opened/synchronize/reopened/ready_for_review của PR, dùng bản workflow từ nhánh đích.
2. Settings → Secrets and variables → Actions: thêm secret `REVIEW_API_KEY`. Dùng key mới; không ghi key vào source/comment/chat.
3. Tùy chọn: `REVIEW_BASE_URL`, `REVIEW_MODEL`, `REVIEW_API_STYLE` (`chat-completions` hoặc `responses`). Đặt ở Variables hoặc Secrets đều được; workflow đọc variable trước, rồi tới secret, cuối cùng là mặc định.
4. Actions → AI PR review → Run workflow: chọn main và nhập số PR đang mở. Commit mới kích hoạt tự động.

Khóa API của provider có thể bị tính phí theo tài khoản provider. Chưa thử gọi provider thật; cần xác nhận endpoint hỗ trợ style/model và chạy workflow đầu tiên để nghiệm thu.

## Phạm vi và quyền

- Gửi tiêu đề, mô tả, diff văn bản và source ngữ cảnh giới hạn của PR tới provider đã cấu hình. Không gửi API key trong nội dung review; key chỉ dùng trong Authorization header của request API. Không đưa secret Odoo vào job.
- Không checkout hoặc chạy bất kỳ code/script/dependency từ PR. Model không có tools, không nhận GITHUB_TOKEN, không quyết định API GitHub được gọi.
- pull_request_target chạy workflow tin cậy từ base, job chỉ dùng API GitHub để đọc diff và comment; không được thêm checkout/chạy mã PR vào job này trong tương lai.
- Chỉ review PR cùng repository, không draft/đóng/fork; người kích hoạt cần quyền write/maintain/admin. Bỏ qua các bot không có quyền tương ứng.
- Một comment mỗi SHA/phiên bản reviewer, kiểm tra head lần nữa trước khi đăng. Không auto approve/merge. CI test tiếp tục độc lập.
- Giới hạn 120000 ký tự diff; bỏ binary/patch thiếu/phần quá giới hạn và nêu rõ phần bỏ qua. Reviewer đọc diff và source theo ngân sách bên dưới, không xác nhận toàn bộ repo, không chạy test. Dùng chat review thủ công để điều tra sâu khi cần.
- Provider trả 502/503/504 thì thử lại đúng 1 lần sau 5 giây; các lỗi khác không thử lại. Nginx của provider cần `proxy_read_timeout`/`proxy_send_timeout` khoảng 180s (mặc định 60s sẽ cắt review dài).
- Lỗi provider/thiếu key/đầu ra bị cắt làm workflow fail, không báo review pass. HTTP redirect bị chặn để không chuyển khóa sang host khác.

Sau khi Action hoạt động ổn định, tắt lịch review trong chat để tránh hai hệ thống cùng comment.



## Reviewer context-v2

- Đọc source head/base của file thay đổi (kể cả tên cũ khi rename), có số dòng, qua GitHub Contents API theo SHA. Đọc thêm một cấp import tương đối/script HTML, tối đa 12 dependency. Không checkout hoặc chạy source PR.
- Ngân sách: 120000 ký tự diff, tổng 180000 ký tự source chưa đánh số; mỗi file tối đa 60000 byte. Danh sách thiếu/quá giới hạn xuất hiện trong comment. Không cố kết luận helper chưa đọc được.
- Prompt yêu cầu chứng minh đường gây lỗi; race phải chỉ ra await/yield hoặc đa process cùng lịch xen kẽ khả thi. Tách lỗi có căn cứ, nghi vấn cần kiểm chứng, gợi ý UX/test. Thiếu test không tự trở thành lỗi P2.
- Tệp nhị phân (ảnh, pdf, zip, font) được gộp thành một dòng trong "Phần chưa review"; nhóm trống thì chỉ ghi "Trống".
- Nhóm 1 chỉ giữ mục đã tự kiểm tra và còn đứng vững; mục tự bác bỏ không được viết ra, đề xuất test/stub/coverage luôn ở nhóm 3. Prompt ghi môi trường Node 22 (khớp `deploy.yml`); đổi phiên bản Node của CI thì sửa câu này trong prompt.
- Marker đổi sang `custom-provider-review:context-v2:<PR>:<SHA>` để được review lại cùng SHA bằng phiên bản mới, sau đó vẫn bỏ trùng.

### Đánh giá lại PR #51 sau merge

Actions → AI PR review → Run workflow, chọn main và nhập 51 khi PR còn mở. So sánh với comment bot cũ: không còn P1 race giữa guard running và startRun đồng bộ; không còn P2 cho flag retrying được đặt trước await. Góp ý top-50 là UX và thiếu test HTTP là coverage, trừ khi có bằng chứng lỗi khác. Kiểm tra model không báo test đã chạy. Không yêu cầu model đưa kết luận cố định: đây là tiêu chí kiểm tra thủ công, không đưa mẫu kết quả PR #51 vào prompt.

Chưa gọi provider thật với prompt context-v2 trong lần bàn giao. Mock tests kiểm tra payload/ngữ cảnh và vận hành workflow, không chứng minh độ chính xác suy luận của model. Cần đọc kết quả lần chạy thật trước khi kết luận chất lượng đã cải thiện.
