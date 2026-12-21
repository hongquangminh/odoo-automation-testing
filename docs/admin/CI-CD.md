# CI/CD: merge vào `main` là test, build rồi deploy (sau khi duyệt)

Workflow `.github/workflows/deploy.yml`:

| Khi nào | Làm gì |
|---------|--------|
| Mở / cập nhật PR | `typecheck` + sinh kịch bản (`excel-to-feature` + `bddgen`, bắt feature/step lệch nhau) + `test:web` + regression DOM Playwright (`tests/form-view`, `bdd-assertions`, `odoo-selection`, không cần Odoo thật, chạy 4 worker song song). Job test chạy trong image `mcr.microsoft.com/playwright` cùng bản với `Dockerfile` (Node, Chromium giống production, không cài trình duyệt mỗi lần). Đỏ thì tải `playwright-report/` và `test-results/` ở mục Artifacts của lần chạy. Không deploy. |
| Merge vào `main` (hoặc bấm **Run workflow** trên `main`) | Test → build Docker image, đẩy lên `ghcr.io/hongquangminh/odoo-automation-testing` (tag `latest` và mã commit) → SSH vào VPS, chép `docker-compose.yml` (dòng `image:` ghim theo mã commit thay cho `latest`), `docker compose pull` + `up -d` → đợi trang web trả lời trong 60 giây. Đỏ: in log rồi **quay về bản trước** (chỉ đổi lại image và `docker-compose.yml`, giữ trong `docker-compose.prev.yml` trên VPS; không đụng dữ liệu `data/` hay migration), job vẫn báo đỏ. Xanh: xoá image qc-web cũ. |

VPS **không build**, chỉ kéo image. File `.env` và thư mục dữ liệu `data/` (gồm `projects.json`) trên VPS **không bị đụng tới**. Lần deploy đầu sau khi chuyển sang `data/`, script `migrate-data.sh` sao lưu rồi chép 3 volume cũ vào đó ([SAO-LUU.md](SAO-LUU.md)).

Container chạy server và test bằng user `pwuser` (uid 1001), không phải root. Entrypoint `/app/docker-entrypoint.sh` khởi động bằng root, tự `chown` `data/{testcases,features,runs}` cùng các thư mục ghi lúc chạy trong `/app` về `pwuser` (chỉ file còn sai chủ, nên lần sau không quét lại) rồi hạ quyền. Vì vậy deploy và **rollback đều không cần chown tay trên VPS**: dữ liệu do image cũ (chạy root) tạo được sửa quyền ngay lần khởi động đầu, còn image cũ chạy root vẫn đọc/ghi được dữ liệu do `pwuser` tạo.

`scripts/odoo-matrix.sh` xác minh Odoo 17/18/19; bản 20 vẫn là thử nghiệm, chỉ chạy khi thêm vào `MATRIX_OPTIONAL`. Workflow **Odoo matrix** trên PR sửa engine/templates chỉ chạy Odoo 19 và chỉ smoke (nhanh); đủ 17/18/19 cùng bộ `templates/` chạy mỗi đêm 01:00 giờ Việt Nam và khi chạy tay.

## Anh cần làm 1 lần

### 1. Trên VPS

```bash
# Docker đã có sẵn (đang chạy Odoo). Tạo user riêng cho deploy:
sudo adduser --disabled-password --gecos "" deploy
sudo usermod -aG docker deploy

# Tạo SSH key chỉ dùng cho GitHub Actions
sudo -u deploy bash -c 'mkdir -p ~/.ssh && ssh-keygen -t ed25519 -N "" -f ~/.ssh/gh_deploy -C github-actions \
  && cat ~/.ssh/gh_deploy.pub >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys'
sudo cat /home/deploy/.ssh/gh_deploy   # copy toàn bộ nội dung (private key) cho bước 2, rồi xoá file này

# Host key của VPS, để GitHub Actions chỉ SSH vào đúng máy này (chạy ngay trên VPS cho chắc chắn đúng máy)
ssh-keyscan -p 22 localhost 2>/dev/null | sed "s/^localhost/<VPS_HOST>/; s/^\[localhost\]/[<VPS_HOST>]/"
# Thay <VPS_HOST> đúng như giá trị secret VPS_HOST (và -p nếu port SSH khác 22). Copy toàn bộ output cho bước 2.

# Thư mục chạy app + file .env (xem .env.example)
sudo -u deploy mkdir -p /home/deploy/qc-web
sudo -u deploy nano /home/deploy/qc-web/.env
```

Trong `.env` tối thiểu có `WEB_PASSWORD`, `ADMIN_PASSWORD`. Nếu mở ra ngoài bằng Cloudflare Tunnel (xem [TRIEN-KHAI-WEB.md](TRIEN-KHAI-WEB.md)), thêm `QC_PORT=127.0.0.1:8080`.

### 2. Trên GitHub

Repo → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Giá trị |
|--------|---------|
| `VPS_HOST` | IP hoặc tên miền SSH của VPS |
| `VPS_USER` | `deploy` |
| `VPS_SSH_KEY` | Private key copy ở bước 1 (cả dòng `-----BEGIN…` và `-----END…`) |
| `VPS_KNOWN_HOSTS` | **Bắt buộc.** Output `ssh-keyscan` ở bước 1. Thiếu secret này thì job deploy dừng ngay, không SSH vào VPS. Host key đổi (cài lại VPS) thì cập nhật lại secret này |
| `VPS_PORT` | *(không bắt buộc)* port SSH nếu không phải 22 |
| `DEPLOY_PATH` | *(không bắt buộc)* mặc định `qc-web` = `/home/deploy/qc-web` |
| `SMOKE_USER`, `SMOKE_PASSWORD` | *(không bắt buộc, cần đủ cả hai)* tài khoản QC **quyền thấp** (không dùng admin) trên web QC. Có thì sau deploy workflow còn đăng nhập thử và gọi `/api/state` trên VPS (mật khẩu đi qua stdin, không nằm trên dòng lệnh), bắt lỗi xác thực/đọc dữ liệu mà trang `/login` không thấy; lỗi thì thử lại tới hết 60 giây rồi báo đỏ và quay về bản trước. Không đặt thì chỉ kiểm `/login` như cũ |

Không cần token GHCR: workflow dùng `GITHUB_TOKEN` tự cấp cho mỗi lần chạy để VPS kéo image, hết hạn ngay sau đó.

### 3. Chạy thử

**Actions → CI/CD → Run workflow** trên `main`. Chạy tay ở nhánh khác chỉ chạy kiểm tra, không build và không đổi production (workflow bỏ qua bước build/deploy khi nhánh không phải `main`). Xanh hết là trang web đã chạy trên VPS.

## Bảo vệ production

- Chỉ nhánh `main` build image và deploy. Bấm **Run workflow** ở nhánh khác chỉ chạy test, không đổi production.
- Environment `production` chỉ cho nhánh `main` deploy (**Deployment branches**) và **cần duyệt tay** (**Required reviewers**). Gói Free chỉ áp quy tắc này cho repo public; từ khi repo chuyển sang public (12/2026) nó có hiệu lực, trước đó repo private nên merge là tự deploy. Merge vào `main` thì test và build chạy ngay, job `deploy` dừng ở trạng thái *Waiting*: vào Actions → lần chạy đó → **Review deployments** → chọn `production` → **Approve and deploy**. Muốn deploy tự động như trước thì bỏ Required reviewers ở Settings → Environments → production. Nếu chỉ có một người duyệt, bỏ tick *Prevent self-review*.
- Mỗi lúc chỉ một deploy vào VPS (`concurrency: deploy-production`, không huỷ lần đang chạy); lần sau xếp hàng.
- Mỗi lần merge chạy test và build ngay, không chờ lần deploy trước xong. Sau khi build, job `fresh` kiểm tra: nếu `main` đã có commit mới hơn thì job deploy của lần chạy này **bị bỏ qua** ngay, không vào hàng chờ, để không chiếm chỗ deploy của commit mới (GitHub chỉ giữ một job chờ trong hàng). Khi job deploy bắt đầu chạy, nó kiểm lại một lần nữa (có thể đã có merge mới lúc chờ trong hàng, hoặc lúc chờ người duyệt). Bản cũ không bao giờ ghi đè bản mới; lần chạy của commit mới sẽ deploy. Vì vậy khi nhiều PR merge sát nhau, chỉ lần deploy của commit mới nhất chạy. Re-run job deploy (quay về bản cũ) không bị kiểm tra này chặn.
- Chỉ SSH vào đúng VPS có host key trong `VPS_KNOWN_HOSTS`; thiếu secret này job deploy dừng ngay.

## Bảo vệ nhánh `main` và bảo mật repo

Repo public nên các mục dưới đây dùng miễn phí. Cài một lần, ở Settings của repo.

**Ruleset cho `main`** (Settings → Rules → Rulesets → New ruleset → New branch ruleset):
- Tên: `Bảo vệ main: PR và CI xanh`. Enforcement: **Active**. Target branches: **Include default branch**.
- Bật **Require a pull request before merging**, *Required approvals* = 0 (một người tự merge được).
- Bật **Require status checks to pass**, thêm 3 check của GitHub Actions: `changes`, `test`, `build-pr`.
  - Không thêm `smoke (19)` (Odoo matrix): workflow đó chỉ chạy khi PR sửa engine/templates, PR khác sẽ kẹt chờ check không bao giờ có.
  - PR chỉ sửa `.md` bỏ qua `test`/`build-pr`; GitHub tính job bị bỏ qua là đạt nên vẫn merge được.
- Để trống *Bypass list*: kể cả admin cũng phải qua PR, không push thẳng lên `main`.
- Ruleset `Copilot review for default branch` đang có giữ nguyên (chặn xoá nhánh, force-push).

PR từ fork cũng chạy `test` và `build-pr` (không thì check bắt buộc đạt nhờ bị bỏ qua). An toàn vì sự kiện là `pull_request`: token chỉ đọc, không có secrets, chạy trên runner của GitHub. Lần đầu một người lạ mở PR, GitHub chờ anh bấm **Approve and run** mới chạy workflow. Không đổi sang `pull_request_target` (lộ secrets cho code fork); `web/test/workflows-ci-speed.test.mjs` chặn việc này.

**Quét bảo mật** (Settings → Advanced Security):
- **Dependabot alerts**: bật. Cảnh báo không áp dụng thì *Dismiss* kèm lý do, không tắt cả mục.
- **Secret scanning** và **Push protection**: bật. Push chứa key/mật khẩu bị chặn ngay lúc push.
- **Code scanning → CodeQL analysis → Set up → Default**: quét JavaScript/TypeScript và workflow Actions mỗi lần push/PR vào `main` và hằng tuần. Kết quả ở tab *Security → Code scanning*.

## Nâng phiên bản Playwright

Dependabot (`.github/dependabot.yml`) mở PR hằng tuần cho GitHub Actions và gói npm, nhưng **không** tự nâng Playwright. Khi nâng, đổi cùng lúc 3 chỗ cho cùng một phiên bản: `@playwright/test` trong `package.json`/`package-lock.json`, dòng `FROM` của `Dockerfile`, và `container.image` của job `test` trong `deploy.yml`. Lệch nhau thì `npm run test:web` đỏ (`web/test/workflows-ci-speed.test.mjs`).

## Khi có sự cố

- **Job deploy đỏ ở bước "Kiểm tra trang web"**: log container in ngay trong job. Sửa rồi merge tiếp, hoặc quay về bản cũ (bên dưới).
- **Quay về bản cũ**: vào **Actions → CI/CD**, mở lần chạy của commit muốn quay về, bấm **Re-run jobs → deploy** (chỉ chạy lại job deploy, không build lại). VPS kéo đúng image của commit đó từ GHCR. GitHub chỉ cho re-run trong 30 ngày, và chỉ các lần chạy từ khi deploy ghim theo mã commit; bản cũ hơn thì revert commit trên GitHub là tự deploy lại bản trước.
- **Đang chạy bản nào trên VPS**: `grep image: ~/qc-web/docker-compose.yml` cho ra mã commit. Chạy tay `docker compose up -d` trên VPS vẫn giữ đúng bản đó.
- **Lỗi `Host key verification failed`**: VPS đổi host key (cài lại OS, đổi máy) hoặc `VPS_KNOWN_HOSTS` sai tên host/port. Lấy lại bằng `ssh-keyscan` ở bước 1. Nếu không tự đổi gì trên VPS thì **đừng cập nhật vội**: có thể có máy khác đang mạo danh.
- **Không SSH được từ GitHub** (port 22 bị firewall chặn): mở port SSH cho Internet và chỉ cho đăng nhập bằng key, hoặc báo em chuyển sang SSH qua Cloudflare Tunnel (cần thêm Service Token của Cloudflare Access).
