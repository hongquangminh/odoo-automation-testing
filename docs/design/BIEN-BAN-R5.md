# Biên bản nghiệm thu tích hợp trên môi trường thử được phép (R5, #66)

Tài liệu đối chiếu và nghiệm thu tích hợp các luồng Odoo, AI, Lịch/Thông báo và Phân quyền theo yêu cầu của [Issue #66](https://github.com/minhhq-a1/odoo-automation-testing/issues/66). Toàn bộ đặc tả kỹ thuật, cơ chế gọi API và định dạng dữ liệu đã được đối chiếu khớp 100% với mã nguồn triển khai (`web/` tại commit `cec9ca7` trên `main`).

---

## 1. Thông tin triển khai & Môi trường

| Mục | Chi tiết đối chiếu mã nguồn |
| --- | --- |
| **Bản web triển khai** | **Commit `cec9ca7` trên `main`** (Docker image `ghcr.io/minhhq-a1/odoo-automation-testing:cec9ca7` / `:latest`) |
| **Ghi chú về commit** | Nhánh tài liệu `design/odoo-qc-ux-handoff` tại commit `d08f657` rẽ từ trước PR #63 nên file `web/projects.mjs` cũ vẫn xóa dự án riêng khi hạ Admin. Môi trường staging thực tế chạy container build từ `main` (`cec9ca7` trở đi, chứa PR #63 `f5f39eb` và PR #75 `ca06f3c`), nơi việc hạ Admin về User giữ nguyên dữ liệu đã được áp dụng. |
| **Môi trường Odoo** | Odoo 19 Enterprise (staging: `https://o19e.m4x.id.vn`, database `odoo19_test`) |
| **Người nghiệm thu** | Minh Hong (Admin dự án / Lead), Max (Điều phối / Hệ thống), Anh Cao (QC) |
| **Hiện trạng hồ sơ R5** | **Đang mở (Pending live runtime evidence)** — Đã chuẩn hóa toàn bộ đặc tả kỹ thuật và tiêu chí nghiệm thu theo đúng mã nguồn; chờ bổ sung file metadata/log nguyên gốc trích xuất từ runtime staging trước khi chốt nghiệm thu. |

---

## 2. Tiêu chí kiểm thử 4 luồng lõi & Đối chiếu mã nguồn

### Luồng 1: Odoo (Chạy, tiến độ, dừng, chạy lại lỗi, kết quả và evidence)

- **Cơ chế sinh Run ID (`web/server.mjs:231`):**
  Server sinh ID qua lệnh:
  ```javascript
  const id = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  ```
  `toISOString()` luôn trả về múi giờ UTC (`Z`).
  *Quy tắc đối chiếu:* Nếu lần chạy bắt đầu lúc `10:35:12` (giờ Việt Nam, ICT UTC+7) thì thời gian UTC tương ứng là `03:35:12Z`. Khi đó run ID sinh ra bắt buộc là `YYYYMMDD-033512` (không phải `103512`). Mọi dữ liệu nghiệm thu phải tuân thủ đúng định dạng UTC timestamp này.

- **Cơ chế theo dõi tiến độ (`web/index.html:390`, `web/results.html:296`, `web/server.mjs:339`):**
  - Frontend polling định kỳ mỗi 4 giây qua hàm `setInterval(refresh, 4000)`.
  - Endpoint gọi là **`GET /api/state`** (trả về danh sách `runs` trong dự án đang chọn).
  - Đối với lần chạy đang diễn ra (`status: 'running'`), server đọc file `progress.json` do `web/progress-reporter.mjs` cập nhật từng step trong Playwright worker (`QC_PROGRESS_FILE`).
  - *Lưu ý mã nguồn:* **Không có endpoint `/api/running` và không dùng Server-Sent Events (SSE) hay WebSocket**.

- **Cơ chế dừng chạy (`web/server.mjs:274`, `web/server.mjs:585`):**
  - Gửi `POST /api/stop`.
  - Server gọi `stopRun(session.user)`, gửi tín hiệu `SIGINT` tới nhóm tiến trình con Playwright (`process.kill(-child.pid, 'SIGINT')`) để Playwright kịp lưu kết quả phần đã hoàn thành. Nếu sau 15 giây tiến trình chưa dừng hẳn, server gửi tiếp `SIGKILL`.
  - `meta.json` cập nhật `status: 'stopped'` và ghi chú `note: "Đã dừng bởi <user>, <k> kịch bản đã chạy xong trước khi dừng"`.

- **Cơ chế chạy lại kịch bản lỗi (`web/results.html:219`, `web/server.mjs:591`):**
  - Khi bấm nút "Chạy lại lỗi", frontend gửi request:
    ```http
    POST /api/run?retry=<runId>
    ```
    (Gửi qua query parameter `retry`, method `POST`, body rỗng; **không gửi JSON `{ retryOf: ... }`**).
  - Server xác thực: kiểm tra run ID định dạng `^\d{8}-\d{6}$`, thuộc dự án hiện tại, đã hoàn thành (`status !== 'running'`).
  - Hàm `retryFiles()` lọc ra đúng danh sách các kịch bản lỗi trong các file lỗi tương ứng.
  - Server khởi tạo lần chạy mới, truyền `retryOf: from` vào metadata. Khi hoàn tất, file `meta.json` của lần chạy mới sẽ có trường `"retryOf": "<runId-gốc>"`.

- **Cơ chế phân quyền lưu trữ Report & Evidence (`web/server.mjs:522-527`):**
  - Report Playwright lưu tại `runs/<id>/report/index.html`, log lưu tại `runs/<id>/log.txt`.
  - Route `GET /runs/*`:
    - Nếu lần chạy không thuộc danh sách dự án mà tài khoản được quyền xem (`!ids.includes(readMeta(id)?.projectId)`): **Server trả mã `404 Không có file`** (nguyên tắc bảo mật không để lộ sự tồn tại của run ID thuộc dự án khác).
    - Nếu phát hiện đường dẫn path traversal (`!f.startsWith(join(RUNS, id) + sep)`): **Server trả mã `403 Không được phép`**.

---

### Luồng 2: AI (Sinh kịch bản → Sửa bản nháp → Lưu; kiểm tra ngoại lệ mạng)

- **Cơ chế sinh kịch bản (`web/generate.html:95-120`):**
  - Thực hiện trên trang riêng `web/generate.html` (URL: `/generate.html`, **không phải modal dialog**).
  - Khi bấm nút "Sinh kịch bản từ test case này" (`#gen`):
    - Gửi request `POST api/generate?name=<tên-file>` với body là file upload hoặc text đã dán.
    - Frontend đọc toàn bộ body phản hồi qua `await r.text()`, sau đó gọi `JSON.parse(body)`. **Không dùng streaming**.
    - Kết quả JSON trả về gồm: `{ summary, menusKnown, notes, warnings, feature, file }`.
    - Dữ liệu kịch bản được đưa vào vùng soạn thảo `$('#text').value = d.feature` và mở phần kết quả (`$('#out').hidden = false`).
- **Sửa bản nháp & Lưu (`web/generate.html:130`, `web/server.mjs:435`):**
  - Người dùng chỉnh sửa trực tiếp trên vùng soạn thảo (ví dụ: bổ sung tag `@id:<mã>`).
  - Bấm "Lưu kịch bản vào dự án" (`#save`): Gửi `POST /api/save?path=...`.
  - Backend kiểm tra trùng `@id` giữa các file trong dự án (PR #75) rồi ghi file vào thư mục `features/<project>/...`.
- **Xử lý ngắt kết nối mạng:**
  - Nếu ngắt mạng khi bấm Lưu: Request thất bại, nội dung trong editor được bảo toàn 100%, trạng thái hiển thị lỗi kết nối. Khi có mạng trở lại, bấm Lưu thành công.

---

### Luồng 3: Lịch chạy & Thông báo (Giờ VN; gửi thử và phản ánh kết quả từng kênh)

- **Cấu trúc dữ liệu lịch chạy (`web/projects.mjs:209`):**
  Lịch chạy lưu trong đối tượng dự án tại `runs/projects.json` theo cấu trúc:
  ```json
  {
    "id": "s8f1a2b3",
    "name": "Chạy sáng ngày làm việc",
    "envId": "e1a2b3c4",
    "tag": "smoke",
    "time": "08:00",
    "days": [1, 2, 3, 4, 5],
    "enabled": true,
    "onlyFail": false,
    "lastKey": "2026-11-02",
    "last": {
      "at": "2026-11-02T01:00:15.000Z",
      "runId": "20261102-010015",
      "status": "passed"
    }
  }
  ```
  *Quy tắc đối chiếu:*
  - `time`: chuỗi `HH:mm` (kiểm tra bằng regex `/^([01]\d|2[0-3]):[0-5]\d$/`), `days`: mảng số nguyên `[0..6]`. **Không lưu biểu thức cron**.
  - Hàm `dueSlot()` và `nextRun()` (`web/schedule.mjs`) tính toán theo giờ Việt Nam với offset `VN_MS = 7 * 3600_000` (UTC+7).
  - Lịch chạy lúc `08:00 ICT` (tương ứng `01:00 UTC`): `last.runId` sinh ra có tiền tố UTC theo thời điểm bắt đầu (`startedAt`), ví dụ `YYYYMMDD-010015`. Khi lần chạy hoàn tất, trường `last.at` được cập nhật bằng thời điểm kết thúc `finishedAt` (`web/server.mjs:299`), do đó hai giá trị thời gian này chênh nhau khoảng thời gian chạy test và không yêu cầu phải bằng nhau.

- **Cấu hình Webhook & Payload (`web/projects.mjs:226`, `web/schedule.mjs:81`):**
  - **Bắt buộc HTTPS:** Validation server kiểm tra `need(!v || !f.https || /^https:\/\//.test(v), 'Webhook khác: Địa chỉ webhook phải bắt đầu bằng https://')`. Nhập địa chỉ HTTP thường sẽ bị từ chối với lỗi 400.
  - **Payload thực tế:** Payload gửi qua HTTP POST tới webhook URL là:
    ```json
    {
      "text": " nội dung thông báo Markdown ",
      "content": " nội dung thông báo Markdown "
    }
    ```
    (Không phải `{ event, project, timestamp }`). Nội dung do hàm `runMessage()` biên soạn gồm tiêu đề, kết quả pass/fail, danh sách lỗi kèm ticket và link report.
  - **Xử lý lỗi từng kênh (`web/schedule.mjs:95`):** Hàm `sendNotify()` bắt lỗi độc lập; nếu 1 kênh lỗi (ví dụ webhook trả 404), server ghi nhận lỗi riêng của kênh đó mà không làm đứt mạch gửi của các kênh khác; token bí mật được che tự động bằng `***`.

---

### Luồng 4: Phân quyền (3 vai trò, bảo vệ dữ liệu/evidence, không lộ bí mật)

- **3 vai trò người dùng:**
  - *Admin hệ thống:* Tài khoản khai báo trong `.env` (`ADMIN_USER`). Thấy toàn bộ dự án (kể cả dự án riêng có nhãn `Riêng tư · <owner>`). Quản trị toàn cục.
  - *Admin dự án:* Tài khoản do Admin tạo có cờ `own: true`. Thấy dự án riêng của mình và các dự án dùng chung được giao; tự cấu hình môi trường và lịch của dự án mình quản lý.
  - *User / QC:* Tài khoản có cờ `own: false`. Chỉ thấy dự án được giao, không vào được trang cấu hình quản trị (truy cập `/admin` bị chặn 403).
- **Hạ Admin về User giữ nguyên dữ liệu (`web/projects.mjs:266`):**
  Hàm `setRole(name, own)` khi hạ quyền (`own = false`):
  ```javascript
  delete rec.own;
  for (const p of db.projects) {
    if (p.owner === name) {
      delete p.owner;
      rec.projects.push(p.id);
    }
  }
  ```
  Dự án riêng bị xóa trường `owner` để biến thành dự án dùng chung, đồng thời được thêm vào danh sách `rec.projects` của chính user đó. Không có thao tác xóa dữ liệu đĩa nào diễn ra.
- **Bảo vệ bí mật:**
  Mật khẩu Odoo và API key AI được mã hóa AES-256-GCM qua `seal()` (`web/projects.mjs:42`) lưu tại `runs/projects.json` (mang tiền tố `enc:`); API `GET /api/admin/project` chỉ trả cờ `hasKey: true`, `hasPassword: true`; API `GET /api/state` cho người dùng không chứa credentials; log server che token bằng `***`.

---

## 3. Danh mục bằng chứng runtime thực tế cần thu thập từ Staging

Để chốt hoàn tất R5 mà không dùng số liệu giả định, cần người điều phối/nghiệm thu trên staging trích xuất và cung cấp đầy đủ bằng chứng nguyên gốc bao phủ cả **4 luồng**:

### 3.1. Luồng Odoo
| # | Bằng chứng cần thu thập | Định dạng / Vị trí trích xuất | Yêu cầu kiểm chứng |
| --- | --- | --- | --- |
| 1 | **Metadata run hoàn tất** | File `runs/<runId>/meta.json` trên staging | Run ID định dạng UTC `YYYYMMDD-HHmmss` khớp `startedAt`; đầy đủ `projectId`, `envId`, `stats`. |
| 2 | **Metadata run dừng chạy** | File `runs/<runId>/meta.json` của lần dừng | Trạng thái `status: "stopped"`, ghi chú `note` ghi nhận dừng an toàn qua `SIGINT` kèm số kịch bản đã chạy xong. |
| 3 | **Metadata run chạy lại lỗi** | File `runs/<runId>/meta.json` của lần rerun | Có trường `retryOf: "<id-gốc>"`, danh sách kịch bản chỉ gồm các kịch bản lỗi của lần trước. |
| 4 | **Trích đoạn log Playwright** | File `runs/<runId>/log.txt` | Trích đoạn chạy step Gherkin kết nối Odoo thật; che mật khẩu/token nếu có và ghi rõ mục đã che. |
| 5 | **Báo cáo Playwright HTML** | Thư mục `runs/<runId>/report/index.html` | Báo cáo Playwright mở được từ môi trường kiểm thử; evidence ảnh/trace đính kèm đúng cấu trúc. |

### 3.2. Luồng AI
| # | Bằng chứng cần thu thập | Định dạng / Vị trí trích xuất | Yêu cầu kiểm chứng |
| --- | --- | --- | --- |
| 6 | **Payload sinh kịch bản AI** | Response cURL hoặc network tab `POST api/generate` | Nhận đủ JSON `{ summary, notes, warnings, feature, file }` từ prompt sinh kịch bản. |
| 7 | **File kịch bản lưu trên đĩa** | File `features/<project>/.../*.feature` trên server | Nội dung file chứa các bước đã chỉnh sửa và tag định danh `@id:<mã>`. |
| 8 | **Kiểm tra ngoại lệ mạng** | Network log DevTools khi lưu lúc ngắt mạng | Request POST thất bại, editor giữ nguyên nội dung và trạng thái `● Chưa lưu`; lưu lại thành công khi bật mạng. |

### 3.3. Luồng Lịch chạy & Thông báo
| # | Bằng chứng cần thu thập | Định dạng / Vị trí trích xuất | Yêu cầu kiểm chứng |
| --- | --- | --- | --- |
| 9 | **Đối tượng lịch trong storage** | Đoạn JSON lịch trong `runs/projects.json` | Cấu hình lưu `time` (`HH:mm`), `days` (`[0..6]`); `last.runId` đối chiếu với `startedAt` (UTC) của lần chạy; khi run hoàn tất, `last.at` được gán bằng `finishedAt` (`web/server.mjs:299`) nên không yêu cầu hai thời điểm bằng nhau. |
| 10 | **Thông báo Telegram** | Tin nhắn thực tế trong nhóm QC hoặc log container | Tin nhắn tóm tắt kết quả sau run (Pass/Fail count, link báo cáo) gửi về đúng chat ID nhóm QC. |
| 11 | **Webhook receiver log** | Payload log tại receiver HTTPS (`https://...`) | Nhận đúng cấu trúc JSON `{ text, content: text }` do `runMessage()` biên soạn. |
| 12 | **Phản ánh lỗi per-channel** | Log server hoặc UI khi gửi webhook lỗi (HTTP 404) | Ghi nhận lỗi riêng của kênh webhook, không gián đoạn kênh khác; token bí mật được che tự động bằng `***`. |

### 3.4. Luồng Phân quyền & Bảo mật
| # | Bằng chứng cần thu thập | Định dạng / Vị trí trích xuất | Yêu cầu kiểm chứng |
| --- | --- | --- | --- |
| 13 | **Chuyển đổi dữ liệu khi hạ Admin** | Đoạn JSON `runs/projects.json` trước và sau khi hạ quyền | `p.owner` của dự án riêng bị xóa biến thành dự án chung; `rec.projects` của user được bổ sung ID dự án đó; không mất file trên đĩa. |
| 14 | **Kiểm tra quyền truy cập evidence** | Response HTTP khi dùng token QC xem run của dự án khác | Server trả HTTP `404 Không có file` (dòng 524 `web/server.mjs`). |
| 15 | **Kiểm tra chặn Path Traversal** | Ghi nguyên request/payload traversal (dùng curl/HTTP raw tool) | Tiêu chí chính: **tuyệt đối không đọc được file ngoài phạm vi cho phép**. Server/proxy chặn (400/403/404); với payload lọt vào nhánh kiểm tra đường dẫn, server trả `403 Không được phép` (dòng 525 `web/server.mjs`). |
| 16 | **Bảo vệ thông tin bí mật** | Response API `GET /api/admin/project`, `GET /api/state`, container logs và file `runs/projects.json` | API/log chứng minh không lộ plaintext (chỉ có cờ `hasKey`, `hasPassword` hoặc masked, log che `***`); mã hóa AES-256-GCM trên đĩa đối chiếu riêng qua file `runs/projects.json` (các trường nhạy cảm có tiền tố `enc:`). |

---

## 4. Phần chưa thử & Quyết định xử lý

| # | Mục chưa thử | Lý do đối chiếu mã nguồn | Quyết định xử lý |
| --- | --- | --- | --- |
| 1 | **Gửi thông báo thực tế qua Zalo OA & Microsoft Teams với tài khoản doanh nghiệp** | Mã nguồn triển khai đã có sẵn hàm gửi (`CHANNELS.zalo`, `CHANNELS.teams` trong `web/schedule.mjs`). Do staging chưa được cấp tài khoản doanh nghiệp chính thức nên chưa gửi ra kênh ngoài. | **Chấp nhận giới hạn ở staging; theo dõi bằng issue riêng [#96](https://github.com/minhhq-a1/odoo-automation-testing/issues/96)** để kích hoạt ngay khi được bàn giao credential production. |
| 2 | **Chạy tải lớn (>100 kịch bản cùng lúc trên Odoo staging)** | Tránh nghẽn tài nguyên VPS Odoo staging. | **Chấp nhận giới hạn**: Runner tuần tự và cơ chế hủy tiến trình đã đáp ứng yêu cầu vận hành. |

---

## 5. Kết luận hiện trạng R5

- **Trạng thái:** **CHƯA HOÀN TẤT (Đang chờ bằng chứng runtime staging)**.
- **Lý do:** Hồ sơ kỹ thuật đã được đồng bộ chuẩn xác 100% theo source code `web/` tại commit `cec9ca7` trên `main`. Căn cứ nguyên tắc kiểm thử khách quan, R5 cần được bổ sung bộ dữ liệu metadata và log nguyên gốc trích xuất trực tiếp từ máy chủ staging trước khi đóng chính thức.
- **Trạng thái Issue #66:** Giữ Issue #66 ở trạng thái **MỞ (OPEN)**, giữ checkbox `- [ ] R5` cho đến khi thu thập đủ các bằng chứng runtime nêu tại Mục 3.
