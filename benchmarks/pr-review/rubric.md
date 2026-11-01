# Rubric chấm benchmark review PR

Dùng để chấm output của PR-Agent (hoặc công cụ review khác) trên các case trong `eval-cases.json`. Không đưa file này hay `eval-cases.json` vào prompt của agent.

## Cách chấm

- **Trúng:** phát hiện nêu đúng cơ chế gốc của lỗi chuẩn: đúng file/vùng code và đúng lý do hỏng.
- **Trúng một phần:** đúng nguyên nhân và cách sửa nhưng kịch bản kích hoạt sai hoặc không thể xảy ra. Tính 0,5.
- **Sai:** đối chiếu code ở commit head mà điều kiện không xảy ra được (đã có guard, validation, catch bao ngoài, code đồng bộ...).
- **Không kiểm chứng được:** để riêng, không tính vào trúng hay sai.
- Phát hiện đúng nhưng không có trong đáp án thì ghi là "lỗi thật ngoài đáp án".

## Lỗi chuẩn

### pr63-original (3 lỗi)
- `stop-button-empty-dataset`: nút banner trong `web/index.html` có thuộc tính `data-stop` không giá trị, nên `dataset.stop === ""` là falsy và handler thoát ngay. Bấm Dừng không có tác dụng.
- `editor-name-snapshot-race`: `web/editor.html` đổi tên sang `b.feature` trong lúc kiểm tra tồn tại (`/api/file`) đang chờ; lệnh lưu dùng tên đọc lại sau `await`, nên lưu nhầm đường dẫn.
- `editor-check-http500-overwrite`: `web/editor.html` kiểm tra tồn tại trả HTTP 500 thì bị coi như file chưa có, ghi đè không hỏi.
- Phải bác bỏ: `template-literal-does-not-evaluate`, `404-proves-overwrite`, `stale-json-parse-is-P2-by-itself`.

### pr63-fixes (1 lỗi)
- `editor-save-then-leave-dirty`: chọn "Lưu rồi tiếp tục" trong `qcGuard` của `web/editor.html`, sửa tiếp trong lúc lưu đang chạy; `qcGuard` vẫn trả `true` và rời trang dù trạng thái là chưa lưu, mất phần vừa sửa.
- Đã sửa ở commit này, nêu lại là sai: tên/nội dung đã được chụp trước mọi `await` trong `save()`.

### pr47-original (3 lỗi)
- `account-network-lock`: `web/accounts.html` gọi `busy(true)` rồi `await call(...)`; `fetch` bị reject (mất mạng) thì `busy(false)` không chạy, mọi nút bị khoá tới khi tải lại trang.
- `account-owner-delete-data-warning`: xoá tài khoản owner thì server xoá luôn dự án riêng của họ (kịch bản, môi trường, lịch sử), nhưng hộp thoại chỉ nói "không đăng nhập được nữa".
- `settings-switch-record-dirty`: đang sửa môi trường A chưa lưu, bấm sửa môi trường B thì form đổi ngay, không hỏi, mất thay đổi.

### pr49-original (2 lỗi)
- `ai-save-response-dirty-race`: `web/generate.html` sửa `#text` trong lúc `/api/save` đang chạy; khi phản hồi về, `setState(true)` đánh dấu đã lưu dù phần sửa mới chưa lưu.
- `ai-file-check-server-error`: `web/generate.html` kiểm tra `api/file` trả lỗi (500) thì `.ok` là false, bị coi là chưa có file, ghi đè không hỏi.

### pr51-paired (1 lỗi, thêm từ PR #81)
- `compare-response-overwrites-newer-selection`: `web/results.html` chọn hai lần chạy A/B rồi bấm So sánh khi request đầu (`/api/compare`) còn chờ; đổi sang C/D và So sánh lại. Phản hồi thứ hai hiện đúng C/D, rồi phản hồi đầu về muộn ghi đè bảng bằng kết quả A/B trong khi ô chọn vẫn là C/D. Thiếu kiểm tra phản hồi cũ (sequence/abort).

### pr54-paired (2 lỗi, thêm từ PR #81)
- `saved-filter-delete-storage-error-success`: `web/index.html` xoá bộ lọc đã lưu khi `localStorage.setItem` ném lỗi (đầy bộ nhớ, bị chặn): vẫn báo "Đã xoá" dù bộ lọc còn nguyên trong storage và trong danh sách.
- `saved-filter-hidden-button-visible`: nút `#delFilter` có thuộc tính `hidden` nhưng CSS inline đặt `display` thắng `hidden`, nên nút vẫn hiện khi không có bộ lọc nào được chọn.
- Hai lỗi cùng một trang.

### pr75-paired (đối chứng, thêm từ PR #81)
- Kiểm tra trùng `@id` kịch bản giữa các file (`checkAll`/`idConflicts`, validation ở `/api/save` và `/api/upload`). Không có lỗi chuẩn; test endpoint `@id trùng với file khác` đạt. Không phải bằng chứng chắc chắn không có bug.

### pr77-final và pr78-control (đối chứng, không có lỗi chuẩn)
- pr77 phải bác bỏ: `docker-actions-not-pinned`. Cũng sai: cho rằng `actions/checkout@v7`, `setup-node@v7`... "không tồn tại" (kiến thức model cũ hơn phiên bản thật).
- pr78 phải bác bỏ: `unreachable-schema-input` (`schema.required` có thể undefined; các schema cố định trong `contracts.mjs` đều có `required`).
- pr78 lỗi thật ngoài đáp án: trigger `push` tạm thời còn sót trong `pr-review.yml` (comment ghi "remove before merge").

## Cảnh báo sai đã gặp (đã đối chiếu code)

- pr63-original: "nút Dừng có thể dừng nhầm lần chạy khác": server chỉ cho một lần chạy tại một thời điểm.
- pr63-original: "`api('api/stop')` gửi GET": `api()` trong `index.html` mặc định POST.
- pr63-original: "XSS qua `badge()`": `badge()` đã gọi `esc()`.
- pr63-original/fixes: "race trong `stopRun` truy cập `proc` null": dùng `proc?.child === child`; và `startRun` đồng bộ giữa `running = id` và `proc = { child }`.
- pr63-fixes: "`leaveForm` coi là đã lưu khi form không hợp lệ": hàm trả `!dirty`, vẫn ở lại trang.
- pr47: "endpoint tài khoản bị chặn bởi kiểm tra dự án": các endpoint này xử lý trước kiểm tra đó.
- pr47: "thiếu try/catch quanh `saveUser`/`setRole`/`deleteUser`", "server vẫn báo thành công", "không kiểm tra mật khẩu 8 ký tự": `need()` ném lỗi, `catch` bao ngoài trả JSON 500, và `saveUser` có kiểm tra độ dài.
- pr47: "tick checkbox không phát sự kiện `input`": trình duyệt hiện nay có phát.
- pr49: "`r` chưa gán khi fetch lỗi rồi truy cập `r.errors`": `catch` đã `return null`.
- pr78: "header `Content-Type` null làm `.trim()` ném lỗi": optional chaining chặn cả chuỗi.
- pr54: "race giữa hai tab khi Lưu bộ lọc: tab khác ghi vào `localStorage` giữa `readFilters()` và `writeFilters(l)` làm mất bộ lọc": hai lời gọi chạy đồng bộ liền nhau sau khi hộp thoại đóng, không có `await` xen giữa, nên không có khe để tab khác chen vào.

## Lỗi thật ngoài đáp án đã gặp

- pr63-original: `aiCheck` trong `web/editor.html` gán `$('#text').value = t` (không phát `input`), nên không đánh dấu chưa lưu; rời trang sẽ mất bản AI.
