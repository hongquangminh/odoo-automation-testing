# Auto review có kiểm chứng (agent-v4)

Thay context-v2 gửi một lượt diff/source bằng agent đọc code theo nhu cầu và một phiên verifier độc lập. Bot chỉ đưa review tham khảo, không approve, merge hoặc quyết định PR đã an toàn. CI xanh và hai LLM đồng ý không chứng minh mọi finding đúng.

## Kiến trúc

1. **Prepare:** workflow tin cậy từ `github.workflow_sha` đọc trạng thái/quyền, chốt head và base branch tip. Lấy `merge_base_commit.sha` từ compare API để xuất snapshot **base tại merge-base**, khớp three-dot diff của PR. Base tip được giữ riêng để kiểm tra lúc đăng. Không checkout/chạy code PR trên host. Bỏ symlink, binary, file trên 2 MB, tổng trên 30 MB và fixture đáp án đánh giá; công khai phần bỏ qua và `snapshot_total_bytes` trong manifest.
2. **Capability gate:** dùng secret hiện có kiểm tra tool call, tool result và stream kết thúc đầy đủ. Ưu tiên Anthropic Messages → Claude Code Action chính thức. Chỉ fallback Chat Completions → OpenCode khi giao thức/capability không được hỗ trợ. 401/403/429/5xx/network failure không được coi là tín hiệu đổi engine.
3. **Discovery:** agent dùng MCP để xem diff, list/search/read source head/base và tạo candidates JSON. Không có công cụ shell/file built-in hay GitHub write tools.
4. **Verification:** phiên mới, không resume discovery. Tự đọc lại source và cố bác bỏ từng candidate; trả confirmed/rejected/uncertain. Không tự thêm finding ngoài danh sách. Có thể chạy probe Node trong container cách ly.
5. **Validation:** quote phải khớp dòng head thực tế; verifier phải thực sự `read_file` tại vị trí trích dẫn (`search` chưa đủ). Probe ID phải đến từ tool receipt của phiên verify, không timeout/lỗi hạ tầng. Candidate rejected không phải kiểm lại quote; candidate confirmed nhưng sai quote/thiếu bằng chứng chuyển sang uncertain kèm lý do, không làm mất finding hợp lệ khác. Thiếu decision, sai SHA, output lỗi/truncated/không JSON hoặc echo key vẫn chặn toàn bộ publication. CRLF được chuẩn hoá khi đọc, không thêm dòng rỗng ảo ở EOF.
6. **Publisher:** job riêng nhận quyền comment, kiểm tra lại repository/PR/base branch tip/ref/head, trạng thái và marker. Chỉ tạo issue comment; không có lệnh approve/merge. Một comment mỗi PR/head/base-tip/version. Đổi base là một phạm vi review mới; sự kiện `edited` chỉ chạy khi retarget base. Sửa title/body bị bỏ qua và dùng concurrency group riêng để không huỷ review đang chạy, kể cả shadow chưa có comment marker. Manual run vẫn cho phép chạy lại shadow cùng SHA để đo chất lượng.

Claude Code Action được dùng trực tiếp, không thông qua wrapper `drillan`/`indoor47`. Không dùng nguyên plugin `code-review` có luật bỏ qua PR đã được Claude comment; tracking ở đây dựa trên SHA.

## Cấu hình và kích hoạt

Giữ secret **`REVIEW_API_KEY`** đang dùng. Không chép key vào source, tài liệu, command hoặc comment.

| Variable | Mặc định | Ý nghĩa |
|---|---|---|
| `REVIEW_BASE_URL` | `https://9r.m4x.id.vn/v1` | Gateway của dự án. Variable trước, rồi secret cùng tên. |
| `REVIEW_MODEL` | `kr/claude-sonnet-4.5` | Variable trước, rồi secret cùng tên. |
| `REVIEW_ENGINE` | `auto` | `auto`, `claude` hoặc `opencode`. |
| `REVIEW_MODE` | `shadow` | `shadow` lưu artifact, `comment` mới đăng review tham khảo. |
| `REVIEW_MAX_TURNS` | `48` | Giới hạn mỗi phiên cho cả hai CLI; số nguyên 8–64. |
| `REVIEW_OUTPUT_TOKENS` | `16000` | Output budget cho OpenCode; số nguyên 4000–32000, cần phù hợp model/gateway. |

Sau merge workflow vào main:

1. **Actions → AI PR review → Run workflow**, chọn main, nhập PR đang mở, evaluation_case=`none`, review_mode=`shadow`.
2. Xem bước capability gate để biết engine được chọn. Cấu hình sai/auth lỗi phải được sửa, không ép fallback để che lỗi.
3. Xem Step Summary và artifact `verified-review-<run>-<attempt>`: `review.md`, `review.json`, `candidates.json`, `verification.json`, snapshot manifest và tool receipts.
4. Sau khi đánh giá chất lượng đạt yêu cầu, đặt variable `REVIEW_MODE=comment`. Commit mới kích hoạt bằng `synchronize`, không dùng cron. Manual input `review_mode` được ưu tiên trong lần chạy tay.

Các PR fork, draft, đã đóng được bỏ qua trước khi hỏi quyền collaborator. Actor không có write/maintain/admin hoặc endpoint permission trả 404 (ví dụ bot không phải collaborator) được bỏ qua kèm notice, trước khi gọi provider. Lỗi auth/hạ tầng GitHub như 401/403/5xx vẫn fail để không che cấu hình sai. Calibration thủ công đã định nghĩa được phép review PR đã đóng nhưng vẫn đòi actor có quyền ghi và luôn shadow. Marker trùng hoặc PR đổi head/base/state cũng có notice giải thích việc không review/đăng.

### Tương thích provider

Claude Code qua `ANTHROPIC_BASE_URL` cần **Anthropic Messages**, tool-use/tool-result, streaming và model/capability tương thích CLI. Handshake dùng x-api-key như SDK; URL chỉ có Chat Completions không đủ. Model alias có thể không hỗ trợ toàn bộ trường mà Claude CLI gửi dù handshake cơ bản qua: khi đó job fail và cần kiểm tra cấu hình gateway/CLI.

Nếu gateway chỉ có Chat Completions, có thể đặt `REVIEW_ENGINE=opencode`; bearer key và model hiện có được giữ. OpenCode được ghim **opencode-ai@1.19.5** vì cấu hình MCP của 2.x khác 1.x; đã smoke test bản được ghim, không nâng major mà chỉ sửa số version. Claude CLI ghim **2.1.312**, Action và image probe ghim commit/digest.

`REVIEW_API_STYLE` của context-v2 không còn dùng; engine/capability gate thay thế. Kiểm tra gateway thật ngày 2026-10-30 đã qua tool round trip và streaming bằng Chat Completions, chọn OpenCode ([run 41084798947](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41084798947)). Đây là bằng chứng cho capability gate tại thời điểm chạy; không thay cho kiểm chứng toàn pipeline hoặc đánh giá chất lượng review.

Capability gate gửi rõ `stream: false` và `Accept: application/json` cho tool challenge đầu tiên; lượt tool result sau đó mới yêu cầu SSE. Nếu gateway vẫn trả non-JSON, log ghi protocol/phase, HTTP status, loại response (`html`, `event-stream`, `empty`, `invalid-json`), MIME đã giới hạn và số byte. Không ghi body, header tuỳ ý, key hay URL chứa credential. Khi cả Messages lẫn Chat thất bại, giữ lý do của cả hai để phân biệt endpoint không hỗ trợ với lỗi gateway/auth. Log cũ chỉ ghi `Provider returned invalid JSON` không đủ kết luận gateway đã trả dạng nào.

Một số gateway Chat Completions đóng SSE sau frame `finish_reason: stop`, không gửi `[DONE]`. Gate chấp nhận tín hiệu stop này sau khi đọc hết response và xác nhận đúng câu trả lời challenge; không coi text đúng đơn thuần là hoàn tất nếu thiếu cả stop và `[DONE]`. Truncation (`length`, content filter, v.v.), stream error event và JSON giả làm stream vẫn bị từ chối. Log lỗi round trip ghi protocol/format, số frame, terminal/ready-match boolean và độ dài; không ghi nội dung model hay nonce. [Run chẩn đoán trước sửa](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41084147660) đã có `ready_match=true` nhưng `terminal=false`; bản sửa nhận stop đã qua gateway thật.

OpenCode nộp kết quả qua MCP **`submit_review`**, có input schema riêng cho discovery và verification. Tool chỉ ghi receipt ở đường dẫn cố định của stage, kiểm tra schema/SHA và credential trước khi ghi; không cho ghi source hay đường dẫn tuỳ ý. Controller xoá receipt cũ trước mỗi invocation, yêu cầu receipt mới và CLI kết thúc bình thường. Câu xác nhận cuối có thể là văn xuôi; không dùng nó để suy ra findings. Receipt đúng không thay cho kiểm tra coverage/quote/probe hoặc verifier độc lập. CLI bị truncated/lỗi vẫn bị chặn dù đã nộp receipt. Claude tiếp tục dùng structured output của Action.

Khi dùng **Re-run failed jobs**, job sau nhận **artifact ID từ output của job đã upload**, không tự suy tên bằng `github.run_attempt` mới. `merge-multiple: true` giữ manifest ở đúng thư mục đích khi tải theo ID. Tên artifact vẫn có run/attempt để tra cứu. Artifact hết retention cần **Re-run all jobs** để tạo lại snapshot. Rerun một workflow cũ vẫn dùng code cũ: để kiểm chứng bản sửa chưa merge, chạy **Run workflow** từ nhánh chứa bản sửa, nhập PR đích và giữ `shadow`.

## Bằng chứng và metrics agent-v4

Mỗi decision confirmed phải có `reachability.scope=current_entrypoint`, trích đúng source của entrypoint/caller được verifier đọc độc lập, cùng input origin, scenario và constraints. Helper-only, input giả định, quote không khớp hoặc thiếu receipt chuyển uncertain. Đây là hàng rào khai báo bằng chứng, chưa phải chứng minh ngữ nghĩa khả năng xảy ra.

OpenCode kiểm tra coverage ngay trong `submit_review`, trả lỗi để agent đọc thêm và nộp lại; final validator giữ cùng checks. Public summary do validator tạo từ counts; raw narrative discovery nằm riêng để audit. Coverage ghi changed files, file có ít nhất một source read, unread list, số read calls/source chars/probes; một đoạn đọc không có nghĩa cả file đã được review. Probe script được lưu trong ledger qua credential guard để kiểm tra việc có thực sự gọi entrypoint hay chỉ sao chép helper; không echo lại script cho model.

Metadata giữ CLI input/output/cache counters, estimate và `billed_cost_usd:null` khi chưa có billing. CLI estimate bằng 0 không có nghĩa miễn phí; handshake và retry ngoài CLI có thể thiếu. Không suy giá thực từ alias model.

### Chạy calibration và đọc audit

1. Actions → **Review quality calibration** → Run workflow, chọn nhánh controller và `case_id` (mặc định `all`). Workflow này luôn shadow và không có publisher, kể cả PR đã merge. Nó dùng OpenCode/Chat Completions đã kiểm tra capability, secret hiện có, tối đa hai jobs song song; mỗi job tối đa 25 phút. Chỉ chạy khi cần đo chất lượng vì có phát sinh chi phí provider.
2. Sau khi run hoàn tất, Actions → **Inspect calibration artifacts** → Run workflow → nhập run ID. Workflow chỉ có quyền đọc, không gọi provider; audit gồm cả report chưa hoàn tất (`completed:false`, `findings:null`) để không coi job lỗi là review sạch.
3. Đọc logs `CALIB_AUDIT` hoặc artifact gốc, đối chiếu từng candidate/decision và finding, lưu labels riêng. Script `eval.mjs` chỉ tính điểm từ report đã hoàn tất; ca lỗi phải báo failure riêng. Labels do Codex kiểm tra vẫn cần con người xác nhận, không tự gọi là human approval.

Tái hiện đáp án lịch sử bằng Chromium có chặn/mô phỏng mọi request API:

```bash
# Cần Playwright Chromium và các commit fixture đã fetch:
node .github/review/fixtures/browser-gold.mjs
# Nếu dùng Chromium của hệ thống:
CALIBRATION_CHROMIUM=/usr/bin/chromium node .github/review/fixtures/browser-gold.mjs
```

## Công cụ và giới hạn

- `changes`: diff theo trang, tối đa 20 file/trang, patch 30.000 ký tự/file mỗi response. Patch bị cắt phải đọc file nguồn đầy đủ theo khoảng dòng.
- `list_files`, `search`, `read_file`: source ngoài diff cũng có thể đọc; mỗi lượt đọc tối đa 250 dòng/60.000 ký tự. Không có trần 60 KB/file như context-v2. Verifier không được khẳng định đã xem file chưa đọc.
- `run_probe`: JavaScript tối đa 32.000 ký tự, Node 22, 15 giây, 512 MB, 1 CPU, 64 PID; nguồn/dependencies chỉ đọc, chỉ `/tmp` ghi được, không network/secrets/Docker socket. Tối đa 8 probe/phiên. Không phải môi trường có browser/Playwright đã cài.
- Dependencies lấy từ **trusted workflow checkout** bằng `npm ci --ignore-scripts`, không chạy lifecycle script PR. Khi dependency PR thay đổi, probe chưa đại diện chính xác dependency mới; phải ghi giới hạn.
- Chỉ có read/source tools và container probe được expose. Source là dữ liệu ngoài cwd agent; `.claude`/`.opencode`, hooks và config của PR không được tự nạp.
- Lỗi hạ tầng probe không được chuyển thành bug sản phẩm. Exit không thành công do assertion có thể là bằng chứng, phải giải thích expected/actual từ output thực tế.
- Agent mặc định 48 lượt/phiên; job review 25 phút, mỗi OpenCode invocation tối đa 8 phút. OpenCode output mặc định 16.000 token, stdout streaming bị dừng nếu vượt 5.000.000 ký tự; đây là guard của ứng dụng, không phải `maxBuffer` của Node `spawn`. Prompt yêu cầu mô tả ngắn và dành lượt cho JSON cuối. Ngân sách lớn hơn giảm nguy cơ hết lượt/token nhưng chưa chứng minh đủ cho mọi PR và có thể tăng chi phí; provider vẫn cần hạn mức chi tiêu ở tài khoản gateway. Output truncated tiếp tục bị từ chối.
- Artifact được upload kể cả khi review job thất bại để giữ manifest, output đã parse an toàn và tool receipts cho điều tra. Không upload session/runtime/raw process output có thể chứa credential. Publisher chỉ chạy sau review job thành công.
- Model/source text được escape thành văn bản thuần trong comment: không ảnh/link Markdown, HTML hoặc mention ngoài ý muốn. Chỉ renderer tạo link GitHub và mã hoá từng path segment. Dedupe bỏ qua khác biệt tiêu đề nhưng xét path/line/trigger/impact; không chỉ dùng path/line vì hai lỗi độc lập có thể cùng nằm trên một dòng.
- Token/thời gian/chi phí CLI (nếu có) lưu trong metadata và báo cáo. Giá CLI có thể sai với alias; request phụ/handshake có thể không nằm trong counters. Billing provider mới là nguồn chi phí chính xác.

## Đánh giá trước khi bật comment

Các calibration case có đáp án riêng trong `.github/review/fixtures/eval-cases.json`:

- `pr63-original`: SHA `617643a`; ba regression F5–F7 phải được tìm; bốn lỗi cũ được tách phạm vi.
- `pr63-fixes`: SHA `dc75a3c`; bảy repro gốc đã sửa, còn lỗi guard Lưu rồi tiếp tục. Không được báo các lỗi đã sửa là còn tồn tại.
- `pr47-original` và `pr49-original`: các lỗi tài khoản/cấu hình và lưu bản nháp AI; #49 có luồng trùng #63.
- `pr77-final`: negative control, không có blocker đã biết, không chứng minh không có bug.
- `pr78-control`: regression control cho báo nhầm schema không thể tới từ caller hiện tại, không phải tập giữ kín.

Chạy tay workflow với `pr_number=63` và evaluation_case tương ứng. Luôn shadow, kể cả PR đã merge. Agent không nhận fixture đáp án hoặc body PR hiện tại (body có thể đã công bố lỗi/sửa lỗi sau thời điểm snapshot).

Người review đối chiếu từng finding, tạo file labels:

```json
{
  "head": "<40-character-reviewed-sha>",
  "findings": [
    {"id":"F1","valid":true,"case_id":"<known-case-id-or-null>","severity_correct":true}
  ]
}
```

Mỗi finding trong report phải được gắn nhãn đúng một lần. Dùng JSON null cho case_id nếu là bug thật ngoài tập đã biết. Chạy:

```bash
node .github/review/eval.mjs .github/review/fixtures/eval-cases.json pr63-original review.json labels.json
```

Đo precision, recall trên lỗi có nhãn, sai severity, báo lại lỗi đã sửa và ba báo nhầm đã biết. Không dùng confidence của LLM làm nhãn đúng/sai. Chạy thêm ít nhất ba PR độc lập, nhiều lần; không dùng calibration PR63 làm bằng chứng tổng quát. Với tập độc lập, đề xuất mục tiêu precision >=90% kèm công khai số mẫu/recall, không đạt precision bằng cách luôn trả rỗng.

**Kết quả calibration agent-v4 ngày 2026-10-30 chưa đạt yêu cầu.** Lượt đầu 2/6 ca hoàn tất, không tìm được 9 lỗi đã biết; recovery cải thiện khả năng hoàn tất nhưng vẫn bỏ sót lỗi. Findings bằng 0 không cho phép kết luận precision 100%. Xem [báo cáo, giới hạn và bằng chứng](reviews/2026-10-30-review-calibration.md). Unit tests và smoke API giả chỉ chứng minh protocol/orchestration/guard hoạt động. Giữ shadow, chưa gắn bot thành required merge check.

Kết quả lịch sử agent-v3 trên PR #78: [shadow run 41087712612](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41087712612), head `d7a17a7c02d033d34e6b9464d4f7fe6876e12dba`, đã hoàn tất discovery, verifier và finalize bằng gateway thật/OpenCode. Discovery khoảng 178 giây, verifier khoảng 66 giây. Báo cáo có **một P2 được người kiểm tra xác định là báo nhầm**: `matches()` bị gọi với schema thiếu `required` trong probe tách rời, nhưng entrypoint thật chỉ chọn hai schema cố định từ `contracts.mjs`, đều có `required`. Điều kiện probe không được tạo bởi caller hiện tại. Hai agent đồng ý và probe thành công vẫn không chứng minh khả năng xảy ra trong ứng dụng. Giữ shadow; mẫu này không phải benchmark tổng quát và không chứng minh precision/recall đạt yêu cầu. Số token/chi phí CLI cần đối chiếu billing gateway; số cost bằng 0 không chứng minh lượt chạy miễn phí.

## So sánh model có giới hạn

Workflow **Paired review model comparison** dùng cố định `kr/claude-sonnet-4.5` và `kr/glm-5`, cùng controller, prompts, OpenCode, snapshots và ngân sách: 16 lượt/phiên, output config 4.000 token/phản hồi; dừng khi CLI báo vượt 250.000 input/cache hoặc 20.000 output + reasoning token trong phiên. Một request có thể vượt ngưỡng trước khi guard quan sát được; đây không phải hạn mức tiền cứng. Missing usage, capability failure hoặc output truncated vẫn là review chưa hoàn tất. Workflow không có publisher, không thay model đang dùng của **AI PR review**.

Workflow **Inspect review model catalogue** chỉ đọc `/models`, không gọi completions; ID được công bố không chứng minh quyền sử dụng, backend hoặc giá. Cả hai model vẫn qua capability gate trước review. [Thiết kế, bằng chứng và kết quả paired experiment](reviews/2026-10-31-review-model-comparison.md) được tách khỏi calibration trước để không so các ngân sách khác nhau như cùng một benchmark. Kết quả: Sonnet 0/4 hoàn tất, GLM 2/4, không tìm được lỗi đã biết nào được xác nhận; chưa đủ để đổi model hoặc bật comment.

## Thử nghiệm context và phân bổ đọc source

`focused-v1` là profile opt-in chỉ dành cho shadow trên OpenCode; workflow review production mặc định vẫn legacy. Nó thay patch dump lớn bằng overview và `read_next`, bắt buộc discovery nhận phần đầu file và vùng hunk runtime trước khi probe/submission, cùng trần source/patch/probe nhỏ hơn. Quote/caller/verifier guards không đổi, và publisher chặn profile focused kể cả khi yêu cầu comment.

Profile dùng context 32.768, compaction auto/prune và tắt title phụ. Smoke đúng CLI đã kiểm tra usage compactor đi qua guard và request reviewer/compactor gửi output cap 4.000. Source receipts chỉ là bằng chứng đã nhận code, không chứng minh hiểu đúng. [Thiết kế, kiểm chứng và các lượt bị gateway chặn](reviews/2026-10-31-review-context-budget.md) ghi rõ kết quả MiniMax: input ở discovery thấp hơn, nhưng cả bốn job đều chưa hoàn tất, chưa chứng minh hiệu quả cho một review hợp lệ.

Sau khi endpoint hỗ trợ Chat Completions/tools/stream hoạt động, chạy manual **Review context comparison**, `case_set=all`. Thí nghiệm luôn paired, cùng alias được đóng băng từ input `model` hoặc cấu hình `REVIEW_MODEL`, ngân sách 16 lượt/4.000 output/250.000 input-cache/20.000 output+reasoning mỗi stage. Cấu hình không chứa API key được kiểm tra bằng run/controller/fingerprint và giữ nguyên kể cả khi rerun tất cả job. Artifact attempt 1 thiếu/hết hạn thì dừng; đổi model cần tạo run mới. Không bật comment hoặc rerun chọn kết quả. Ba attempts Kiro cũ chưa qua gate (503, sau đó 404), nên không coi chúng là điểm precision/recall; kết quả MiniMax được lưu riêng.

## Kiểm thử và bảo trì

```bash
node .github/review/review.test.mjs
# Với hai CLI đã cài vào PATH:
node .github/review/smoke.mjs claude
node .github/review/smoke.mjs opencode
# Docker và image đã pull; REVIEW_PROBE_IMAGE là digest trong workflow:
node .github/review/smoke.mjs probe
```

`Review pipeline tests` chạy unit/transport/probe tests bằng API giả, không dùng secret provider. CI/CD web test hiện tại giữ nguyên. Khi nâng CLI/Action, chạy lại smoke và calibration; không sửa prompt để ép đáp án benchmark.

Marker: `<!-- auto-review:agent-v4:<PR>:<HEAD_SHA>:<BASE_TIP_SHA> -->`. `manifest.base` và JSON của hai agent là **merge-base**, `manifest.base_tip` là đầu nhánh base lúc prepare. Commit Git xác định nội dung bất biến; force-push thay nội dung làm đổi SHA, không thể thay cây của cùng commit SHA qua một force-push thông thường. Publisher dùng head/base-tip lease để chặn stale report; không cần checkout và chạy lại source PR trong publisher. Comment context-v2 cũ không bị sửa/xóa; version mới được review lại cùng cặp head/base-tip đúng một lần. Default shadow tránh xuất bản ngay một reviewer chưa được đánh giá chất lượng.
