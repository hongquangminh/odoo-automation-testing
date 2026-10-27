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

/** POST JSON; lỗi HTTP ném Error kèm đoạn đầu phản hồi. Trả JSON phản hồi (null nếu không phải JSON) để kênh tự kiểm tra tiếp */
async function post(url, body, headers = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  const text = await r.text().catch(() => '');
  if (!r.ok) throw new Error(`HTTP ${r.status} ${text.slice(0, 120)}`.trim());
  try { return JSON.parse(text); } catch { return null; }
}

// Mỗi kênh: các ô cấu hình (key lưu trong p.notify; secret = mã hoá, không gửi về trình duyệt) và hàm gửi.
// Payload theo tài liệu công khai của từng nền tảng; chưa thử với tài khoản thật, nên luôn có nút "Gửi thử" trên trang Cấu hình.
export const CHANNELS = {
  telegram: {
    name: 'Telegram', help: 'Tạo bot với @BotFather để lấy token, thêm bot vào nhóm QC, lấy Chat ID của nhóm (số, nhóm thường bắt đầu bằng dấu -).',
    fields: [{ key: 'telegramToken', label: 'Bot token', secret: true }, { key: 'telegramChat', label: 'Chat ID', placeholder: '-1001234567890' }],
    send: (c, text) => post(`https://api.telegram.org/bot${c.telegramToken}/sendMessage`, { chat_id: c.telegramChat, text }),
  },
  zalo: {
    name: 'Zalo', help: 'Tạo Zalo Bot tại bot.zaloplatforms.com để lấy token, nhắn tin cho bot một lần rồi lấy Chat ID của người nhận.',
    fields: [{ key: 'zaloToken', label: 'Bot token', secret: true }, { key: 'zaloChat', label: 'Chat ID' }],
    send: async (c, text) => {
      const r = await post(`https://bot-api.zaloplatforms.com/bot${c.zaloToken}/sendMessage`, { chat_id: c.zaloChat, text });
      if (r?.ok === false) throw new Error(r.description || 'Zalo từ chối');
    },
  },
  whatsapp: {
    name: 'WhatsApp', help: 'Dùng WhatsApp Cloud API (Meta). Gửi tin thường chỉ được khi người nhận đã nhắn tới số này trong 24 giờ; tin gửi tự động hằng đêm cần điền tên template đã được Meta duyệt (template có 1 biến {{1}} trong phần nội dung).',
    fields: [
      { key: 'waToken', label: 'Access token', secret: true }, { key: 'waPhoneId', label: 'Phone number ID' },
      { key: 'waTo', label: 'Số nhận (có mã nước, không dấu +)', placeholder: '84901234567' },
      { key: 'waTemplate', label: 'Tên template', optional: true }, { key: 'waLang', label: 'Ngôn ngữ template', optional: true, placeholder: 'vi' },
    ],
    send: (c, text) => post(`https://graph.facebook.com/v21.0/${encodeURIComponent(c.waPhoneId)}/messages`, {
      messaging_product: 'whatsapp', to: c.waTo.replace(/\D/g, ''),
      ...(c.waTemplate
        // tham số template không được có xuống dòng
        ? { type: 'template', template: { name: c.waTemplate, language: { code: c.waLang || 'vi' }, components: [{ type: 'body', parameters: [{ type: 'text', text: text.replace(/\s*\n\s*/g, ' | ') }] }] } }
        : { type: 'text', text: { body: text } }),
    }, { authorization: `Bearer ${c.waToken}` }),
  },
  viber: {
    name: 'Viber', help: 'Cần Viber bot/tài khoản doanh nghiệp (token từ Viber Admin Panel). Người nhận phải đã đăng ký (subscribe) bot; điền User ID của họ.',
    fields: [{ key: 'viberToken', label: 'Auth token', secret: true }, { key: 'viberTo', label: 'User ID người nhận' }, { key: 'viberName', label: 'Tên hiển thị của bot', optional: true, placeholder: 'QC web' }],
    send: async (c, text) => {
      const r = await post('https://chatapi.viber.com/pa/send_message', { receiver: c.viberTo, min_api_version: 1, sender: { name: (c.viberName || 'QC web').slice(0, 28) }, type: 'text', text }, { 'x-viber-auth-token': c.viberToken });
      if (r?.status) throw new Error(r.status_message || `Viber lỗi ${r.status}`); // Viber trả HTTP 200 kể cả khi lỗi, status 0 = ok
    },
  },
  teams: {
    name: 'Microsoft Teams', help: 'Trong kênh Teams: ⋯ → Workflows → "Post to a channel when a webhook request is received", chép địa chỉ HTTP POST URL vào đây.',
    fields: [{ key: 'teamsUrl', label: 'Địa chỉ webhook (Workflows)', secret: true, https: true }],
    // thẻ Adaptive Card: Workflows (và connector cũ) đều nhận; TextBlock cần 2 dấu xuống dòng mới ngắt dòng
    send: (c, text) => post(c.teamsUrl, { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', wrap: true, text: text.replaceAll('\n', '\n\n') }] } }] }),
  },
  webhook: {
    name: 'Webhook khác', help: 'Slack, Discord hoặc hệ thống riêng: nhận POST JSON { text, content }.',
    fields: [{ key: 'webhookUrl', label: 'Địa chỉ webhook', secret: true, https: true, placeholder: 'https://hooks.slack.com/services/...' }],
    send: (c, text) => post(c.webhookUrl, { text, content: text }),
  },
};
/** Phần mô tả kênh gửi về trình duyệt (không có hàm gửi) */
export const CHANNEL_INFO = Object.entries(CHANNELS).map(([id, { name, help, fields }]) => ({ id, name, help, fields }));
/** Kênh coi là đã cấu hình khi mọi ô bắt buộc đều có giá trị */
export const configured = (c, cfg) => c.fields.every((f) => f.optional || cfg[f.key]);

/** Gửi `text` tới mọi kênh đã cấu hình (cfg từ store.notifyConf); trả [{ channel, ok, message }], không bao giờ ném lỗi */
export async function sendNotify(cfg, text) {
  const secrets = Object.values(CHANNELS).flatMap((c) => c.fields.filter((f) => f.secret).map((f) => cfg[f.key])).filter(Boolean);
  return Promise.all(Object.values(CHANNELS).filter((c) => configured(c, cfg)).map(async (c) => c.send(cfg, text).then(
    () => ({ channel: c.name, ok: true }),
    // lỗi mạng/HTTP có thể chứa token trong URL: che trước khi ghi log hoặc hiện cho admin
    (e) => ({ channel: c.name, ok: false, message: secrets.reduce((m, t) => m.replaceAll(t, '***'), String(e.cause?.code || e.message)) }),
  )));
}
