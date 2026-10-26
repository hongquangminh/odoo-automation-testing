# Triển khai trang web chạy test cho QC

Trang web (thư mục `web/`) cho QC: tải file Excel mẫu, upload Excel/Gherkin, soạn Gherkin trên trình duyệt, bấm **Chạy**, xem lịch sử và báo cáo (ảnh, video, trace). Admin có thêm trang **Cấu hình** cho kết nối Odoo và AI kiểm tra kịch bản.

## Chọn chỗ chạy

Mỗi lần test chạy 1 trình duyệt Chromium thật trong vài phút, nên **không chạy được trên Vercel / Cloudflare Workers / serverless**. Cần một máy có Docker (RAM ≥ 2 GB):

- **Khuyến nghị:** chính VPS đang chạy Odoo, hoặc 1 VPS nhỏ bất kỳ.
- Mở ra ngoài bằng **Cloudflare Tunnel**: không mở port, có HTTPS sẵn. Muốn chặt hơn thì bật **Cloudflare Access** để QC đăng nhập bằng email công ty.

## 1. Chạy bằng Docker Compose

```bash
git clone https://github.com/minhhq-a1/odoo-automation-testing.git
cd odoo-automation-testing
cp .env.example .env     # điền WEB_PASSWORD, ADMIN_PASSWORD (+ ODOO_* làm mặc định nếu muốn)
docker compose up -d --build
```

Mở `http://<ip-máy-chủ>:8080`:

| Tài khoản | Lấy từ `.env` | Quyền |
|-----------|---------------|-------|
| QC | `WEB_USER` / `WEB_PASSWORD` | Soạn, upload, chạy, xem báo cáo |
| Admin | `ADMIN_USER` / `ADMIN_PASSWORD` | Như QC + trang **⚙ Cấu hình kết nối** |

Vào **Cấu hình kết nối** bằng tài khoản admin:
- **Odoo cần test**: địa chỉ, database, tài khoản test, mật khẩu → **Kiểm tra kết nối Odoo** → **Lưu**.
- **AI kiểm tra kịch bản** (không bắt buộc): chọn nhà cung cấp (Anthropic, OpenAI, Google Gemini, hoặc OpenAI-compatible như OpenRouter/Ollama/gateway nội bộ), nhập API key → **Kiểm tra kết nối AI và lấy danh sách model** → chọn model → **Lưu**. Để trống key thì nút AI tự ẩn.

Mật khẩu và API key lưu ở `runs/settings.json` trong volume `runs` của server, không bao giờ gửi về trình duyệt.

Dữ liệu nằm trong 3 volume Docker, giữ nguyên khi cập nhật: `testcases` (Excel), `features` (Gherkin), `runs` (lịch sử, báo cáo, cấu hình).

Cập nhật phiên bản mới: tự động mỗi khi merge vào `main` (xem [CI-CD.md](CI-CD.md)), hoặc thủ công `git pull && docker compose up -d --build`.

> Kịch bản mẫu trong repo chỉ được chép vào volume ở lần chạy đầu. Sau đó QC quản lý kịch bản trên web.

## 2. Mở ra ngoài bằng Cloudflare Tunnel

1. Cloudflare Dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel** (loại *Cloudflared*), đặt tên vd `qc-odoo`.
2. Chọn Docker, copy token, chạy trên máy chủ:
   ```bash
   docker run -d --name cloudflared --restart unless-stopped --network host \
     cloudflare/cloudflared:latest tunnel --no-autoupdate run --token <TOKEN>
   ```
3. Tab **Public Hostname**: hostname `qc.congty.vn`, service `http://localhost:8080`.
4. Thêm `QC_PORT=127.0.0.1:8080` vào `.env` rồi `docker compose up -d` để chỉ đi qua tunnel, không lộ port 8080 ra Internet.

### Bật Cloudflare Access (khuyến nghị)

**Zero Trust → Access → Applications → Add → Self-hosted**, domain `qc.congty.vn`, policy *Allow* với email `@congty.vn` (hoặc danh sách email QC). QC đăng nhập bằng mã gửi về email, sau đó mới tới trang đăng nhập của web. Đổi tài khoản (QC ↔ admin) bằng nút **Đăng xuất / đổi tài khoản** góc trên phải.

## Không có Docker?

Máy có Node.js 22:

```bash
npm ci && npx playwright install --with-deps chromium
cp .env.example .env   # điền như trên
node web/server.mjs     # PORT=8080 mặc định
```

## Phương án dự phòng: GitHub Actions

Nếu chưa có máy chủ: dùng nút **Run workflow** của GitHub Actions và đưa báo cáo lên GitHub Pages. Nhược điểm: QC cần tài khoản GitHub, phải commit file Excel vào repo, không có soạn thảo/AI kiểm tra. Chỉ nên dùng tạm.
