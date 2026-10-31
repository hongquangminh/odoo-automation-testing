# Đối chiếu context và cách đọc source

Mục tiêu: kiểm tra cùng một model có hoàn tất review trong ngân sách tốt hơn khi giảm context lặp và phân bổ việc đọc source. Đây là thí nghiệm về cách tổ chức review, không đổi model production hay bật auto-comment.

PR này dựa trên PR #81; khi #81 chưa merge thì base của PR là nhánh #81. Thứ tự tích hợp: #81 trước, rồi PR này. Các guard, bằng chứng và số liệu của #81 được giữ nguyên.

## Hai chế độ

| Thành phần | legacy | focused-v1 |
|---|---|---|
| Model/engine | Alias được đóng băng cho mỗi run / OpenCode 1.19.5 | Giống legacy |
| Context khai báo cho model | 128.000 | 32.768, input 32.768 |
| Compaction | Mặc định của CLI | auto/prune, reserved 8.192, giữ recent 6.000 |
| Tạo title phụ | Mặc định của CLI | Tắt |
| `changes` | Patch đến 30.000 ký tự/file | Metadata và plan; patch chỉ khi yêu cầu, tổng tối đa 6.000 ký tự |
| Source bắt buộc ở discovery | Ít nhất một file thay đổi | Phần đầu 40 dòng và context các hunk runtime được quảng bá trong diff |
| Cách đọc source | Theo yêu cầu của agent | `read_next` cấp tối đa 12.000 ký tự source/lượt, tối đa ba vùng; vùng tối đa 80 dòng |
| `read_file` | Đến 250 dòng/60.000 ký tự | Đến 120 dòng/12.000 ký tự, trả `next_start` khi chưa hết |
| Probe | Tối đa 8/stage | Tối đa 2/stage, discovery phải nhận đủ vùng source trước |

`focused-v1` là một gói thay đổi về context và phân bổ công việc. Kết quả không được dùng để quy mọi khác biệt cho riêng compaction hoặc một thông số.

## Bằng chứng và giới hạn coverage

Plan lấy từ metadata của snapshot bất biến, không lấy từ gold labels. Các vùng hunk có thêm 12 dòng ngữ cảnh, gộp phần giao nhau và chia thành đoạn ngắn. Phần đầu file giúp thấy imports, CSS và thiết lập entrypoint; nó không tự chứng minh đã theo đủ caller.

File bị xoá đọc ở base, đổi tên giữ path cũ, thiếu patch dùng toàn bộ source đọc được; source runtime không có trong snapshot chặn hoàn tất. Docs, test-only và lockfile được ghi là optional. Whitelist runtime phù hợp repository này, không phải phân loại mọi ngôn ngữ hoặc loại dữ liệu. Coverage chỉ xác nhận source đã được tool gửi; không khẳng định hiểu đúng hay review toàn file.

Discovery chưa nhận đủ vùng bắt buộc sẽ bị chặn probe/submission. Receipt chỉ ghi đúng các dòng thật được trả về, kể cả khi chạm trần ký tự; dòng dài quá giới hạn vẫn chưa đọc và không được ghi receipt giả. `read_file` đọc lại vẫn được phép sau compaction. Audit đếm source chars, số dòng đã gửi, dòng duy nhất và số dòng giao nhau, tách từng stage/ref/path.

Verifier vẫn là phiên mới; mọi quote/caller/evidence phải khớp HEAD và có receipt độc lập. Nó không bắt buộc quét lại hết plan, vì nhiệm vụ là bác bỏ từng candidate. Summary do compactor tạo là dữ liệu không đáng tin, không thay cho source hoặc bằng chứng. `focused-v1` luôn shadow; prepare và publisher đều chặn chế độ comment cho profile này.

## Kiểm chứng CLI trước khi gọi model thật

Smoke dùng đúng OpenCode 1.19.5 với API local giả đã buộc xảy ra một lượt compaction. Kết quả:

- Compactor không có tools, title request đã tắt.
- Typed submission qua MCP còn hoạt động sau compaction; output truncated vẫn bị từ chối.
- Usage giả của bốn lượt review là 33.000 input/400 output; compactor thêm 7.777 input/77 output. CLI báo đúng 40.777/477.
- Guard input 35.000 dừng tại step compactor ở 37.777, trước các step tiếp theo. Vì vậy usage compactor quan sát được qua CLI đi qua guard.

Đây là test giao thức/cấu hình với model giả, không chứng minh summary của model thật đúng. `intermediate_stop_events` là số stop trung gian quan sát được, không phải bộ đếm compaction có xác thực. CLI có thể bỏ counters của request phụ hoặc retry; billing gateway vẫn chưa có. Giới hạn usage không phải hạn mức tiền cứng.

## Thí nghiệm cố định

Hai snapshot hồi quy đã được dùng trong calibration: `pr49-original` tại `f75c2bcc2b8c8c6b7c7df3d8885753190defc596` và `pr54-paired` tại `93d60a46b814b9f5f7540a4117969e87eb5df06b`. Mỗi ca có hai lỗi đã tái hiện. Đây là dữ liệu để điều chỉnh/hồi quy, không phải tập giữ kín hay benchmark tổng quát.

Hai profile dùng cùng controller, model alias, engine, SHAs và ngân sách generation: 16 lượt/stage, output 4.000/phản hồi, 250.000 observed input/cache và 20.000 output+reasoning/stage. Một lần/profile/ca, tối đa hai job song song, không chạy lại chọn kết quả. Giới hạn source/probe và compaction khác nhau vì chính đó là thay đổi đang đo. Cùng alias/gateway chưa xác minh được backend thực.

Gold/submissions/labels nằm ngoài dữ liệu của agent; body PR lịch sử bị bỏ vì có thể công bố lỗi/sửa lỗi về sau. Kết quả lỗi hạ tầng, budget stop, thiếu receipt và truncated đều là chưa hoàn tất, không phải review sạch. Labels do Codex kiểm tra độc lập, chưa phải phê duyệt của con người.

## Kết quả

[Run 41171467032](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41171467032), controller `f9f05a2dd607d2685f35c2de1ff28c2586d13097`:

| Lượt | legacy #49/#54 | focused #49/#54 | Phiên review bắt đầu |
|---|---|---|---:|
| Attempt 1 | Cả hai bị HTTP 503 ở capability gate | Cả hai bị HTTP 503 ở capability gate | 0 |
| Attempt 2, thử lại cả bốn job sau lỗi hạ tầng | Cả hai vẫn HTTP 503 | Cả hai vẫn HTTP 503 | 0 |
| Attempt 3, sau khi người dùng yêu cầu tiếp tục khoảng bốn giờ sau | Cả hai HTTP 404 ở gate | Cả hai HTTP 404 ở gate | 0 |

Lượt thử lại dùng nguyên controller, dataset, alias và ngân sách. Đây là một lần thử lại sau lỗi hạ tầng trước review, không phải chạy lại chọn finding hoặc tăng ngân sách. Sau attempt 2 đã dừng gọi. Khi người dùng yêu cầu tiếp tục khoảng bốn giờ sau, thử lại cả matrix một lần trên nguyên controller ở attempt 3; không có review chất lượng nào được chạy lại. Không gọi thêm completions sau attempt 3.

Log attempt 1/2 ghi `Chat Completions tool challenge: Provider HTTP 503; response omitted`; attempt 3 ghi `Provider HTTP 404`. Engine/model chưa qua gate, không có CLI metrics, tool đọc source hoặc report hoàn tất. Vì vậy **hiệu quả giảm input, completion, precision và recall trên model thật chưa đo được**, không được ghi 0/4 như điểm chất lượng model hoặc coi hai chế độ tương đương. Billing của các request gate chưa có; không suy miễn phí từ việc CLI chưa chạy. Các status này chưa đủ phân biệt endpoint/router, model route, gateway/upstream hay quota; không kết luận model suy luận lỗi.

Code mới đã được kiểm chứng offline, nhưng chưa có bằng chứng giảm chi phí hay tăng khả năng tìm lỗi trên gateway thật. Giữ default legacy/model production và shadow. Khi endpoint LLM hoạt động trở lại, chạy manual **Review context comparison** với `case_set=all` trên commit cần kiểm tra; giữ kết quả mới tách khỏi ba attempt bị chặn. Cần kiểm tra `REVIEW_BASE_URL` và hỗ trợ `/v1/chat/completions` với tools/stream; không tự đổi key/model chỉ dựa vào 503/404.

## Kiểm chứng và bàn giao

Core profile đã qua review độc lập; CSS và trường hợp file giữ path nhưng xoá hết nội dung được sửa bằng regression test. Evaluator mới cũng được review độc lập, yêu cầu cặp cùng ca và đúng attempt; lượt bị gate chặn có recall/usage bằng null, không phải số 0 chất lượng. Edge bảo thủ: session bị hard-cancel trước khi flush metrics có thể bị đếm là chưa bắt đầu dù đã có source receipts; các lượt trong báo cáo đều có ledger rỗng nên không bị edge này.

Tất cả push trigger tạm của thí nghiệm đã gỡ; workflow đối chiếu chỉ chạy manual. Default vẫn legacy và cấu hình model production không đổi. Không approve/merge. Các audit/provenance của từng attempt và summary máy tính nằm trong `.github/review/fixtures/context-2026-10-31/`, ngoài dữ liệu gửi cho model.

## Chuyển nguồn model sau khi Kiro hết hạn mức

Người dùng xác nhận `REVIEW_MODEL` đã đổi sang `cmc/MiniMaxAI/MiniMax-M3`. Workflow context trước đây ghim Kiro, vì vậy không tự nhận thay đổi biến này. Workflow mới lấy input `model` nếu có, nếu không dùng `vars.REVIEW_MODEL` rồi `secrets.REVIEW_MODEL`; thiếu alias thì dừng, không ngầm quay lại Kiro. Không thay đổi workflow/model production.

Plan đóng băng alias và URL HTTPS không chứa credential, kèm run ID, controller và fingerprint SHA-256 trong artifact; API key không nằm trong artifact này. Cả bốn job tải đúng artifact ID và xác minh trước khi gọi provider. Rerun cả workflow tải cấu hình từ attempt 1, kể cả khi biến repository đã đổi. Nếu artifact gốc chưa được tạo hoặc hết hạn, rerun dừng: cần tạo run mới. Muốn đổi model phải tạo run mới; không rerun run Kiro cũ. Fingerprint xác minh tính nhất quán nội bộ, không phải chữ ký hay bằng chứng backend gateway.

Số liệu MiniMax sẽ được lưu riêng với ba attempt Kiro bị chặn, trên cùng hai snapshot và ngân sách generation cũ. Chưa có kết luận chất lượng MiniMax trước khi đủ audit.
