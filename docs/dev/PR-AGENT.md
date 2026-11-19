# PR-Agent: lệnh AI trên Pull Request

Workflow `.github/workflows/pr-agent.yml` chạy [PR-Agent](https://github.com/The-PR-Agent/pr-agent) (image `pragent/pr-agent` 0.49.0, ghim theo digest) khi có comment lệnh trên PR. Nó không tự chạy khi mở PR. PR-Agent thay cho pipeline `/ai-review` cũ (đã gỡ; lịch sử xem trong git).

## Lệnh

Comment trên PR (chỉ owner/member/collaborator, bot hoặc người ngoài gõ thì bị bỏ qua):

| Lệnh | Kết quả |
|---|---|
| `/review` | Comment tóm tắt review: rủi ro, độ khó review, vấn đề bảo mật |
| `/describe` | Viết lại tiêu đề và mô tả PR, thêm nhãn |
| `/improve` | Gợi ý sửa code, comment inline theo dòng |
| `/ask "câu hỏi"` | Hỏi đáp về thay đổi trong PR |

Mỗi lệnh khoảng 1 lần gọi model, trả lời bằng tiếng Việt (`config.response_language=vi-VN`). Có thể thêm tham số, ví dụ `/review --pr_reviewer.extra_instructions="Tập trung vào test Playwright"`. Tham số nhạy cảm như `openai.api_base` bị PR-Agent chặn.

Workflow phải có trên `main` thì lệnh mới hoạt động.

## Gateway

Dùng gateway chuẩn OpenAI qua các secret và variable sau:

| Cấu hình | Nguồn | Mặc định |
|---|---|---|
| API key | secret `REVIEW_API_KEY` | (bắt buộc) |
| Base URL | variable/secret `REVIEW_BASE_URL` | `https://9r.m4x.id.vn/v1` |
| Model | variable `PR_AGENT_MODEL` (không kế thừa `REVIEW_MODEL`) | `cmc/deepseek/deepseek-v4-pro` |
| Model dự phòng | `config.fallback_models` trong workflow | `ag/gemini-3.8-flash-high` (benchmark luôn tắt dự phòng) |
| Ngưỡng token diff | `config.max_model_tokens` trong workflow | `100000` |

PR-Agent gọi gateway theo chuẩn OpenAI Chat Completions qua LiteLLM (model `openai/<model>`). Gateway trả SSE khi request không ghi rõ `stream:false`, mà LiteLLM bỏ hẳn trường `stream`, nên workflow ép streaming (`litellm.custom_llm_provider` cùng `litellm.force_streaming_*`). Thiếu một trong các thiết lập đó thì PR-Agent báo lỗi `Empty or invalid response from LLM endpoint`.

## Chọn model (benchmark 2026-11-01)

Chạy PR-Agent 0.49.0 (`/review` + `/improve`, ngưỡng 100k token) trên 6 case calibration trong `tools/pr-review-bench/eval-cases.json` (9 lỗi chuẩn, 2 case đối chứng). Mỗi model chạy 1 lần, phát hiện được chấm bằng cách đối chiếu code lịch sử.

| Model | Lỗi chuẩn tìm ra (/9) | Cảnh báo `/review` sai | Trả sai định dạng | `/review` mỗi case |
|---|---|---|---|---|
| `cmc/deepseek/deepseek-v4-pro` | 1 | 0/3 | 0 | ~1–5 phút |
| `cmc/zai-org/GLM-5.2` | 1 | 2/3 | 0 | ~1–6 phút |
| `cmc/moonshotai/Kimi-K2.7-Code` | 1 (chỉ ở `/improve`) | 4/6 | 1 | ~2–5 phút |
| `kr/claude-sonnet-4.5` | 0,5 | ≥7/11 | 0 | ~30 giây |
| `cmc/Qwen/Qwen3.7-Max` | 0 | 2/5 | 1 | ~1 phút |

Khi deepseek lỗi hoặc hết giờ (đã gặp: treo 9 phút rồi trả rỗng, thử lại 6 phút rồi mất kết nối), PR-Agent chuyển sang model dự phòng. Cách này không cắt được lệnh cứ stream chậm mà không lỗi: bước PR-Agent bị cắt sau 15 phút và bot comment "chưa chạy xong". Gateway từng khoá gemini ~7 ngày sau benchmark; nếu còn khoá thì dự phòng cũng lỗi và kết quả như trước.

Mặc định chọn deepseek-v4-pro vì `/review` của nó ít nhiễu nhất, đổi lại chậm hơn. Cần nhanh thì đặt `PR_AGENT_MODEL=kr/claude-sonnet-4.5`. Mọi model đều bỏ sót phần lớn lỗi race condition và trạng thái giao diện, và đều lặp lại một cảnh báo sai đã biết ở pr78. `/improve` nhiễu ở mọi model. Vì vậy coi kết quả PR-Agent là gợi ý cần kiểm tra lại, không phải phán quyết.

### Giai đoạn 1: ghép phần giảm nhiễu từ `/ai-review` (2026-11-01)

Workflow thêm ba thứ lấy từ `/ai-review`:
- **Quy tắc review** đặt vào `pr_reviewer.extra_instructions` và `pr_code_suggestions.extra_instructions`, rút gọn từ prompt của `/ai-review` cũ (`.github/review/prompts.mjs`, đã gỡ). Ví dụ: đầu vào sai định dạng chỉ là bug khi caller tạo ra được; race cần một thứ tự xen kẽ khả thi; phải tìm guard/validation trước khi kết luận; cùng danh sách vùng nghiệp vụ cần ưu tiên. Các quy tắc đặt ở env của workflow nên PR không sửa được.
- **`pr_code_suggestions.suggestions_score_threshold=7`**: bỏ các gợi ý `/improve` mà PR-Agent tự chấm dưới 7 điểm.
- **Bỏ qua lệnh lặp và báo lỗi:** gõ lại `/review` hoặc `/improve` trần trên commit đã có kết quả thì bỏ qua, không tốn token (lệnh có tham số vẫn chạy). Nhận biết bằng marker ẩn `pr-agent:done cmd=… sha=<head> rev=<model>` mà workflow tự comment sau khi PR-Agent chạy xong thành công, nên push commit mới, đổi model, hoặc lần chạy trước bị lỗi đều chạy lại được. Hai lệnh trần gõ sát nhau trên cùng PR chạy lần lượt (chung một nhóm concurrency, lượt chờ cũ hơn bị huỷ) nên lượt sau thấy marker và bị bỏ qua; lệnh có tham số, `/describe`, `/ask` không bị huỷ. Run lỗi thì bot comment link tới run.

Benchmark trên cùng 6 case, mỗi model chạy 2 lần, so với lần chạy trước khi thêm quy tắc (cùng ngưỡng 100k):

| | deepseek-v4-pro trước | deepseek-v4-pro sau (lần 1 / lần 2) | sonnet-4.5 trước | sonnet-4.5 sau (lần 1 / lần 2) |
|---|---|---|---|---|
| Lỗi chuẩn tìm ra (/9) | 1 | 1 / **2** | 0,5 | 0 / 0 |
| Cảnh báo `/review` sai (đã xác minh) | 0 | 0 / 0 | ≥7 | ≥4 / ≥4 (phần lớn còn lại không kiểm chứng được) |
| Lỗi thật ngoài đáp án | 0 | 1 / 1 (nút AI không đánh dấu chưa lưu) | 0 | 0 / 1 (trigger tạm còn sót ở pr78) |
| pr77: báo version action "không tồn tại" | 3 gợi ý sai | sạch / sạch | sạch | sạch / sạch |
| pr78: cảnh báo sai `schema.required` | có | thiếu dữ liệu / **không** | có | **không** / **không** |

deepseek-v4-pro tìm thêm được `account-owner-delete-data-warning` và không còn mắc hai lỗi nhiễu ở các case đối chứng. sonnet-4.5 hết cảnh báo sai ở pr78 nhưng vẫn đưa nhiều cảnh báo race/thiếu xử lý lỗi không đúng, nên không khuyến nghị kể cả khi cần nhanh. Hai lệnh `/improve` của deepseek lỗi cùng một giây do gateway, không tính vào chất lượng.

Lưu ý: bộ benchmark không phải tập kiểm tra độc lập. Danh sách vùng ưu tiên trong quy tắc có từ prompt của `/ai-review` từ trước, nhưng trùng loại lỗi trong đáp án, nên kết quả có thể tốt hơn so với PR thực tế. Mỗi model chỉ chạy 2 lần trên 9 lỗi chuẩn, nên chênh lệch 1 lỗi chưa có ý nghĩa thống kê.

### Thêm model nhóm `ag/` (cùng cấu hình giai đoạn 1, mỗi model chạy 2 lần)

| Model | Lỗi chuẩn tìm ra (/9) | Số cảnh báo `/review` mỗi lần | Cảnh báo sai | Thời gian `/review` | Ổn định |
|---|---|---|---|---|---|
| `cmc/deepseek/deepseek-v4-pro` (mặc định) | 1 / 2 | ~5 | 0 (đã xác minh) | 1–8 phút | 2 lần `/improve` lỗi do gateway |
| `ag/gemini-3.8-flash-high` | 1 / 1 | 1–2 | ~1, cộng 1 ý phụ sai | 1–6 phút | sau benchmark bị khoá "reset after 166h" |
| `ag/claude-sonnet-4-6` | 0 / 0 | ~11 | nhiều, gồm `schema.required` ở pr78 cả 2 lần | ~45 giây | tốt |
| `kr/claude-sonnet-4.5` | 0 / 0 | ~11 | ≥4 | ~30 giây | tốt |

- **gemini-3.8-flash-high** là model duy nhất tìm ra `stop-button-empty-dataset` (`data-stop` không có giá trị nên `dataset.stop === ""`). Model này rất ít cảnh báo: 9/12 lượt trả "No major issues". Nhưng ngay sau benchmark, gateway khoá model khoảng 7 ngày, nên không dùng làm mặc định được.
- **sonnet-4.6** nhanh nhưng nhiễu như sonnet-4.5. Nhiều cảnh báo tự phủ định ngay trong đoạn văn, và nó bỏ qua quy tắc về đầu vào mà caller không tạo ra được.
- **Không gọi được:** `ag/claude-sonnet-5-5` (cả `-high`, `-medium`, `-low`) và `ag/claude-opus-5-5` trả 503 với upstream 404 "Requested entity was not found", kể cả khi thử lại sau thời gian khoá.
- deepseek và gemini bắt các lỗi khác nhau. Gộp lại, hai model phủ 3/9 lỗi chuẩn.

Trên gateway, các biến thể `-thinking` và `-agentic` của `kr/claude-*` chèn thêm nội dung vào câu trả lời nên không hợp với PR-Agent. Các model `oc/*` và `mmf/*` lúc benchmark trả lỗi 400/429.

### Ba case mới pr51, pr54, pr75 (2026-11-01, chạy trên GitHub Actions)

Lần chạy đầu tiên của workflow `pr-agent-benchmark.yml`, với model mặc định `cmc/deepseek/deepseek-v4-pro` và cấu hình hiện tại của `pr-agent.yml`, mỗi case 2 lần ([lần 1](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41274825676), [lần 2](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41274827408)).

| Case | Lần 1 | Lần 2 |
|---|---|---|
| pr51 (1 lỗi chuẩn) | trúng `compare-response-overwrites-newer-selection` | không có kết quả: `/review` lỗi do gateway |
| pr54 (2 lỗi chuẩn) | trúng `saved-filter-delete-storage-error-success`; 1 cảnh báo sai | bỏ sót cả 2 ("No major issues") |
| pr75 (đối chứng) | sạch | sạch |

- **pr51:** PR-Agent chỉ ra rằng `refresh()` 4 giây một lần gọi `syncPick()` và bật lại nút So sánh trong lúc request còn chờ, nên phản hồi cũ về muộn ghi đè kết quả mới. Đáp án tái hiện lỗi qua đường đổi lựa chọn, nhưng cùng nguyên nhân gốc (không kiểm tra phản hồi đã cũ) và cùng hậu quả, nên tính là trúng.
- **pr54:** cảnh báo sai ở lần 1 là "race giữa hai tab": `readFilters()` và `writeFilters()` chạy đồng bộ liền nhau, không có `await` xen giữa. Lỗi nút `hidden` vẫn hiện do CSS inline bị bỏ sót cả 2 lần.
- **pr75:** không có cảnh báo nào ở cả 2 lần.
- **Gateway:** 3/12 lệnh không có kết quả. `/improve` của pr51 lần 1 lỗi sau 656 giây. Ở lần 2, `/review` của pr51 và `/improve` của pr54 cùng lỗi lúc 05:19 với `TransferEncodingError` rồi `BadGateway`, có vẻ là sự cố chung của gateway. pr51 chậm: mỗi lệnh `/review` mất 7–8 phút.

Gộp với 6 case cũ (deepseek-v4-pro, cấu hình hiện tại, 2 lần): lần 1 tìm ra **3/12** lỗi chuẩn, lần 2 tìm ra **2/11** (thiếu dữ liệu pr51). Cả 3 case đối chứng (pr75, pr77, pr78) đều không có cảnh báo `/review` sai trong các lần có dữ liệu sau giai đoạn 1. Kết luận không đổi: model bắt được một phần lỗi thật và ít nhiễu, nhưng kết quả dao động mạnh giữa các lần chạy; mỗi cảnh báo vẫn cần người kiểm tra lại.

## Chạy lại benchmark

Workflow `.github/workflows/pr-agent-benchmark.yml` (chạy thủ công) dùng đúng cấu hình của `pr-agent.yml`, chỉ thay model. Cách chạy và chấm điểm xem `tools/pr-review-bench/README.md` và `tools/pr-review-bench/rubric.md`. Nên chạy lại sau khi đổi model, sửa quy tắc review hoặc nâng PR-Agent.

## Nâng cấp PR-Agent

Lấy digest của bản mới rồi thay vào dòng `uses: docker://pragent/pr-agent@sha256:...`, đồng thời sửa `pr-agent==0.49.0` trong `pr-agent-benchmark.yml` cho cùng phiên bản:

```sh
docker buildx imagetools inspect pragent/pr-agent:<version>-github_action --format '{{.Manifest.Digest}}'
```
