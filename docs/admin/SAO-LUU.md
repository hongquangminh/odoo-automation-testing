# Dữ liệu, sao lưu và khôi phục

Toàn bộ dữ liệu QC nằm trong **một thư mục `data/`** cạnh `docker-compose.yml` trên VPS (vd `~/qc-web/data/`):

| Thư mục | Chứa |
|---|---|
| `data/testcases/` | file Excel QC upload, theo dự án |
| `data/features/` | kịch bản Gherkin QC soạn trên web |
| `data/runs/` | lịch sử chạy, báo cáo, `projects.json` (dự án, môi trường, tài khoản), `settings.json`, `.secret-key` |

Cập nhật image (merge vào `main`) không đụng tới `data/`. File `.env` nằm ngoài `data/`, sao lưu riêng.

## Chuyển từ 3 volume Docker cũ sang `data/`

Tự động ở lần deploy đầu tiên sau khi bản này vào `main`: `deploy.yml` chép `migrate-data.sh` lên VPS và chạy trước `docker compose up`. Script:

1. đọc tên volume cũ từ container `qc-web` đang có (không đoán theo tên thư mục);
2. dừng `qc-web`, nén từng volume vào `backup-<giờ>/*.tgz`;
3. chép vào `data.tmp/`, so số file từng thư mục, khớp mới đổi tên thành `data/`; lệch thì dừng, deploy báo đỏ, volume cũ không bị đụng;
4. **không xoá volume cũ**. Sau khi dùng ổn vài ngày, xoá tay: `docker volume ls` rồi `docker volume rm <tên>`.

Chạy tay khi cập nhật bằng `git pull && docker compose up -d --build`: chạy `bash scripts/migrate-data.sh` trong thư mục có `docker-compose.yml` **trước** `docker compose up`. Chạy lại nhiều lần vẫn an toàn (có `data/` rồi thì bỏ qua).

Quay lại bản cũ nếu có sự cố: deploy lại commit trước (compose cũ gắn lại 3 volume còn nguyên). Chỉ dữ liệu QC ghi sau lúc chuyển mới nằm trong `data/`.

## Sao lưu

```bash
cd ~/qc-web
docker compose stop qc-web            # dừng ghi để file không bị cắt dở (vài giây)
tar czf ~/qc-backup-$(date +%F).tgz data .env
docker compose start qc-web
```

Chép file `.tgz` ra ngoài VPS (máy khác, Google Drive...). Nên làm trước mỗi lần đổi lớn và đặt lịch hằng tuần.

**Khoá mã hoá:** mật khẩu Odoo/API key trong `projects.json` mã hoá bằng `SECRET_KEY` (trong `.env`) hoặc, nếu không đặt, `runs/.secret-key`. Mất khoá thì phải nhập lại mật khẩu từng môi trường. Đặt `SECRET_KEY` trong `.env` và cất bản sao khoá ở nơi an toàn, tách khỏi file sao lưu dữ liệu.

## Khôi phục

```bash
cd ~/qc-web
docker compose stop qc-web
mv data data.hong 2>/dev/null
tar xzf ~/qc-backup-YYYY-MM-DD.tgz        # tạo lại data/ và .env
docker compose up -d
```
