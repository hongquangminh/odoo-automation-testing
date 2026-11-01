# PR-Agent: lệnh AI trên Pull Request

Workflow `.github/workflows/pr-agent.yml` chạy [PR-Agent](https://github.com/The-PR-Agent/pr-agent) (image `pragent/pr-agent` 0.49.0, ghim theo digest) khi có comment lệnh trên PR. Nó không tự chạy khi mở PR. PR-Agent chạy song song với `/ai-review` (xem `PR-AUTO-REVIEW.md`), và hai bên không huỷ run của nhau.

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

Dùng chung gateway với `/ai-review`, không cần secret mới:

| Cấu hình | Nguồn | Mặc định |
|---|---|---|
| API key | secret `REVIEW_API_KEY` | (bắt buộc) |
| Base URL | variable/secret `REVIEW_BASE_URL` | `https://9r.m4x.id.vn/v1` |
| Model | variable `PR_AGENT_MODEL` (không kế thừa `REVIEW_MODEL`) | `cmc/deepseek/deepseek-v4-pro` |
| Ngưỡng token diff | `config.max_model_tokens` trong workflow | `100000` |

PR-Agent gọi gateway theo chuẩn OpenAI Chat Completions qua LiteLLM (model `openai/<model>`). Gateway trả SSE khi request không ghi rõ `stream:false`, mà LiteLLM bỏ hẳn trường `stream`, nên workflow ép streaming (`litellm.custom_llm_provider` cùng `litellm.force_streaming_*`). Thiếu một trong các thiết lập đó thì PR-Agent báo lỗi `Empty or invalid response from LLM endpoint`.

## Chọn model (benchmark 2026-11-01)

Chạy PR-Agent 0.49.0 (`/review` + `/improve`, ngưỡng 100k token) trên 6 case calibration trong `.github/review/fixtures/eval-cases.json` (9 lỗi chuẩn, 2 case đối chứng). Mỗi model chạy 1 lần, phát hiện được chấm bằng cách đối chiếu code lịch sử.

| Model | Lỗi chuẩn tìm ra (/9) | Cảnh báo `/review` sai | Trả sai định dạng | `/review` mỗi case |
|---|---|---|---|---|
| `cmc/deepseek/deepseek-v4-pro` | 1 | 0/3 | 0 | ~1–5 phút |
| `cmc/zai-org/GLM-5.2` | 1 | 2/3 | 0 | ~1–6 phút |
| `cmc/moonshotai/Kimi-K2.7-Code` | 1 (chỉ ở `/improve`) | 4/6 | 1 | ~2–5 phút |
| `kr/claude-sonnet-4.5` | 0,5 | ≥7/11 | 0 | ~30 giây |
| `cmc/Qwen/Qwen3.7-Max` | 0 | 2/5 | 1 | ~1 phút |

Mặc định chọn deepseek-v4-pro vì `/review` của nó ít nhiễu nhất, đổi lại chậm hơn. Cần nhanh thì đặt `PR_AGENT_MODEL=kr/claude-sonnet-4.5`. Mọi model đều bỏ sót phần lớn lỗi race condition và trạng thái giao diện, và đều lặp lại một cảnh báo sai đã biết ở pr78. `/improve` nhiễu ở mọi model. Vì vậy coi kết quả PR-Agent là gợi ý cần kiểm tra lại, không phải phán quyết.

Trên gateway, các biến thể `-thinking` và `-agentic` của `kr/claude-*` chèn thêm nội dung vào câu trả lời nên không hợp với PR-Agent. Các model `oc/*` và `mmf/*` lúc benchmark trả lỗi 400/429.

## Nâng cấp PR-Agent

Lấy digest của bản mới rồi thay vào dòng `uses: docker://pragent/pr-agent@sha256:...`:

```sh
docker buildx imagetools inspect pragent/pr-agent:<version>-github_action --format '{{.Manifest.Digest}}'
```
