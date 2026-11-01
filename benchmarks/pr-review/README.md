# Benchmark review PR

Bộ case có đáp án để đo chất lượng công cụ review PR (hiện là PR-Agent, xem `docs/PR-AGENT.md`). Được giữ lại từ pipeline `/ai-review` cũ, đã gỡ khỏi repo; lịch sử của nó xem trong git.

| File | Nội dung |
|---|---|
| `eval-cases.json` | 6 case: PR, commit base/head cố định, lỗi chuẩn (`expected`), cảnh báo phải bác bỏ (`reject_false_alarms`) |
| `rubric.md` | Mô tả cơ chế từng lỗi chuẩn, cách chấm, các cảnh báo sai và lỗi thật ngoài đáp án đã gặp |
| `browser-gold.mjs` | Tái hiện 11 lỗi chuẩn trên Chromium với HTML lịch sử, mọi request được mock |
| `calibration-2026-10-30/` | Kết quả calibration của `/ai-review` cũ (bản ghi lịch sử, đường dẫn bên trong là đường dẫn cũ) |

Không đưa `eval-cases.json` hay `rubric.md` vào prompt của agent. Workflow benchmark loại thư mục này khỏi diff.

## Chạy benchmark PR-Agent

**Actions → PR-Agent benchmark → Run workflow**, nhập model (mặc định `cmc/deepseek/deepseek-v4-pro`) và case (`all` hoặc danh sách cách nhau bởi dấu phẩy). Workflow:
- dùng PR-Agent 0.49.0 với đúng cấu hình của `.github/workflows/pr-agent.yml` (quy tắc review, ngưỡng token, streaming), chỉ thay model;
- chạy `/review` và `/improve` ở chế độ local, không comment lên PR nào;
- in kết quả ra Step Summary và artifact `pr-agent-benchmark-<case>-<run>`.

Chấm thủ công theo `rubric.md`, đối chiếu code ở commit head trước khi kết luận một cảnh báo là sai. Nên chạy mỗi model ít nhất 2 lần: kết quả dao động giữa các lần chạy.

## Tái hiện lỗi chuẩn trên trình duyệt

Cần các commit trong `eval-cases.json` có trong git và Playwright Chromium:

```sh
node benchmarks/pr-review/browser-gold.mjs
```

## Bổ sung case

Khi gặp lỗi bị bỏ sót hoặc cảnh báo sai trên PR thật, thêm case vào `eval-cases.json` (base/head cố định) và mô tả cơ chế vào `rubric.md`. Bộ hiện tại chỉ có 9 lỗi chuẩn và không phải tập kiểm tra độc lập: quy tắc review trong `pr-agent.yml` có danh sách vùng ưu tiên trùng loại lỗi ở đây.
