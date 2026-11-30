# Triển khai trang web chạy test cho QC

Trang web (thư mục `web/`) cho QC: tải file Excel mẫu, upload Excel/Gherkin, soạn Gherkin trên trình duyệt, bấm **Chạy**, xem lịch sử và báo cáo (ảnh, video). Trace được tắt vì có thể chứa thông tin đăng nhập Odoo; admin cần xử lý trace trong báo cáo cũ trước khi chia sẻ (#122). Kịch bản, lịch sử chạy và AI được tổ chức theo **Dự án**; mỗi dự án có nhiều **Môi trường** (kết nối Odoo: Dev, UAT...). Admin có thêm trang **Cấu hình dự án**.

## Chọn chỗ chạy

Mỗi lần test chạy 1 trình duyệt Chromium thật trong vài phút, nên **không chạy được trên Vercel / Cloudflare Workers / serverless**. Cần một máy có Docker (RAM ≥ 2 GB):

- **Khuyến nghị:** chính VPS đang chạy Odoo, hoặc 1 VPS nhỏ bất kỳ.
- Mở ra ngoài bằng **Cloudflare Tunnel**: không mở port, có HTTPS sẵn. Muốn chặt hơn thì bật **Cloudflare Access** để QC đăng nhập bằng email công ty.

## 1. Chạy bằng Docker Compose

```bash
git clone https://github.com/hongquangminh/odoo-automation-testing.git
cd odoo-automation-testing
cp .env.example .env     # điền WEB_PASSWORD, ADMIN_PASSWORD (+ ODOO_* làm mặc định nếu muốn)
docker compose up -d --build
```

Mở `http://<ip-máy-chủ>:8080`:

| Tài khoản | Lấy từ `.env` | Quyền |
|-----------|---------------|-------|
| QC | `WEB_USER` / `WEB_PASSWORD` | Soạn, upload, chạy, xem báo cáo của các dự án được giao |
| Admin | `ADMIN_USER` / `ADMIN_PASSWORD` | Mọi dự án + trang **⚙ Cấu hình dự án** |

Admin tạo thêm tài khoản QC riêng (mỗi người một tên đăng nhập) ở trang cấu hình và giao từng dự án cho từng người; QC chỉ thấy dự án được giao.

Vào **Cấu hình dự án** bằng tài khoản admin (đang sửa dự án chọn ở thanh trên cùng, **+ Tạo dự án mới** để thêm khách hàng):
- **Môi trường Odoo**: tên (Dev, UAT...), địa chỉ, database, tài khoản test, mật khẩu → **Kiểm tra kết nối** → **Lưu môi trường**. QC chọn môi trường ở thanh trên cùng trước khi chạy; lịch sử ghi lại đã chạy trên môi trường nào.
- **AI kiểm tra kịch bản** (không bắt buộc, riêng từng dự án; để trống thì dùng `ANTHROPIC_API_KEY`/`AI_*` trong `.env`): chọn nhà cung cấp (Anthropic, OpenAI, Google Gemini, hoặc OpenAI-compatible như OpenRouter/Ollama/gateway nội bộ), nhập API key → **Kiểm tra kết nối AI và lấy danh sách model** → chọn model → **Lưu**. Để trống key thì nút AI tự ẩn.

- **Xoá dự án** (cuối trang): xoá vĩnh viễn kịch bản (`testcases/<mã>/`, `features/<mã>/`), mọi lần chạy và báo cáo của dự án, môi trường, và gỡ dự án khỏi quyền các tài khoản QC. Có hộp thoại xác nhận; không xoá được dự án cuối cùng và khi đang có lần chạy. Cần giữ dữ liệu thì tải kết quả ra Excel trước.

Admin dự án không được trỏ môi trường Odoo tới địa chỉ nội bộ (loopback, 10.x, 172.16–31.x, 192.168.x, link-local, cloud metadata...). Odoo test nằm trong mạng nội bộ thì thêm tên máy vào `QC_ALLOW_PRIVATE_HOSTS` trong `.env` (cách nhau dấu phẩy, vd `127.0.0.1,odoo-noi-bo.congty.vn`); admin hệ thống luôn được phép.

Cấu hình lưu ở `runs/projects.json` trong `data/runs` của server. Mật khẩu Odoo và API key được mã hoá AES-256-GCM, không bao giờ gửi về trình duyệt. Khoá mã hoá lấy từ `SECRET_KEY` trong `.env`; không đặt thì server tự sinh ở `runs/.secret-key` (nằm cùng `data/runs`, nên đặt `SECRET_KEY` nếu muốn khoá tách khỏi dữ liệu). Mất khoá thì phải nhập lại mật khẩu các môi trường.

Kịch bản của mỗi dự án nằm ở `testcases/<mã-dự-án>/` và `features/<mã-dự-án>/`; lần đầu chạy bản này server tự chuyển dữ liệu cũ vào dự án **Dự án mặc định** (kịch bản, lịch sử, cấu hình kết nối cũ thành môi trường *Môi trường chính*) rồi xoá mật khẩu/API key dạng chữ thường trong `runs/settings.json` cũ.

Dữ liệu nằm trong thư mục `data/` cạnh `docker-compose.yml` (`testcases` Excel, `features` Gherkin, `runs` lịch sử/báo cáo/dự án/môi trường/tài khoản), giữ nguyên khi cập nhật. Sao lưu, khôi phục và chuyển từ volume cũ: [SAO-LUU.md](SAO-LUU.md).

Cập nhật phiên bản mới: tự động mỗi khi merge vào `main` (xem [CI-CD.md](CI-CD.md)), hoặc thủ công `git pull && bash scripts/migrate-data.sh && docker compose up -d --build` (bước migrate chỉ làm việc ở lần đầu, xem SAO-LUU.md).

> Kịch bản mẫu trong repo chỉ được chép vào `data/` ở lần chạy đầu. Sau đó QC quản lý kịch bản trên web.

## 2. Mở ra ngoài bằng Cloudflare Tunnel

1. Cloudflare Dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel** (loại *Cloudflared*), đặt tên vd `qc-odoo`.
2. Chọn Docker, copy token, chạy trên máy chủ:
   ```bash
   docker run -d --name cloudflared --restart unless-stopped --network host \
     cloudflare/cloudflared:latest tunnel --no-autoupdate run --token <TOKEN>
   ```
3. Tab **Public Hostname**: hostname `qc.congty.vn`, service `http://localhost:8080`.
4. Thêm `QC_PORT=127.0.0.1:8080` vào `.env` rồi `docker compose up -d` để chỉ đi qua tunnel, không lộ port 8080 ra Internet.
5. Tuỳ chọn trong `.env` khi chạy sau HTTPS:
   - `COOKIE_SECURE=1`: luôn gắn cờ Secure cho cookie đăng nhập, kể cả khi proxy không gửi `x-forwarded-proto`.
   - `ALLOWED_ORIGINS=https://qc.example.com`: server từ chối thao tác ghi có header `Origin` khác tên miền của trang. Nếu proxy đổi tên miền (Host) nên QC bị báo "Yêu cầu đến từ trang khác" khi bấm Lưu, thêm đúng địa chỉ trang QC vào đây (nhiều địa chỉ cách nhau dấu phẩy).
   - Đăng nhập sai 10 lần (theo địa chỉ máy hoặc theo tên tài khoản) thì khoá 15 phút; đổi số lần bằng `LOGIN_MAX_FAILS`.

### Bật Cloudflare Access (khuyến nghị)

**Zero Trust → Access → Applications → Add → Self-hosted**, domain `qc.congty.vn`, policy *Allow* với email `@congty.vn` (hoặc danh sách email QC). QC đăng nhập bằng mã gửi về email, sau đó mới tới trang đăng nhập của web. Đổi tài khoản (QC ↔ admin) bằng nút **Đăng xuất / đổi tài khoản** góc trên phải.

## Chạy test theo lịch (mỗi đêm) và gửi kết quả

Admin vào **Cấu hình → tab Lịch chạy**: thêm lịch (môi trường, chạy tất cả hay chỉ một tag, giờ Việt Nam, các ngày trong tuần) và điền nơi nhận kết quả, bấm **Gửi thử**. Kênh hỗ trợ: Telegram, Zalo (Zalo Bot), Microsoft Teams (Workflows) và webhook chung (Slack, Discord...); dùng được nhiều kênh cùng lúc.

- Lịch chạy ngay trong container `qc-web`, không cần cron hay GitHub Actions; container phải đang chạy vào giờ hẹn.
- Dùng chung khoá chạy 1 lần một lúc: đến giờ mà đang có lần chạy khác thì đợi, quá 3 giờ so với giờ hẹn (hoặc server tắt đúng giờ đó) thì bỏ lần đó và báo qua kênh đã cấu hình.
- Lần chạy theo lịch hiện trong **Lịch sử** với nhãn ⏰ Lịch: tên lịch. Tin nhắn có số đạt/lỗi, danh sách kịch bản lỗi và link báo cáo (cần đăng nhập QC web để mở).
- Token và địa chỉ webhook được mã hoá như mật khẩu Odoo.
- Zalo viết theo tài liệu công khai nhưng chưa thử với tài khoản thật, hãy bấm Gửi thử sau khi cấu hình.

## Không có Docker?

Máy có Node.js 22:

```bash
npm ci && npx playwright install --with-deps chromium
cp .env.example .env   # điền như trên
node web/server.mjs     # PORT=8080 mặc định
```
