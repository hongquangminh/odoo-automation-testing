#!/usr/bin/env bash
# Chạy kịch bản smoke trên nhiều bản Odoo (Docker): bash scripts/odoo-matrix.sh [17 18 19 20]
# Mỗi bản: dựng Odoo + Postgres (Community, không demo), tạo 1 khách + 1 sản phẩm, chạy "tạo báo giá → xác nhận" và test code tests/sales.
# TEMPLATES=1: cài thêm CRM, Purchase, Inventory, Accounting (Invoicing), POS, Manufacturing, nạp dữ liệu mẫu (scripts/matrix/seed.mjs) và chạy luôn cả bộ templates/ (47 kịch bản, ~5-10 phút mỗi bản).
# Bản được chỉ định mà không dựng được thì script thoát lỗi; chỉ bản nằm trong MATRIX_OPTIONAL (vd MATRIX_OPTIONAL="20" cho bản chưa có image) mới được bỏ qua. Không chạy được bản nào cũng là lỗi.
# Dùng để kiểm tra trước khi nâng cấp Odoo hoặc sửa engine. Cần Docker, `npm ci` và Chromium của Playwright.
set -uo pipefail
cd "$(dirname "$0")/.."
VERSIONS=("$@"); [ ${#VERSIONS[@]} -eq 0 ] && VERSIONS=(17 18 19)
IMG=${ODOO_IMAGE_PREFIX:-mirror.gcr.io/library}
# Chạy được trên máy có sẵn dịch vụ khác (máy dev, runner tự host): mọi container/mạng đều tên ci-*, cổng chỉ mở ở 127.0.0.1 và do Docker chọn, không đụng container khác.
# Mặc định mỗi lần chạy dựng mới (kéo image mới nhất) và dọn sạch khi xong. MATRIX_KEEP=1: giữ container giữa các lần chạy cho nhanh (máy dev).
KEEP=${MATRIX_KEEP:-}
cleanup() { rm -f "${JAR:-}"; [ -n "$KEEP" ] && return 0; docker rm -f ci-pg "${VERSIONS[@]/#/ci-o}" >/dev/null 2>&1; docker network rm ci-qn >/dev/null 2>&1; return 0; }
cleanup; trap cleanup EXIT # cleanup đầu: dọn phần sót của lần chạy trước bị ngắt giữa chừng
docker network create ci-qn >/dev/null 2>&1 || true
# mật khẩu Postgres ngẫu nhiên cho mỗi lần dựng; MATRIX_KEEP chạy lại thì đọc từ container pg đang có
DBU=odoo
if docker inspect ci-pg >/dev/null 2>&1; then DBP=$(docker inspect ci-pg -f '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^POSTGRES_PASSWORD=//p')
else DBP=$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n'); docker run -d --name ci-pg --network ci-qn -e POSTGRES_USER=$DBU -e POSTGRES_PASSWORD=$DBP -e POSTGRES_DB=postgres "$IMG/postgres:16" >/dev/null; fi
# Odoo tạo sẵn tài khoản quản trị có tên đăng nhập trùng mật khẩu (giá trị mặc định của Odoo, DB tạm thời trên máy chạy test)
ADM=admin
MODS=sale_management; [ -n "${TEMPLATES:-}" ] && MODS=sale_management,crm,purchase,stock,account,point_of_sale,mrp
rc=0; ran=0
call() {
  local resp
  resp=$(curl -s -b "$JAR" -X POST "$URL/web/dataset/call_kw" -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"method\":\"call\",\"params\":{\"model\":\"$1\",\"method\":\"create\",\"args\":[$2],\"kwargs\":{}}}") || return 1
  case "$resp" in *'"error"'*) return 1 ;; esac
}
for v in "${VERSIONS[@]}"; do
  JAR=$(mktemp)
  if ! docker inspect "ci-o$v" >/dev/null 2>&1; then
    [ -n "$KEEP" ] || docker pull -q "$IMG/odoo:$v.0" >/dev/null 2>&1 || true # Odoo cập nhật image mỗi đêm; máy chạy lâu không dùng bản cũ
    docker run -d --name "ci-o$v" --network ci-qn -p 127.0.0.1::8069 -e HOST=ci-pg -e USER=$DBU -e PASSWORD=$DBP "$IMG/odoo:$v.0" \
      odoo -d "q$v" -i $MODS --without-demo=all --db_host=ci-pg --db_user=$DBU --db_password=$DBP >/dev/null 2>&1 || {
        case " ${MATRIX_OPTIONAL:-} " in
          *" $v "*) echo "== Odoo $v: không dựng được $IMG/odoo:$v.0, bỏ qua (bản thử nghiệm trong MATRIX_OPTIONAL)" ;;
          *) echo "== Odoo $v: KHÔNG dựng được $IMG/odoo:$v.0 (thiếu image, lỗi tải, ...)"; rc=1 ;;
        esac
        continue
      }
  fi
  URL=http://127.0.0.1:$(docker port "ci-o$v" 8069/tcp | head -1 | sed 's/.*://')
  echo "== Odoo $v ($URL)"
  ready=0
  for _ in $(seq 120); do curl -sf -o /dev/null -X POST "$URL/web/webclient/version_info" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","method":"call","params":{}}' && { ready=1; break; }; sleep 5; done
  if [ "$ready" -ne 1 ]; then
    echo "== Odoo $v: không lên sau 10 phút"; rc=1
    rm -f "$JAR"; [ -n "$KEEP" ] || docker rm -f "ci-o$v" >/dev/null 2>&1
    continue
  fi
  AUTH=$(curl -s -c "$JAR" -X POST "$URL/web/session/authenticate" -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"method\":\"call\",\"params\":{\"db\":\"q$v\",\"login\":\"$ADM\",\"password\":\"$ADM\"}}")
  case "$AUTH" in
    *'"uid":'[0-9]*|*'"uid": '[0-9]*) ;;
    *) echo "== Odoo $v: đăng nhập thất bại (không có uid)"; rc=1; rm -f "$JAR"; continue ;;
  esac
  # fixture src/bdd/steps.ts dùng route này để biết phiên còn sống; route đổi tên thì bản Odoo đó phải đỏ ở đây
  curl -s -b "$JAR" -X POST "$URL/web/session/get_session_info" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","method":"call","params":{}}' | grep -Eq '"uid": ?[0-9]+' || { echo "== Odoo $v: get_session_info không trả uid"; rc=1; rm -f "$JAR"; continue; }
  U=$(date +%s) CUST="Smoke Customer $v-$U" PROD="Smoke Product $v-$U"  # hậu tố giờ: chạy lại trên container cũ không tạo tên trùng
  call res.partner "{\"name\":\"$CUST\",\"is_company\":true}" || { echo "== Odoo $v: tạo khách thất bại"; rc=1; rm -f "$JAR"; continue; }
  call product.template "{\"name\":\"$PROD\",\"list_price\":10,\"type\":\"consu\",\"sale_ok\":true}" || { echo "== Odoo $v: tạo sản phẩm thất bại"; rc=1; rm -f "$JAR"; continue; }
  mkdir -p features/_matrix
  sed "s/Smoke Customer/$CUST/; s/Smoke Product/$PROD/" scripts/matrix/smoke.feature.tpl > features/_matrix/smoke.feature
  if [ -n "${TEMPLATES:-}" ]; then
    node scripts/matrix/seed.mjs "$URL" "q$v" "$ADM" "$ADM" || rc=1
    rm -rf features/_tpl; mkdir -p features/_tpl
    for f in templates/*/*.feature; do cp "$f" "features/_tpl/$(basename "$(dirname "$f")")-$(basename "$f")"; done
  fi
  export ODOO_URL=$URL ODOO_DB="q$v" ODOO_USER=$ADM ODOO_PASSWORD=$ADM CI=1
  # lỗi sinh test phải hiện ra và tính là lỗi, không chạy tiếp với .features-gen cũ của bản trước
  npx bddgen >/dev/null || { rc=1; rm -f "$JAR"; rm -rf features/_matrix features/_tpl; continue; }
  ran=$((ran + 1)) # chỉ tính bản đã thực sự chạy bộ test
  npx playwright test --project=qc --project=chromium _matrix tests/sales ${TEMPLATES:+_tpl} --reporter=line --retries=0 || rc=1
  rm -rf features/_matrix features/_tpl
  rm -f "$JAR"
  [ -n "$KEEP" ] || docker rm -f "ci-o$v" >/dev/null 2>&1 # giải phóng RAM trước bản kế tiếp
done
SUMMARY="== Ma trận Odoo: yêu cầu ${#VERSIONS[@]} bản, đã chạy $ran"
echo "$SUMMARY"
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "$SUMMARY (${VERSIONS[*]})" >> "$GITHUB_STEP_SUMMARY" # coverage hiện ngay trên trang chạy của GitHub
[ "$ran" -gt 0 ] || rc=1
exit $rc
