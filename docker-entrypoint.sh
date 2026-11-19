#!/bin/sh
# Container khởi động bằng root chỉ để sửa quyền volume bind mount (dữ liệu do image cũ chạy root tạo) rồi hạ xuống pwuser.
# Không dùng USER trong Dockerfile: volume ./data/* cũ thuộc root sẽ không ghi được và VPS không được chown tay trước khi deploy.
set -eu

# Chạy tay ngoài container (vd docker run --entrypoint sh) thì không có quyền chown
[ "$(id -u)" = 0 ] || exec "$@"

# runs/testcases/features: volume gắn vào, chưa gắn thì tạo rỗng; các thư mục sau do bddgen/Playwright tạo lúc chạy
# Lỗi sửa quyền (file biến mất khi quét, volume lạ, chỉ đọc...) chỉ cảnh báo: thoát ở đây là container crash lặp sau deploy tự động.
fix_perms() {
  rc=0
  mkdir -p /app/runs /app/testcases /app/features /app/.auth /app/test-results /app/playwright-report /app/blob-report /app/.features-gen || rc=1
  chown pwuser:pwuser /app /app/.auth /app/test-results /app/playwright-report /app/blob-report /app/.features-gen || rc=1

  # Chỉ đổi file còn sai chủ, để lần khởi động sau không phải chown lại toàn bộ runs (có thể rất lớn).
  for d in runs testcases features; do
    find "/app/$d" ! -user pwuser -exec chown -h pwuser:pwuser {} + || rc=1
  done
  return "$rc"
}
fix_perms || echo "cảnh báo: chưa sửa được hết quyền thư mục dữ liệu, vẫn khởi động" >&2

# runuser tự đặt HOME=/home/pwuser và chuyển SIGTERM của docker stop xuống tiến trình con
exec runuser -u pwuser -- "$@"
