// Lịch chạy test tự động: tính lúc nào đến hạn và soạn/gửi tin kết quả (Telegram, webhook). Không đụng tới server nên test được riêng.
const VN_MS = 7 * 3600_000; // shortcut: giờ Việt Nam cố định UTC+7 (không có giờ mùa hè); đổi múi giờ thì dùng Intl
export const GRACE_MIN = 180; // quá giờ hẹn bao lâu (server tắt, đang bận chạy lần khác) thì bỏ lần chạy hôm đó

/** Lịch `s` đến hạn lúc `now` (ms) chưa? Trả { key: ngày VN, expired } hoặc null. Mỗi ngày chỉ đến hạn 1 lần (theo s.lastKey) */
export function dueSlot(s, now = Date.now()) {
  const t = new Date(now + VN_MS); // đọc bằng getUTC*() = giờ VN
  const key = t.toISOString().slice(0, 10);
  if (!s.enabled || s.lastKey === key || !s.days.includes(t.getUTCDay())) return null;
  const [h, m] = s.time.split(':').map(Number);
  const late = t.getUTCHours() * 60 + t.getUTCMinutes() - (h * 60 + m);
  return late < 0 ? null : { key, expired: late > GRACE_MIN };
}

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Tin kết quả cho 1 lần chạy; m.tests trống = không chạy được, lý do ở m.note. Giữ dưới 2000 ký tự để Discord nhận được */
export function runMessage(m, { project, schedule, baseUrl }) {
  const ok = m.status === 'passed';
  const head = `${ok ? '✅' : '❌'} ${schedule.name} · ${project.name} · ${m.envName}`;
  const body = [];
  if (m.tests) {
    const { passed, failed, flaky, skipped, loginFailed } = m.stats;
    body.push(loginFailed ? `Không đăng nhập được Odoo (kiểm tra tài khoản/mật khẩu của môi trường), ${m.tests.length} kịch bản không chạy`
      : `Đạt ${passed}/${m.tests.length}, lỗi ${failed}${flaky ? `, chập chờn ${flaky}` : ''}${skipped ? `, bỏ qua ${skipped}` : ''}`);
    const bad = m.tests.filter((t) => t.status === 'failed');
    body.push(...bad.slice(0, 8).map((t) => `• ${cut(t.title, 70)}: ${cut(t.error, 120)}`));
    if (bad.length > 8) body.push(`… và ${bad.length - 8} kịch bản lỗi khác`);
  } else body.push(m.note || 'Không chạy được');
  if (baseUrl && m.id) body.push(`Báo cáo: ${baseUrl}/runs/${m.id}/report/index.html`);
  return cut([head, ...body].join('\n'), 1900);
}

async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 120)}`.trim());
}

/** Gửi `text` tới mọi nơi đã cấu hình (cfg từ store.notifyConf); trả [{ channel, ok, message }], không bao giờ ném lỗi */
export async function sendNotify(cfg, text) {
  const jobs = [];
  if (cfg.telegramToken && cfg.telegramChat) jobs.push(['Telegram', () => post(`https://api.telegram.org/bot${cfg.telegramToken}/sendMessage`, { chat_id: cfg.telegramChat, text })]);
  // Slack đọc "text", Discord đọc "content"; Teams workflow nhận cả hai tuỳ mẫu
  if (cfg.webhookUrl) jobs.push(['Webhook', () => post(cfg.webhookUrl, { text, content: text })]);
  return Promise.all(jobs.map(async ([channel, f]) => f().then(() => ({ channel, ok: true }), (e) => ({ channel, ok: false, message: e.cause?.code || e.message.replaceAll(cfg.telegramToken || '\0', '***') }))));
}
