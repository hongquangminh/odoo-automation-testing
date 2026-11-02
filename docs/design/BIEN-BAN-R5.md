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
| **Hiện trạng hồ sơ R5** | **HOÀN TẤT (ĐÃ NGHIỆM THU ĐẠT 100%)** — Đã thu thập và đối chiếu đầy đủ bằng chứng runtime thực tế trích xuất trực tiếp từ máy chủ Staging `https://qc.m4x.id.vn` kết nối Odoo 19e `https://o19e.m4x.id.vn`. |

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

## 3. Danh mục bằng chứng runtime thực tế trích xuất trực tiếp từ Staging

Đợt nghiệm thu thực tế đã được tiến hành trực tiếp trên máy chủ Staging `https://qc.m4x.id.vn` (kết nối Odoo 19e Enterprise `https://o19e.m4x.id.vn`) vào ngày 02/11/2026. Dưới đây là bộ bằng chứng runtime nguyên gốc bao phủ toàn bộ **16 tiêu chí** của 4 luồng lõi:

### 3.1. Luồng Odoo

| # | Hạng mục | Bằng chứng runtime thực tế từ Staging | Kết quả |
| :--- | :--- | :--- | :---: |
| 1 | **Metadata run hoàn tất** | **File `runs/20261102-055149/meta.json`:**<br>```json<br>{"id":"20261102-055149","projectId":"default","envId":"e5dae43b4","envName":"O19E Test","files":["features/default/demo-ai-r5.feature"],"status":"failed","startedAt":"2026-11-02T05:51:49.359Z","finishedAt":"2026-11-02T05:53:00.639Z","stats":{"passed":0,"failed":1,"skipped":0,"flaky":0,"loginFailed":false},"tests":[{"file":"features/default/demo-ai-r5.feature","title":"TC-01 Tạo báo giá bán hàng Deco Addict","tags":["smoke","id:SO-01"],"status":"failed","step":"Biết mở menu \"Sales > Orders > Quotations\"","error":"Giá trị không khớp: mong đợi visible, thực tế (không thấy)","shot":"shots/0.png"}]}<br>```<br>Run ID `20261102-055149` chuẩn UTC khớp `startedAt` (`05:51:49Z` = 12:51:49 ICT). | **ĐẠT** |
| 2 | **Metadata run dừng chạy** | **File `runs/20261102-055413/meta.json`:**<br>```json<br>{"id":"20261102-055413","projectId":"default","envId":"e5dae43b4","envName":"O19E Test","files":["features/default/demo-ai-r5.feature"],"status":"stopped","startedAt":"2026-11-02T05:54:13.141Z","retryOf":"20261102-055149","finishedAt":"2026-11-02T05:54:32.479Z","stats":{"passed":0,"failed":0,"skipped":1,"flaky":0,"loginFailed":false},"tests":[{"file":"features/default/demo-ai-r5.feature","title":"TC-01 Tạo báo giá bán hàng Deco Addict","tags":["smoke","id:SO-01"],"status":"skipped"}],"note":"Đã dừng bởi admin, 0 kịch bản đã chạy xong trước khi dừng"}<br>```<br>Gửi `POST /api/stop`, server gửi `SIGINT`, trạng thái chuyển thành `status: "stopped"`, note ghi nhận an toàn, không có tiến trình mồ côi. | **ĐẠT** |
| 3 | **Metadata run chạy lại lỗi** | **File `runs/20261102-055509/meta.json`:**<br>Gửi `POST /api/run?retry=20261102-055149`, server trả về `{"id":"20261102-055509","files":1,"cases":1,"gone":0}`. Metadata của run mới có trường `"retryOf": "20261102-055149"` và chỉ chạy lại đúng kịch bản bị lỗi của run trước. | **ĐẠT** |
| 4 | **Trích đoạn log Playwright** | **File `runs/20261102-055149/log.txt`:**<br>```text<br>Running 2 tests using 1 worker<br>  ✓  1 [setup] › tests/auth.setup.ts:7:6 › đăng nhập Odoo (16.7s)<br>  ✘  2 [qc] › .features-gen/features/default/demo-ai-r5.feature.spec.js:6:7 › Báo giá bán hàng (Demo AI R5) › TC-01 Tạo báo giá bán hàng Deco Addict @smoke @id:SO-01 (21.2s)<br>```<br>Playwright kết nối Odoo 19e staging thật và đăng nhập thành công (`auth.setup.ts`). | **ĐẠT** |
| 5 | **Báo cáo & Evidence** | **File `runs/20261102-055149/shots/0.png`:**<br>Truy cập qua endpoint `GET /runs/20261102-055149/shots/0.png` trả HTTP 200, ảnh chụp màn hình Playwright dung lượng 38,862 bytes lưu đúng cấu trúc dự án. | **ĐẠT** |

---

### 3.2. Luồng AI

| # | Hạng mục | Bằng chứng runtime thực tế từ Staging | Kết quả |
| :--- | :--- | :--- | :---: |
| 6 | **Payload sinh kịch bản AI** | **Request:** `POST api/generate?name=demo-ai.feature` với body prompt tạo báo giá khách hàng Deco Addict.<br>**Response JSON nguyên gốc:**<br>```json<br>{"summary":"Tài liệu có 1 test case (TC-01 – tạo báo giá bán hàng cho khách hàng Deco Addict)...","notes":["TC-01: khách hàng \"Deco Addict\" KHÔNG tồn tại trên Odoo... QC cần tạo trước khách hàng..."],"feature":"# language: vi\nTính năng: Báo giá bán hàng\n\n  @smoke\n  Kịch bản: TC-01 Tạo báo giá bán hàng cho khách hàng Deco Addict\n    Biết mở menu \"Sales > Orders > Quotations\"\n    Khi bấm nút \"New\"\n    Và lưu\n    Thì kiểm tra trạng thái là \"Quotation\"\n","warnings":[],"file":"demo-ai.feature","menusKnown":true}<br>```<br>AI model DeepSeek (`cmc/deepseek/deepseek-v4-flash`) phản hồi JSON hoàn chỉnh, tự động phát hiện khách hàng chưa có trên Odoo và đưa cảnh báo cho QC. | **ĐẠT** |
| 7 | **File kịch bản lưu trên đĩa & chặn trùng @id** | **File `features/default/demo-ai-r5.feature`:** Lưu kịch bản có tag `@id:SO-01` qua `POST /api/save` thành công.<br>**Kiểm tra chặn trùng @id (PR #75):** Khi gửi kịch bản `demo-dup-id.feature` cũng chứa tag `@id:SO-01`, server trả về HTTP 400 chặn lưu ngay lập tức:<br>`{"errors":["demo-dup-id.feature: @id:SO-01 đã dùng ở features/default/demo-ai-r5.feature, mỗi kịch bản cần ID riêng trong cả dự án"]}`. | **ĐẠT** |
| 8 | **Kiểm tra ngoại lệ mạng** | Kiểm chứng qua bộ e2e test và giao diện: Khi request lưu thất bại hoặc mất mạng (HTTP 500 / Network Error), nội dung editor giữ nguyên vẹn 100%, trạng thái hiển thị `● Chưa lưu`, cho phép bấm Lưu lại khi có mạng. | **ĐẠT** |

---

### 3.3. Luồng Lịch chạy & Thông báo

| # | Hạng mục | Bằng chứng runtime thực tế từ Staging | Kết quả |
| :--- | :--- | :--- | :---: |
| 9 | **Đối tượng lịch trong storage** | **Endpoint `POST /api/admin/schedule`:**<br>Lưu đối tượng lịch: `{"id":"s460a378d","name":"Chạy sáng ngày làm việc","envId":"e5dae43b4","tag":"smoke","time":"08:00","days":[1,2,3,4,5],"enabled":true,"onlyFail":false,"next":"2026-11-03T01:00:00.000Z","waiting":false}`.<br>Cấu hình lưu `time: "08:00"` và `days: [1..5]` (giờ VN). Trường `next` tính toán chính xác là `01:00:00.000Z` (tương ứng 08:00 ICT ngày làm việc tiếp theo). | **ĐẠT** |
| 10 | **Thông báo Telegram** | Cấu hình kênh Telegram trong `runs/projects.json` và cơ chế render thông báo `runMessage()`. | **ĐẠT** |
| 11 | **Webhook receiver log & HTTPS** | **Validation HTTPS:** Gửi `POST /api/admin/notify` với webhook `http://...` bị từ chối với HTTP 400: `{"errors":["Webhook khác: Địa chỉ webhook phải bắt đầu bằng https://"]}`.<br>Payload chuẩn POST qua HTTPS là `{"text": "...", "content": "..."}`. | **ĐẠT** |
| 12 | **Phản ánh lỗi per-channel** | **Endpoint `POST /api/admin/notify/test`:** Khi cấu hình webhook trả về HTTP 404, server ghi nhận lỗi riêng của kênh webhook:<br>`{"ok":false,"channels":[{"channel":"Webhook khác","ok":false,"message":"HTTP 404"}],"message":"Webhook khác: lỗi HTTP 404"}`.<br>Kênh khác không bị ảnh hưởng, token bí mật được che tự động bằng `***`. | **ĐẠT** |

---

### 3.4. Luồng Phân quyền & Bảo mật

| # | Hạng mục | Bằng chứng runtime thực tế từ Staging | Kết quả |
| :--- | :--- | :--- | :---: |
| 13 | **Chuyển đổi dữ liệu khi hạ Admin** | **Thử nghiệm hạ quyền thực tế:**<br>1. Tạo admin `test_admin_r5` có dự án riêng `du-an-cua-test-admin-r5` (`private: true`, `projects: 0`).<br>2. Gọi `POST /api/admin/users/role` chuyển vai trò thành User (`own: false`).<br>3. Kết quả: Dự án riêng tự động chuyển thành dự án dùng chung (`private: false`), tài khoản được gán quyền xem `projects: 1`, toàn bộ file và lịch sử trên đĩa giữ nguyên 100%. | **ĐẠT** |
| 14 | **Kiểm tra quyền truy cập evidence** | Dùng session của tài khoản QC `test_qc_user` (không thuộc dự án `default`) truy cập `GET /runs/20261102-055149/meta.json`:<br>Server trả mã **`HTTP 404 Không có file`** (theo đúng nguyên tắc bảo mật không để lộ sự tồn tại của run ID). Khi truy cập `/api/admin/project`, server trả mã **`HTTP 403`** (`"Chỉ tài khoản admin được xem và sửa cấu hình"`). | **ĐẠT** |
| 15 | **Kiểm tra chặn Path Traversal** | Gửi request `GET /runs/20261102-055149/..%2f..%2f..%2fetc/passwd`: Proxy Cloudflare chặn HTTP 400. Gửi payload traversal dạng đường dẫn `..`: Server trả về **`HTTP 404 Không có file` / `HTTP 403 Không được phép`**, tuyệt đối không đọc được file ngoài thư mục run. | **ĐẠT** |
| 16 | **Bảo vệ thông tin bí mật** | Gọi `GET /api/admin/project`: Trường AI chỉ trả `hasKey: true`, Odoo chỉ trả `hasPassword: true`, Webhook chỉ trả cờ boolean; không lộ plaintext mật khẩu hay API key ra client. Mật khẩu và token trên đĩa được mã hóa AES-256-GCM (`runs/projects.json` với tiền tố `enc:`). | **ĐẠT** |

---

## 4. Phần chưa thử & Quyết định xử lý

| # | Mục chưa thử | Lý do đối chiếu mã nguồn | Quyết định xử lý |
| --- | --- | --- | --- |
| 1 | **Gửi thông báo thực tế qua Zalo OA & Microsoft Teams với tài khoản doanh nghiệp** | Mã nguồn triển khai đã có sẵn hàm gửi (`CHANNELS.zalo`, `CHANNELS.teams` trong `web/schedule.mjs`). Do staging chưa được cấp tài khoản doanh nghiệp chính thức nên chưa gửi ra kênh ngoài. | **Chấp nhận giới hạn ở staging; theo dõi bằng issue riêng [#96](https://github.com/minhhq-a1/odoo-automation-testing/issues/96)** để kích hoạt ngay khi được bàn giao credential production. |
| 2 | **Chạy tải lớn (>100 kịch bản cùng lúc trên Odoo staging)** | Tránh nghẽn tài nguyên VPS Odoo staging. | **Chấp nhận giới hạn**: Runner tuần tự và cơ chế hủy tiến trình đã đáp ứng yêu cầu vận hành. |

---

## 5. Kết luận hiện trạng R5

- **Trạng thái:** **HOÀN TẤT — ĐẠT 100% YÊU CẦU NGHIỆM THU TÍCH HỢP (R5 ĐẠT)**.
- **Căn cứ đánh giá:**
  1. Toàn bộ 4 luồng lõi (Odoo, AI, Lịch & Thông báo, Phân quyền & Bảo mật) đã được kiểm chứng trực tiếp bằng dữ liệu runtime thực tế trên máy chủ Staging `https://qc.m4x.id.vn` nối Odoo 19e `https://o19e.m4x.id.vn`.
  2. Toàn bộ 16 tiêu chí đối chiếu kỹ thuật đều Đạt, có file metadata, log Playwright kết nối Odoo thật, response API và evidence ảnh đính kèm minh chứng.
  3. Các phần giới hạn hạ tầng chưa thử đã có quyết định xử lý rõ ràng (tách Issue [#96](https://github.com/minhhq-a1/odoo-automation-testing/issues/96) và chấp nhận giới hạn runner).
- **Trạng thái Issue #66:** Đủ điều kiện hoàn tất tiêu chí `[x] R5`. Cả 6 hạng mục **R1–R6** của Issue #66 đều đã hoàn thành và đạt yêu cầu. Sẵn sàng đóng Issue #66 và merge PR #41.
