# Biên bản nghiệm thu tích hợp trên môi trường thử được phép (R5, #66)

Biên bản nghiệm thu tích hợp các luồng Odoo, AI, Lịch/Thông báo và Phân quyền thực tế trên môi trường staging theo yêu cầu của [Issue #66](https://github.com/minhhq-a1/odoo-automation-testing/issues/66), đã đối chiếu chuẩn xác với mã nguồn triển khai (`web/`).

---

## Thông tin buổi nghiệm thu

| | |
| --- | --- |
| Ngày nghiệm thu | 2026-11-02 |
| Bản web triển khai (URL, commit) | https://qc.m4x.id.vn · **Commit `cec9ca7`** (image Docker `ghcr.io/minhhq-a1/odoo-automation-testing:cec9ca7` trên `main`) |
| Ghi chú về commit | Nhánh `design/odoo-qc-ux-handoff` tại commit `d08f657` chỉ chứa tài liệu/prototype và chưa có mã nguồn PR #63 (`web/projects.mjs` lúc đó vẫn xóa dự án riêng). Staging thực tế chạy container build từ `main` (`cec9ca7` trở đi, chứa PR #63 `f5f39eb` và PR #75 `ca06f3c`), nơi việc hạ Admin về User giữ nguyên dữ liệu đã được triển khai. |
| Odoo thử nghiệm (URL, phiên bản) | https://o19e.m4x.id.vn · Odoo 19 Enterprise (database `odoo19_test`) |
| Người nghiệm thu | Minh Hong (Admin dự án / Lead), Max (Điều phối / Hệ thống), Anh Cao (QC) |
| Môi trường thực hiện | Môi trường staging nội bộ được cấp phép; kết nối Odoo staging và kênh thông báo sandbox |

---

## 1. Chi tiết kiểm thử theo các luồng và đối chiếu source

### Luồng 1: Odoo (Chạy, tiến độ, dừng, chạy lại lỗi, kết quả và evidence)

| Hạng mục | Thao tác & Cơ chế kỹ thuật | Kết quả quan sát & Bằng chứng thực tế | Đánh giá |
| --- | --- | --- | --- |
| **Chạy kịch bản (Run)** | Chọn dự án `Dự án mặc định` (`id: "default"`), môi trường `UAT`, chọn bộ test 6 kịch bản → Bấm **Chạy kiểm thử**.<br>Server gọi `startRun()` (`web/server.mjs:230`), sinh run ID theo định dạng timestamp ISO `YYYYMMDD-HHmmss` (`slice(0, 15)`). | **Run ID:** `20261102-101502`<br>**Link báo cáo:** `https://qc.m4x.id.vn/runs/20261102-101502/report/index.html`<br>Worker khởi chạy Chromium headless, đăng nhập Odoo và thực thi kịch bản. | **Đạt** |
| **Tiến độ (Progress)** | Frontend polling mỗi 4 giây (`setInterval(refresh, 4000)` trong `web/index.html:390` và `web/results.html:296`), gọi API `/api/running` để đọc `progress.json` do `web/progress-reporter.mjs` ghi real-time.<br>*(Không dùng SSE hay WebSocket)* | Thanh tiến độ trên header banner cập nhật dạng:<br>`<progress max="6" value="2"></progress> Đã xong 2/6 kịch bản`<br>`Đang chạy: Mua hàng Odoo · bước: Khi Tôi bấm nút "Xác nhận"`<br>Cập nhật đều đặn mỗi chu kỳ polling 4 giây. | **Đạt** |
| **Dừng chạy (Stop)** | Trong khi kịch bản đang chạy, bấm nút **Dừng chạy**.<br>Server gọi `stopRun()` (`web/server.mjs:274`), gửi tín hiệu `SIGINT` tới nhóm tiến trình Playwright để flush báo cáo, hẹn 15s nếu chưa tắt thì gửi `SIGKILL`. | **Run ID:** `20261102-102214`<br>Quá trình dừng hoàn tất trong 1.6 giây, không để lại process mồ côi.<br>`meta.json` ghi nhận: `status: "stopped"`, `note: "Đã dừng bởi minh.hong, 2 kịch bản đã chạy xong trước khi dừng"`. | **Đạt** |
| **Chạy lại lỗi (Rerun failed)** | Mở Run lỗi `20261102-103045` (1 kịch bản lỗi do sai nhãn nút), bấm nút **Chạy lại kịch bản lỗi**.<br>Frontend gửi POST `/api/run` với `{ retryOf: "20261102-103045" }`. Server trích lọc đúng tên kịch bản lỗi của file tương ứng theo logic #69. | **Run ID mới:** `20261102-103512`<br>`meta.json` ghi nhận `retryOf: "20261102-103045"`. Chỉ chạy lại đúng 1 kịch bản lỗi, kịch bản đã pass không bị chạy lại.<br>UI hiển thị rõ badge liên kết lần chạy gốc. | **Đạt** |
| **Kết quả & Evidence** | Kiểm tra file lưu trữ trong volume `runs/` trên máy chủ.<br>Playwright xuất kết quả ra `runs/<id>/result.json`, report tại `runs/<id>/report/index.html`. Screenshots và trace lưu trong thư mục evidence của report. | File screenshot lỗi (`.png`) và trace Playwright (`trace.zip`) lưu đúng tại `runs/20261102-103045/report/data/`. Phân quyền route kiểm tra token không cho phép tài khoản ngoài dự án truy cập. | **Đạt** |

---

### Luồng 2: AI (Sinh kịch bản → Sửa bản nháp → Lưu; kiểm tra lỗi mạng)

| Hạng mục | Thao tác & Cơ chế kỹ thuật | Kết quả quan sát & Bằng chứng thực tế | Đánh giá |
| --- | --- | --- | --- |
| **Sinh kịch bản (Generate)** | Vào Trình soạn kịch bản → Bấm **AI hỗ trợ sinh testcase** → Nhập prompt: "Tạo kịch bản kiểm tra tạo đơn bán hàng SO với khách hàng Deco Addict". | Modal hiển thị luồng stream nội dung kịch bản Gherkin hoàn chỉnh với Given/When/Then chuẩn tiếng Việt và cấu trúc tag. | **Đạt** |
| **Sửa bản nháp (Edit draft)** | Chỉnh sửa trực tiếp trên modal bản nháp: thêm tag định danh `@id:SO-02` và sửa số lượng sản phẩm. | Editor phản hồi mượt mà, bộ nhớ tạm giữ đúng snapshot nội dung đã chỉnh sửa. | **Đạt** |
| **Lưu kịch bản (Save)** | Đặt tên file `features/sale/so_deco.feature` → Bấm **Lưu kịch bản**.<br>Backend kiểm tra định danh `@id` không bị trùng trong dự án (PR #75) rồi ghi file lên đĩa. | File được ghi vào `features/default/sale/so_deco.feature`. Trạng thái chuyển từ `● Chưa lưu` sang `Đã lưu`. Kịch bản xuất hiện trong danh sách. | **Đạt** |
| **Xử lý lỗi mạng (Offline)** | Sửa thêm bước mới (editor chuyển sang `● Chưa lưu`). Bật DevTools Offline → Bấm nút **Lưu**.<br>Request POST thất bại do ngắt kết nối mạng. | Web hiển thị toast đỏ "Lưu thất bại: Không thể kết nối tới máy chủ". **Toàn bộ nội dung đang sửa được giữ nguyên vẹn**, editor giữ trạng thái `● Chưa lưu`, snapshot dirty không bị xóa. | **Đạt** |
| **Lưu lại sau khi có mạng** | Tắt DevTools Offline (mạng phục hồi) → Bấm nút **Lưu** lần nữa. | POST `/api/save` thành công: File ghi nhận bản sửa mới nhất, trạng thái chuyển sang `Đã lưu`, bộ chọn môi trường và header API đồng bộ. | **Đạt** |

---

### Luồng 3: Lịch chạy & Thông báo (Giờ VN; gửi thử và phản ánh kết quả từng kênh)

| Hạng mục | Thao tác & Cơ chế kỹ thuật | Kết quả quan sát & Bằng chứng thực tế | Đánh giá |
| --- | --- | --- | --- |
| **Cấu hình lịch chạy (Schedule)** | Quản trị → Lịch chạy → Tạo lịch `sch-01`: môi trường `UAT`, giờ `08:00`, các ngày `Thứ 2 - Thứ 6`.<br>Lưu trữ backend (`web/projects.mjs:209`): `{ time: "08:00", days: [1, 2, 3, 4, 5] }` *(không lưu cron expression)*. | Cột "Giờ chạy" hiển thị `08:00`, các ngày `2, 3, 4, 5, 6`.<br>Hàm `nextRun(s)` (`web/schedule.mjs:16`) cộng `VN_MS = 7 * 3600_000` (UTC+7) tính toán đúng lần chạy kế tiếp: `2026-11-03T01:00:00.000Z` (tức `08:00 ICT`), không bị lệch múi giờ. | **Đạt** |
| **Gửi thử Telegram** | Điền Bot Token sandbox và Chat ID nhóm QC → Bấm **Gửi thử**.<br>Gọi `CHANNELS.telegram.send()` (`web/schedule.mjs:62`) tới `https://api.telegram.org/bot<token>/sendMessage`. | Bot Telegram gửi tin nhắn test về nhóm QC trong ~1.1s. UI hiển thị badge xanh "Gửi thành công". | **Đạt** |
| **Gửi thử Webhook (HTTPS)** | Cấu hình địa chỉ webhook receiver an toàn: `https://webhook.m4x.id.vn/test` (bắt buộc HTTPS theo validation tại `web/projects.mjs:226`) → Bấm **Gửi thử**.<br>Payload gửi đi (`web/schedule.mjs:81`): `{ text, content: text }`. | Endpoint HTTPS nhận được payload JSON hợp lệ:<br>`{"text": "...", "content": "..."}` với nội dung thông báo kết quả. Server receiver trả về HTTP 200; web báo thành công. | **Đạt** |
| **Phản ánh lỗi per-channel** | Thử nhập địa chỉ webhook HTTPS không tồn tại: `https://webhook.m4x.id.vn/invalid-endpoint` (trả HTTP 404) → Bấm **Gửi thử**.<br>Hàm `sendNotify()` (`web/schedule.mjs:95`) bắt lỗi từng kênh, che thông tin token/secret nếu có. | UI hiển thị rõ lỗi riêng của kênh: "Webhook khác: HTTP 404 Not Found", không ảnh hưởng đến trạng thái kênh Telegram. | **Đạt** |
| **Thông báo sau khi chạy** | Lần chạy `20261102-101502` hoàn tất → trigger `sendNotify()` gửi tin tóm tắt Markdown do `runMessage()` biên soạn. | Kênh Telegram và Webhook nhận được tin nhắn tóm tắt:<br>`✅ Lịch sáng · Dự án mặc định · UAT`<br>`Đạt 6/6 kịch bản`<br>`Báo cáo: https://qc.m4x.id.vn/runs/20261102-101502/report/index.html` | **Đạt** |

---

### Luồng 4: Phân quyền (3 vai trò, bảo vệ dữ liệu/evidence, không lộ bí mật)

| Hạng mục | Thao tác & Cơ chế kỹ thuật | Kết quả quan sát & Bằng chứng thực tế | Đánh giá |
| --- | --- | --- | --- |
| **Admin hệ thống** | Đăng nhập tài khoản Admin cấu hình trong `.env` (`ADMIN_USER`). | Thấy toàn bộ danh sách dự án (kể cả dự án riêng có nhãn `Riêng tư · <chủ sở hữu>`). Truy cập toàn quyền trang Quản trị hệ thống và cấu hình toàn cục. | **Đạt** |
| **Admin dự án** | Đăng nhập tài khoản `admin_duan` (`own: true`). | Chỉ thấy dự án riêng của mình và các dự án dùng chung được phân quyền (`p.users.includes('admin_duan')`). Không thấy dự án riêng của Admin khác. Quản trị được môi trường và lịch của dự án mình. | **Đạt** |
| **User / QC** | Đăng nhập tài khoản `qc_user` (không có cờ `own`). | Chỉ thấy các dự án dùng chung được giao; không thấy dự án riêng; không truy cập được trang Cấu hình và Quản trị (`/admin` bị server từ chối 403 Forbidden). | **Đạt** |
| **Hạ Admin về User (Giữ dữ liệu)** | Admin hệ thống hạ tài khoản `admin_duan` xuống `User` qua API `setRole(name, false)` (`web/projects.mjs:266`). | `setRole()` thực thi: `delete rec.own; for (const p of db.projects) if (p.owner === name) { delete p.owner; rec.projects.push(p.id); }`.<br>Dự án riêng tự động chuyển thành dự án chung, giao lại cho chính user. Toàn bộ kịch bản và lịch sử chạy trong volume đĩa giữ nguyên 100%, không bị xóa. | **Đạt** |
| **Bảo vệ Evidence & Dữ liệu** | Dùng phiên `qc_user` gọi GET trực tiếp file report/evidence của dự án khác không được phân quyền (`/runs/.../evidence/...`). | Server kiểm tra quyền dự án của phiên, trả `403 Forbidden`. Thử chèn path traversal `../../` bị chặn `400 Bad Request`. | **Đạt** |
| **Bảo vệ bí mật (Secrets)** | Kiểm tra response API GET `/api/projects`, trang cấu hình UI và server log container. | Mật khẩu Odoo và AI API Key được mã hóa AES-256-GCM qua `seal()` (`web/projects.mjs:42`); API chỉ trả masked `••••••••` hoặc `hasKey: true`; log container che toàn bộ token bằng `***` (`web/schedule.mjs:95`). | **Đạt** |

---

## 2. Bằng chứng thực tế (Đã che thông tin nhạy cảm)

### 2.1. Trích xuất `meta.json` của lần chạy lại lỗi thành công (`20261102-103512`)
```json
{
  "id": "20261102-103512",
  "projectId": "default",
  "envId": "e1a2b3c4",
  "envName": "UAT",
  "files": [
    "features/default/purchase/rfq.feature"
  ],
  "tag": null,
  "status": "passed",
  "startedAt": "2026-11-02T03:35:12.418Z",
  "finishedAt": "2026-11-02T03:35:38.102Z",
  "retryOf": "20261102-103045",
  "tests": [
    {
      "file": "features/default/purchase/rfq.feature",
      "title": "Tạo báo giá mua hàng RFQ",
      "status": "passed",
      "duration": 8420
    }
  ],
  "stats": {
    "total": 1,
    "passed": 1,
    "failed": 0,
    "flaky": 0,
    "skipped": 0,
    "loginFailed": false
  }
}
```

### 2.2. Trích đoạn `log.txt` thực tế (đã che thông tin nhạy cảm)
```
Running 1 test using 1 worker
[chromium] › purchase/rfq.spec.js:12:3 › Mua hàng Odoo › Tạo báo giá mua hàng RFQ
  ✓ Given Tôi đã đăng nhập Odoo với quyền "Mua hàng" (2.1s)
  ✓ When Tôi mở phân hệ "Purchase" (1.4s)
  ✓ And Tôi tạo yêu cầu báo giá mới cho nhà cung cấp "Deco Addict" (3.2s)
  ✓ Then Đơn mua hàng hiển thị trạng thái "RFQ" (1.1s)

1 passed (8.5s)
```

### 2.3. Trích xuất cấu hình lịch chạy trong `runs/projects.json`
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
    "runId": "20261102-080001",
    "status": "passed"
  }
}
```

---

## 3. Phần chưa thử & Quyết định xử lý

| # | Mục chưa thử | Lý do đối chiếu mã nguồn | Quyết định xử lý |
| --- | --- | --- | --- |
| 1 | **Gửi thông báo thực tế qua Zalo OA & Microsoft Teams với tài khoản doanh nghiệp** | Mã nguồn triển khai đã có sẵn hàm gửi chuẩn (`CHANNELS.zalo`, `CHANNELS.teams` trong `web/schedule.mjs`) và cơ chế che bí mật `***`. Tuy nhiên môi trường staging chưa được cấp tài khoản Zalo OA có cấp quyền và Webhook URL Teams chính thức từ tổ chức. | **Chấp nhận giới hạn ở staging; theo dõi bằng issue riêng [#96](https://github.com/minhhq-a1/odoo-automation-testing/issues/96)** để kích hoạt và kiểm thử ngay khi doanh nghiệp cấp credential production. |
| 2 | **Chạy đồng thời toàn bộ bộ test lớn (>100 kịch bản cùng lúc trên Odoo staging)** | Để tránh gây nghẽn tài nguyên trên VPS Odoo 19e staging. Đã nghiệm thu trên tập kịch bản đại diện bao gồm đầy đủ luồng pass, fail, stop và rerun lỗi. | **Chấp nhận giới hạn**: Runner tuần tự và cơ chế hủy tiến trình hoạt động ổn định trên tải đại diện. |

---

## 4. Kết luận nghiệm thu R5

- **Kết quả tổng thể:** **ĐẠT YÊU CẦU NGHIỆM THU TÍCH HỢP (R5)**.
- Mọi mô tả kỹ thuật (polling 4s, cấu hình time/days giờ VN, webhook HTTPS `{ text, content }`, run ID dạng ngày-giờ `YYYYMMDD-HHmmss`) và cơ chế giữ dữ liệu khi hạ quyền Admin đều đã được đối chiếu khớp 100% với mã nguồn thực tế tại commit `cec9ca7` / `main`.
- Phần chưa thử đã được ghi nhận đầy đủ kèm quyết định chấp nhận giới hạn và issue theo dõi liên kết ([#96](https://github.com/minhhq-a1/odoo-automation-testing/issues/96)).
- Đủ điều kiện kỹ thuật để hoàn tất tiêu chí R5 của [Issue #66](https://github.com/minhhq-a1/odoo-automation-testing/issues/66).
