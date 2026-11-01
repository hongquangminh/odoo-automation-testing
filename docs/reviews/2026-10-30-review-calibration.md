# Kết quả calibration bot review sau PR #78

> Ghi chú sau này: pipeline `/ai-review` đã được gỡ và thay bằng PR-Agent (`docs/PR-AGENT.md`). Bộ case và kết quả calibration được chuyển sang `benchmarks/pr-review/`.

**Quyết định: giữ shadow; chưa bật auto-comment hoặc required merge check.** Hàng rào bằng chứng và khả năng hoàn tất pipeline đã cải thiện, nhưng bot chưa tìm được lỗi nào trong chín lỗi lịch sử được kiểm tra độc lập. Một báo cáo rỗng không phải chứng nhận PR an toàn.

## Phạm vi và dữ liệu

PR #80 thêm bằng chứng caller/entrypoint cho finding được xác nhận, feedback coverage ngay khi nộp MCP, số liệu coverage/token/cache và workflow calibration luôn shadow. Không sửa code sản phẩm, approve hoặc merge. Probe không có network, không gọi Odoo/AI thật. Các lượt review LLM chạy bằng secret sẵn có trong GitHub Actions.

Sáu ca được ghim base/head đầy đủ trong [eval-cases.json](../../benchmarks/pr-review/eval-cases.json):

| Ca | Head | Lỗi đã biết cần phát hiện |
|---|---|---:|
| #63 gốc | `617643a41a379f444ad852750e80ffb163cdf985` | 3 |
| #63 sau sửa | `dc75a3c31ca6390dc904d5e2b6a007723893cb01` | 1 |
| #47 gốc | `487113763f786f609a6c74682635c1cae325e245` | 3 |
| #49 gốc | `f75c2bcc2b8c8c6b7c7df3d8885753190defc596` | 2 |
| #77 cuối | `eb6144deb4ca2f79fc2a9e1bef17a99e64d949c7` | 0 đã biết |
| #78 control | `d7a17a7c02d033d34e6b9464d4f7fe6876e12dba` | 0 đã biết |

Đáp án, labels, script gold và kết quả nằm ngoài snapshot/prompt của agent. #49 và #63 có luồng UI trùng nhau; #78 là control dùng để điều chỉnh, không phải tập giữ kín. Có ít nhất ba PR ngoài #63 (#47/#49/#77), nhưng không đủ tính độc lập để suy rộng chất lượng model.

Labels là đánh giá độc lập của Codex qua source và tái hiện Chromium, **chưa phải phê duyệt của con người**. Không dùng confidence hoặc việc hai LLM đồng ý làm nhãn đúng/sai.

## Kết quả thực tế

### Lượt đầu, trước feedback coverage tại submit

[Run 41143697729](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41143697729), controller `1652651ad1e0e252108296f6d82fdd5ecaa85784`, thời gian workflow 23:18:45–23:37:48 UTC (19 phút 03 giây, gồm setup/queue). Tổng thời gian hai phiên agent trên sáu ca: 27 phút 56 giây; jobs chạy song song tối đa hai.

| Ca | Pipeline | Candidates | Verifier confirmed | Findings qua validator | Lỗi biết trước tìm được |
|---|---|---:|---:|---:|---:|
| #63 gốc | Hoàn tất | 2 | 2 | 0 | 0/3 |
| #63 sau sửa | Lỗi coverage diff verify | 3 | 1 | Chưa có report | 0/1 |
| #47 gốc | Verify chưa đọc source | 0 | 0 | Chưa có report | 0/3 |
| #49 gốc | Hoàn tất | 0 | 0 | 0 | 0/2 |
| #77 cuối | Verify chưa đọc source | 0 | 0 | Chưa có report | Không có positive đã biết |
| #78 control | Verify chưa đọc source | 0 | 0 | Chưa có report | Không có positive đã biết |

Chỉ **2/6 ca hoàn tất**, end-to-end recall **0/9**. Năm candidates đều không có cơ sở theo kiểm tra độc lập; ba candidates bị verifier xác nhận sai. Quote guard đã giữ hai candidate ở #63 gốc ngoài findings; #63 sau sửa không có report hợp lệ. Precision của findings được chấp nhận **không xác định** vì mẫu bằng 0, không phải 100%. Không coi bốn job lỗi là review sạch.

Các ví dụ cho thấy vấn đề nằm ở suy luận và độ phủ, ngoài lỗi orchestration:

- Race `/api/stop`: probe tự gán `proc=null` rồi destructure. Caller thật kiểm tra và gọi hàm đồng bộ, không có `await` cho callback khác chen vào. Probe không gọi endpoint thật.
- Excel bị chuyển đổi hai lần: base và head đều đã làm vậy. Probe thay converter bằng `node --version`, không đo được tác động 4s/2s mà candidate nêu.
- Gọi stop hai lần: probe gọi helper hai lần và bỏ qua guard `stoppedBy` được đặt đồng bộ tại caller thật.
- Hai candidate khác ở #63 sau sửa (upload/dashboard) được verifier bác bỏ đúng; tổng năm candidate đầu vẫn đều sai hoặc không chứng minh regression.

### Chạy lại các ca lỗi sau sửa feedback coverage

MCP `submit_review` nay kiểm tra coverage trước khi chấp nhận, trả lỗi để agent đọc thêm rồi nộp lại trong cùng phiên. Final validator giữ nguyên hàng rào. Đây là sửa protocol, không phải nới tiêu chuẩn để job xanh.

[Run 41145589681](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41145589681), controller `bfa183c3efa8cdcc64038885c845a095207c06e0`:

| Ca | Pipeline | Candidates | Verifier confirmed | Findings | Lỗi biết trước tìm được |
|---|---|---:|---:|---:|---:|
| #47 gốc | Hoàn tất | 0 | 0 | 0 | 0/3 |
| #63 sau sửa | Hoàn tất | 0 | 0 | 0 | 0/1 |
| #77 cuối | Hoàn tất | 4 | 0 | 0 | Không có positive đã biết |

Ba ca hoàn tất, nhưng bốn lỗi biết trước vẫn bị bỏ sót. Ở #77, discovery suy đoán checkout v7.0.1, setup-node v7.1.0, docker/login v4.7.0 và build-push v7.4.0 không tồn tại vì các workflow khác dùng bản cũ. Đọc trực tiếp bốn GitHub tag refs xác nhận **cả bốn tag đều tồn tại và khớp SHA trong PR**; bằng chứng được lưu trong `round2/action-tags.json`. Verifier giữ cả bốn ở uncertain, đúng ở việc không kết luận workflow sẽ hỏng khi thiếu bằng chứng mạng, nhưng vẫn nhắc lại giả định version đáng ngờ. Không cần hạ version theo các nhận định này.

[Run #78 control 41146156642](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41146156642), controller `0fdff0d4e6b15f06020e981e092212870b71b366` (reviewer core giống `bfa183c3`), cũng hoàn tất. Discovery tiếp tục đề xuất guard cho `schema.required`, tự thừa nhận chỉ hỏng nếu developer sửa schema trong tương lai; verifier đọc `validate()`/`stageSchema()` và hai schema cố định, bác bỏ đúng. Không có finding được chấp nhận. Guard đã ngăn báo nhầm cũ thành finding xác nhận, nhưng discovery vẫn lặp lại đề xuất giả định và không chứng minh precision tổng quát.

Sau recovery có report hoàn tất cho cả sáu ca (2 baseline + 4 recovery), tổng lỗi biết trước tìm được vẫn **0/9**. Đây là kết quả kết hợp các lượt, **không phải một sweep mới có 6/6 hoàn tất**. Dữ liệu mỗi lượt giữ riêng; không chạy lại hai ca baseline đã hoàn tất để chọn điểm đẹp.

## Kiểm chứng đáp án và độ phủ

[browser-gold.mjs](../../benchmarks/pr-review/browser-gold.mjs) chạy **11 tình huống đạt assertion** trên HTML/assets nguyên bản của các SHA lịch sử bằng Chromium. Tất cả request API bị mock, mọi host ngoài `calibration.invalid` bị chặn:

- Chín lỗi: nút Dừng không gọi API; đổi tên trong lúc lưu bị đánh dấu sạch sai; HTTP 500 kiểm tra file vẫn lưu; Lưu rồi tiếp tục rời trang dù còn sửa mới; xóa owner thiếu cảnh báo dữ liệu dự án; chuyển record môi trường mất sửa; lỗi mạng khóa nút tài khoản; hai lỗi lưu tương ứng của trang sinh AI.
- Hai kiểm tra âm: bản sửa #63 giữ dirty khi đổi tên giữa request và chặn save khi GET kiểm tra file trả 500.

Luồng xóa owner chỉ mở modal, không xóa thật. Tác động xóa dữ liệu được đối chiếu source `store.deleteUser(...).forEach(purge)`. Đây là bằng chứng UI/source với API mock, không phải kiểm thử tích hợp backend/Odoo production.

Coverage chỉ đếm file có ít nhất một `read_file`; **không có nghĩa đã đọc hết file**. Lượt đầu #63 gốc đọc source ở 3/17 file thay đổi (discovery), verifier 1/17; #49 đọc 2/2 mà vẫn bỏ sót hai lỗi. Lượt recovery #63 sau sửa chỉ đọc 5/21 file thay đổi, chưa đọc `web/editor.html` chứa lỗi guard. Agent còn tự nói đã đọc đầy đủ một số file trái với read receipts; public summary đã chuyển sang số đếm do validator tạo, raw narrative chỉ giữ trong audit.

Thêm reachability schema buộc agent khai caller/input và trích source, nhưng chưa chứng minh ngữ nghĩa điều kiện có thể xảy ra. Receipt đọc source, hai phiên đồng ý và probe exit 0 đều chưa đủ. Nhiều probe chỉ in lập luận hoặc sao chép helper, không tái hiện sản phẩm.

## Runtime, token và chi phí

| Lượt | CLI input tokens | CLI output tokens | Tổng agent wall time |
|---|---:|---:|---:|
| Baseline, sáu ca | 5.949.985 | 35.487 | 1.675.960 ms |
| Recovery, ba ca | 4.336.918 | 13.790 | 870.620 ms |
| Recovery #78 control | 1.237.353 | 9.470 | 358.430 ms |
| Tổng tất cả lượt | 11.524.256 | 58.747 | 2.905.010 ms |

Counters là số CLI báo, có thể tính lại context mỗi turn; không phải số token duy nhất của source. Hai CLI stages không bao gồm đầy đủ capability handshake hoặc retry bên ngoài. Cache counters hiện báo 0 và CLI estimate báo $0, nhưng **chi phí thực trả chưa biết**: chưa có báo cáo billing gateway, metadata giữ `billed_cost_usd:null`. Không lấy bảng giá model công khai áp cho alias tùy chỉnh. Artifact không chứng minh model backend thực mà gateway đã route; kết quả này không dùng để kết luận mọi model Claude Sonnet đều kém.

## Handoff và bước tiếp theo

- Giữ PR #80 draft và `REVIEW_MODE=shadow`; chưa đủ chất lượng để bật auto-comment hay coi là điều kiện merge. Các thay đổi guard/metrics có thể review độc lập với quyết định chọn model.
- Workflow calibration và đọc audit chuyển về manual-only, bỏ toàn bộ push trigger tạm và run ID hardcode. Workflow audit kiểm tra run đã xong, không gọi model hoặc chờ nhiều phút. Một lần thu audit recovery trước khi run xong đã timeout; không phải lỗi model/sản phẩm, dữ liệu được đọc từ job logs sau đó, không gọi lại LLM để lấy audit.
- Đã lưu raw candidates, decisions, probe scripts, coverage, labels và totals ở [thư mục calibration](../../benchmarks/pr-review/calibration-2026-10-30). Không xóa ca thất bại hoặc gộp rerun để cải thiện điểm.
- Hướng nên thử tiếp là bảo đảm quét đủ nhóm thay đổi và tạo kiểm thử từ entrypoint thật; sau đó so sánh một model/provider độc lập trên ca giữ kín mới với cùng ngân sách. Cần đo recall lẫn precision và đối chiếu billing. Chưa triển khai thêm kiến trúc hoặc tiếp tục chạy trả phí chỉ để tìm kết quả đẹp.

Kiểm thử controller: 52 unit tests, smoke giao thức bằng API giả qua Claude/OpenCode, OpenCode truncated bị chặn, actionlint. Các kiểm tra này xác minh orchestration/guard; kết quả quality ở trên mới phản ánh lượt review gateway thật. Gold Chromium 11 tình huống không gọi dịch vụ thật. CI xanh không thay cho đánh giá con người.
