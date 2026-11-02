#!/usr/bin/env bash
# Chuyển dữ liệu từ 3 volume Docker cũ (testcases, features, runs) sang thư mục ./data cạnh docker-compose.yml.
# Chạy trong thư mục triển khai trên VPS (deploy.yml tự gọi trước `docker compose up`). Chạy lại nhiều lần vẫn an toàn.
# Luôn sao lưu ra backup-<giờ>/ trước, chỉ đổi tên data.tmp → data khi số file khớp, KHÔNG xoá volume cũ.
set -euo pipefail

DIRS="testcases features runs"
[ -d data ] && { echo "data/ đã có, bỏ qua migrate."; exit 0; }

# Tên volume thật lấy từ container cũ (không đoán theo tên thư mục).
cid=$(docker compose ps -aq qc-web 2>/dev/null | head -1 || true)
mounts=""
[ -n "$cid" ] && mounts=$(docker inspect "$cid" --format '{{range .Mounts}}{{.Destination}} {{.Name}}{{"\n"}}{{end}}')
# Container đã bị xoá (docker compose down) nhưng volume còn: tìm theo tên <project>_<thư mục>.
if [ -z "$mounts" ]; then
  proj=$(docker compose config 2>/dev/null | awk '/^name:/ { print $2; exit }')
  for d in $DIRS; do
    [ -n "$proj" ] && docker volume inspect "${proj}_$d" >/dev/null 2>&1 && mounts+="/app/$d ${proj}_$d"$'\n'
  done
fi
vol() { echo "$mounts" | awk -v d="/app/$1" '$1 == d && NF == 2 { print $2 }'; }

rm -rf data.tmp
for d in $DIRS; do mkdir -p "data.tmp/$d"; done

if [ -z "$(vol testcases)$(vol features)$(vol runs)" ]; then
  echo "Không có volume cũ (cài mới): tạo data/ rỗng."
  mv data.tmp data; exit 0
fi

IMG=$(docker compose config --images | head -1)
ts=$(date +%Y%m%d-%H%M%S)
mkdir -p "backup-$ts"
docker compose stop qc-web   # dừng ghi trước khi chép

# Chạy lệnh sh trong image qc-web với volume cũ gắn chỉ-đọc ở /from.
inbox() { docker run --rm --entrypoint sh -v "$1:/from:ro" "${@:2}"; }

for d in $DIRS; do
  v=$(vol "$d"); [ -n "$v" ] || continue
  echo "== $d (volume $v)"
  inbox "$v" -v "$PWD/backup-$ts:/bk" "$IMG" -c "tar czf /bk/$d.tgz -C /from ." </dev/null
  inbox "$v" -v "$PWD/data.tmp/$d:/to" "$IMG" -c 'cp -a /from/. /to/' </dev/null
  a=$(inbox "$v" "$IMG" -c 'find /from | wc -l' </dev/null)
  b=$(find "data.tmp/$d" | wc -l)
  # find /from có thêm 1 dòng cho chính /from, find data.tmp/$d cũng vậy → so sánh trực tiếp.
  [ "$a" = "$b" ] || { echo "LỖI: $d lệch số file ($a ≠ $b). Giữ nguyên volume cũ, bản sao lưu ở backup-$ts/."; rm -rf data.tmp; exit 1; }
done

mv data.tmp data
echo "Xong. Dữ liệu ở data/, bản sao lưu ở backup-$ts/. Volume cũ vẫn còn (xoá tay khi chắc chắn: docker volume ls)."
