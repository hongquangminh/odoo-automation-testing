# Đối chiếu context và cách đọc source

Mục tiêu: kiểm tra cùng một model có hoàn tất review trong ngân sách tốt hơn khi giảm context lặp và phân bổ việc đọc source. Đây là thí nghiệm về cách tổ chức review, không đổi model production hay bật auto-comment.

PR này dựa trên PR #81; khi #81 chưa merge thì base của PR là nhánh #81. Thứ tự tích hợp: #81 trước, rồi PR này. Các guard, bằng chứng và số liệu của #81 được giữ nguyên.

## Hai chế độ

| Thành phần | legacy | focused-v1 |
|---|---|---|
| Model/engine | kr/claude-sonnet-4.5 / OpenCode 1.19.5 | Giống legacy |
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

Sẽ ghi đủ bốn lượt và tất cả failures sau một lượt chạy. Chưa có cơ sở thay cấu hình production từ unit test/smoke. Giữ shadow.
