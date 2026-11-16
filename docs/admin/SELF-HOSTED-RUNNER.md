# Runner tự host trên VPS (thay Actions của GitHub)

Tài khoản GitHub Free hết hạn mức Actions (2.000 phút/tháng, tính chung mọi repo) và ngân sách Actions là $0 nên mọi job bị chặn sau 1-3 giây ("The job was not started because recent account payments have failed or your spending limit needs to be increased"). Các workflow nay chạy trên một runner đặt ở VPS: `runs-on: [self-hosted, qc-ci]`. Kiểm tra, build, deploy và ma trận Odoo giữ nguyên, chỉ đổi chỗ chạy.

## Dựng runner (1 lần, ~5 phút)

1. GitHub → repo → **Settings → Actions → Runners → New runner → New self-hosted runner**. Chọn Linux, copy chuỗi sau `--token` (hết hạn sau 1 giờ).
2. SSH vào VPS bằng user có sudo, chạy:
   ```bash
   sudo REPO=hongquangminh/odoo-automation-testing TOKEN=<token> bash scripts/setup-self-hosted-runner.sh
   ```
   (chưa có file trên VPS thì dán nội dung script vào `setup-self-hosted-runner.sh` rồi chạy như trên.)
3. Repo → Settings → Actions → Runners phải thấy `qc-vps` trạng thái **Idle**. Mở PR bất kỳ: job `test` chạy xong là xong.

Script: cài thư viện cho Chromium, tạo user `gha-runner` (không sudo, có quyền Docker), tải runner, đăng ký nhãn `qc-ci`, cài service systemd với `Nice=10`, `CPUWeight=50`. Chạy lại script là cấu hình lại, không tạo thêm runner.

## Bảo mật

- Repo **private**. Runner chạy code của nhánh nên **không bật PR từ fork** (Settings → Actions → General → Fork pull request workflows: giữ mặc định/yêu cầu duyệt). Job `test` và `smoke` còn có điều kiện từ chối PR có head ở repo khác.
- Chỉ dùng cho repo này. Đừng đăng ký cùng runner cho repo khác hay công khai repo khi runner còn chạy.
- `gha-runner` không có sudo nhưng nằm trong nhóm `docker`: Docker trên VPS tương đương quyền root với người đẩy được code lên repo này. Vì vậy chỉ người tin cậy có quyền ghi vào repo. Cứng hơn nữa: Docker rootless cho riêng `gha-runner` (chưa làm).
- Secret deploy (`VPS_SSH_KEY`...) vẫn nằm ở GitHub Secrets, chỉ job `deploy` trên `main` dùng, như trước.

## Tài nguyên VPS

- Một runner = một job tại một thời điểm; job khác xếp hàng. Ma trận Odoo 17/18/19 chỉ chạy đủ 3 bản vào 01:00 giờ Việt Nam (`max-parallel: 1`); PR chỉ chạy Odoo 19.
- `scripts/odoo-matrix.sh` đặt tên mọi container và mạng là `ci-*`, chỉ mở cổng ở `127.0.0.1` (Docker tự chọn), dọn sạch sau mỗi bản và khi bị ngắt. Không đụng `qc-web` hay Odoo đang chạy. Chạy ở máy dev muốn giữ container cho nhanh: `MATRIX_KEEP=1`.
- Mỗi bản Odoo + Postgres cần ~1-2GB RAM và vài GB đĩa (image). Dọn image cũ nếu đĩa đầy: `sudo -u gha-runner docker image prune -f`.

## Quay về runner của GitHub

Khi có thêm quota/ngân sách: đổi `runs-on: [self-hosted, qc-ci]` thành `ubuntu-latest` ở 4 workflow, và đổi lại `npx playwright install chromium` thành `npx playwright install --with-deps chromium`. Gỡ runner: Settings → Actions → Runners → `qc-vps` → Remove, rồi trên VPS `cd ~gha-runner/actions-runner && sudo ./svc.sh stop && sudo ./svc.sh uninstall`.

## Sự cố thường gặp

- **Job treo "Waiting for a runner"**: runner Offline. Trên VPS: `cd ~gha-runner/actions-runner && sudo ./svc.sh status`, `sudo ./svc.sh start`.
- **`permission denied ... docker.sock`**: dịch vụ chạy trước khi `gha-runner` vào nhóm docker. `sudo ./svc.sh stop && sudo ./svc.sh start`.
- **Deploy lỗi SSH tới chính VPS**: `VPS_HOST` phải truy cập được từ chính máy này (một số nhà cung cấp chặn vòng lại IP công khai); dùng tên miền/IP mà máy này vào được.
