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
| Model | variable `PR_AGENT_MODEL`, nếu không có thì `REVIEW_MODEL` | `kr/claude-sonnet-4.5` |

PR-Agent gọi gateway theo chuẩn OpenAI Chat Completions qua LiteLLM (model `openai/<model>`). Gateway trả SSE khi request không ghi rõ `stream:false`, mà LiteLLM bỏ hẳn trường `stream`, nên workflow ép streaming (`litellm.custom_llm_provider` cùng `litellm.force_streaming_*`). Thiếu một trong các thiết lập đó thì PR-Agent báo lỗi `Empty or invalid response from LLM endpoint`.

## Nâng cấp PR-Agent

Lấy digest của bản mới rồi thay vào dòng `uses: docker://pragent/pr-agent@sha256:...`:

```sh
docker buildx imagetools inspect pragent/pr-agent:<version>-github_action --format '{{.Manifest.Digest}}'
```
