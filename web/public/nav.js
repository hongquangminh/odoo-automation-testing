// Khung điều hướng: sidebar trái (nhóm Chạy & theo dõi / Tạo kịch bản / Trợ lý AI / Quản trị, tài khoản + Đăng xuất) và thanh trên (Dự án → Môi trường, nút Tạo dự án); bố cục do ui.css quyết định, ngăn kéo trên mobile. Hết phiên (API trả 401) thì chuyển về trang đăng nhập.
// Dự án/môi trường đang chọn nhớ trong trình duyệt và gửi kèm mọi lời gọi API qua header x-project, x-env.
// Chat AI nhúng trong cửa sổ nổi (iframe /chat?embed=1): bỏ khung điều hướng, ui.css gọn lại theo html.qc-embed
const qcEmbed = window.top !== window && /[?&]embed=1(&|$)/.test(location.search);
if (qcEmbed) document.documentElement.classList.add('qc-embed');
const toLogin = () => { store(NAVC, ''); location.assign('/login?next=' + encodeURIComponent(location.pathname + location.search)); };
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const NAVV = (document.currentScript?.src || '').split('v=')[1] || ''; // bản nhớ chỉ dùng cho đúng bản nav.js đã dựng ra nó (sau deploy menu đổi thì không hiện bản cũ)
const NAVC = 'qc_nav'; // khung điều hướng lần trước (thanh bên + thanh trên): vẽ ngay từ khung hình đầu, khỏi chờ /api/state rồi mới bật ra
const ctx = { project: store('qc_project') || '', env: store('qc_env') || '' };
const headers = (h) => { const x = new Headers(h); x.set('x-project', ctx.project); x.set('x-env', ctx.env); return x; };
const rawFetch = window.fetch;
// vẽ lại khung điều hướng lần trước ngay khi trang bắt đầu (chỉ để nhìn; bản thật thay vào khi /api/state về), mục đang mở lấy theo địa chỉ trang này
if (!qcEmbed) try {
  const c = JSON.parse(store(NAVC) || 'null');
  if (c && c.v === NAVV) {
    document.body.insertAdjacentHTML('afterbegin', c.bar + c.top);
    document.querySelectorAll('.qc-nav a[aria-current]').forEach((a) => a.removeAttribute('aria-current'));
    document.querySelectorAll('.qc-nav .qc-links a').forEach((a) => { if (a.getAttribute('href') === location.pathname) a.setAttribute('aria-current', 'page'); });
    document.querySelectorAll('.qc-nav, .qc-top').forEach((e) => e.classList.add('qc-cached'));
  }
} catch { store(NAVC, ''); }
let qcUser = ''; // tài khoản đang đăng nhập (biết sau khi /api/state trả lời), để đăng nhập lại đúng tài khoản khi hết phiên
// Mất mạng: báo bằng dải đỏ ngay dưới thanh trên; nội dung đang nhập vẫn nằm trên trang, có mạng lại là tự ẩn
let netBar;
const qcNet = (ok) => {
  if (!ok && !netBar) { netBar = Object.assign(document.createElement('div'), { className: 'qc-net', role: 'alert', textContent: 'Mất kết nối tới máy chủ. Nội dung bạn đang nhập vẫn còn trên trang, chưa được lưu. Khi có mạng lại, thao tác sẽ dùng được tiếp.' }); document.body.append(netBar); }
  if (netBar) netBar.hidden = ok;
};
addEventListener('offline', () => qcNet(false));
addEventListener('online', () => qcNet(true));
// Hết phiên đăng nhập: hộp đăng nhập lại ngay trên trang (đúng tài khoản cũ) thay vì chuyển trang, để không mất nội dung đang soạn
let expired;
function sessionExpired() {
  if (expired) return;
  const d = expired = document.createElement('dialog');
  d.className = 'qc-dlg';
  d.innerHTML = `<form method="dialog"><h2 style="margin:0">Phiên đăng nhập đã hết</h2><p>Đăng nhập lại để tiếp tục. Nội dung bạn đang nhập vẫn còn trên trang; sau khi đăng nhập hãy bấm lại nút vừa thao tác.</p>
    <label for="qcLu">Tài khoản</label><input id="qcLu" autocomplete="username" ${qcUser ? 'readonly' : ''} required><label for="qcLp">Mật khẩu</label><input id="qcLp" type="password" autocomplete="current-password" required><p class="err" role="alert"></p>
    <div class="acts"><button type="button" class="alt qc-leave">Về trang đăng nhập</button><button class="ok">Đăng nhập lại</button></div></form>`;
  document.body.append(d);
  d.querySelector('#qcLu').value = qcUser;
  const err = d.querySelector('.err'), ok = d.querySelector('.ok');
  d.oncancel = (e) => e.preventDefault(); // Esc không đóng: còn hết phiên thì mọi thao tác đều báo lỗi
  d.querySelector('.qc-leave').onclick = toLogin;
  d.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    ok.disabled = true; err.textContent = '';
    const r = await rawFetch('/api/login', { method: 'POST', body: JSON.stringify({ user: d.querySelector('#qcLu').value, password: d.querySelector('#qcLp').value }) }).then(async (x) => (x.ok ? {} : await x.json())).catch(() => ({ errors: ['Không kết nối được máy chủ'] }));
    ok.disabled = false;
    if (r.errors) return void (err.textContent = r.errors.join(' '));
    expired = null; d.close(); d.remove();
  };
  d.showModal();
  d.querySelector(qcUser ? '#qcLp' : '#qcLu').focus();
}
// /api/state là lời gọi nặng nhất và mọi trang đều gọi ngay khi mở (nav.js một lần, trang một lần): lời gọi đầu của trang dùng lại kết quả nav.js đã tải
const stateReq = rawFetch('/api/state', { headers: headers() });
let spare = stateReq;
const expire = () => setTimeout(() => { spare = null; }, 0); // chỉ dùng lại khi lời gọi của trang đến trước lúc nav.js nhận xong, về sau luôn tải mới
stateReq.then(expire, expire);
window.fetch = async (url, opts = {}) => {
  let r;
  const isState = !opts.method && /^\/?api\/state$/.test(String(url));
  const reuse = isState && spare, first = spare;
  if (isState) spare = null;
  try { r = reuse ? await first.then((x) => x.clone()) : await rawFetch(url, { ...opts, headers: headers(opts.headers) }); } catch (e) { qcNet(false); throw e; }
  qcNet(true);
  if (r.status === 401) sessionExpired();
  return r;
};
/** Tải file từ API (có header dự án/môi trường); lỗi thì trả thông báo để trang hiển thị, thành công trả '' */
window.qcDownload = async (url) => {
  const r = await fetch(url);
  if (!r.ok) return (await r.json().catch(() => ({}))).errors?.join('\n') || r.statusText;
  const name = /filename\*=UTF-8''([^;]+)/.exec(r.headers.get('content-disposition') || '')?.[1];
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await r.blob()), download: name ? decodeURIComponent(name) : 'ket-qua.xlsx' });
  a.click();
  URL.revokeObjectURL(a.href);
  return '';
};
/** Đổi dự án (từ trang cấu hình khi vừa tạo dự án mới) */
window.qcSelectProject = (id) => { store('qc_project', id); store('qc_env', ''); location.reload(); };
const qcEsc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const qcTime = (t) => (t ? new Date(t).toLocaleString('vi-VN') : '');
/**
 * Cửa sổ chat AI nổi ở mọi trang (trừ trang Chat AI): QC vừa thao tác vừa hỏi AI. Khung là chính trang /chat?embed=1 nên lịch sử và việc AI đang trả lời
 * dùng chung với trang Chat AI; trang có ?path= (soạn kịch bản) thì tự đính kèm kịch bản đó. Mở/thu nhỏ nhớ trong tab nên đổi trang vẫn giữ.
 */
function qcChatPop() {
  const ss = (k, v) => { try { return v === undefined ? sessionStorage.getItem(k) : sessionStorage.setItem(k, v); } catch { return null; } };
  const q = new URLSearchParams(location.search);
  const file = q.get('path') || q.get('file') || '';
  const fab = Object.assign(document.createElement('button'), { type: 'button', className: 'qc-fab', innerHTML: `${qcIcon('chat')}<span>Chat AI</span>` });
  fab.setAttribute('aria-label', 'Mở chat với AI');
  const pop = document.createElement('section');
  pop.className = 'qc-pop'; pop.hidden = true; pop.setAttribute('aria-label', 'Chat AI');
  pop.innerHTML = '<div class="qc-pop-h"><b>Chat AI</b><a href="/chat" target="_blank" rel="noopener">Mở trang đầy đủ</a><button type="button" class="alt" aria-label="Thu nhỏ chat AI">Thu nhỏ</button></div>';
  let frame;
  const set = (open) => {
    pop.hidden = !open; fab.hidden = open; ss('qc_chat_open', open ? '1' : '0');
    if (open && !frame) pop.append(frame = Object.assign(document.createElement('iframe'), { title: 'Chat AI', src: `/chat?embed=1${file ? '&file=' + encodeURIComponent(file) : ''}` }));
  };
  fab.onclick = () => set(true);
  pop.querySelector('button').onclick = () => { set(false); fab.focus({ preventScroll: true }); };
  document.body.append(fab, pop);
  if (ss('qc_chat_open') === '1') set(true);
}
/** Hộp thoại nhập tên dự án mới; tạo xong chuyển sang dự án đó (cùng API với tab Dự án trong Cấu hình) */
const qcNewProject = () => {
  const d = document.createElement('dialog');
  d.className = 'qc-dlg';
  d.innerHTML = `<form method="dialog"><h2 style="margin:0">Tạo dự án mới</h2><label for="qcPn">Tên dự án (vd tên khách hàng)</label><input id="qcPn" maxlength="80" required><p class="err" role="alert"></p>
    <div class="acts"><button type="button" class="alt" value="x">Thôi</button><button class="ok">Tạo dự án</button></div></form>`;
  document.body.append(d);
  const form = d.querySelector('form'), err = d.querySelector('.err'), ok = d.querySelector('.ok');
  d.querySelector('[value=x]').onclick = () => d.close();
  d.onclose = () => d.remove();
  form.onsubmit = async (e) => {
    e.preventDefault();
    ok.disabled = true; err.textContent = '';
    const r = await rawFetch('/api/admin/projects', { method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify({ name: d.querySelector('input').value }) }).then((x) => x.json()).catch(() => ({ errors: ['Không kết nối được máy chủ'] }));
    ok.disabled = false;
    if (r.errors) return void (err.textContent = r.errors.join(' '));
    window.qcSelectProject(r.id);
  };
  d.showModal();
};
/** Dòng tiến độ thật của lần chạy đang diễn ra (web/lib/progress-reporter.mjs ghi): đã xong k/N, kịch bản và bước đang chạy; chưa có số liệu thì báo đang chuẩn bị */
window.qcProgress = (m) => {
  const p = m.progress;
  if (!p?.total) return 'Đang chuẩn bị chạy…';
  return `<progress max="${p.total}" value="${p.done}" aria-label="Tiến độ lần chạy"></progress> Đã xong ${p.done}/${p.total} kịch bản${p.failed ? `, lỗi ${p.failed}` : ''}${p.current ? `<br>Đang chạy: <b>${qcEsc(p.current)}</b>${p.step ? ` · bước: ${qcEsc(p.step)}` : ''}` : ''}`;
};
/** Hộp thoại 3 lựa chọn cho nội dung chưa lưu: trả 'stay' (ở lại), 'discard' (bỏ thay đổi) hoặc 'save' (lưu rồi tiếp tục; bỏ saveLabel thì không có nút này) */
window.qcAsk3 = ({ title = 'Có thay đổi chưa lưu', text, discardLabel = 'Bỏ thay đổi', saveLabel }) => new Promise((done) => {
  const d = document.createElement('dialog');
  d.className = 'qc-dlg';
  d.innerHTML = `<form method="dialog"><h2 style="margin:0"></h2><p></p><div class="acts"><button type="button" class="alt" value="stay">Ở lại</button><button type="button" class="alt" value="discard"></button>${saveLabel ? '<button type="button" class="ok" value="save"></button>' : ''}</div></form>`;
  d.querySelector('h2').textContent = title; d.querySelector('p').textContent = text;
  d.querySelector('[value=discard]').textContent = discardLabel;
  if (saveLabel) d.querySelector('[value=save]').textContent = saveLabel;
  let choice = 'stay';
  d.querySelectorAll('button').forEach((b) => (b.onclick = () => { choice = b.value; d.close(); }));
  d.onclose = () => { d.remove(); done(choice); };
  document.body.append(d);
  d.showModal();
  d.querySelector('[value=stay]').focus();
});
/** Hộp xác nhận có/không; true khi bấm nút chính (danger = nút đỏ) */
window.qcConfirm = ({ title, text, ok, danger }) => new Promise((done) => {
  const d = document.createElement('dialog');
  d.className = 'qc-dlg';
  d.innerHTML = '<form method="dialog"><h2 style="margin:0"></h2><p></p><div class="acts"><button type="button" class="alt" value="no">Thôi</button><button type="button" class="ok" value="yes"></button></div></form>';
  d.querySelector('h2').textContent = title; d.querySelector('p').textContent = text;
  const yes = d.querySelector('[value=yes]');
  yes.textContent = ok; if (danger) yes.style.cssText = 'background:var(--bad);color:#fff';
  let choice = false;
  d.querySelectorAll('button').forEach((b) => (b.onclick = () => { choice = b.value === 'yes'; d.close(); }));
  d.onclose = () => { d.remove(); done(choice); };
  document.body.append(d);
  d.showModal();
  d.querySelector('[value=no]').focus();
});
/** Trang có nội dung chưa lưu đặt window.qcGuard = async () => true nếu được đi tiếp; đổi dự án/môi trường hỏi qua hàm này trước khi tải lại trang */
const leaveOk = async () => (window.qcGuard ? window.qcGuard() : true);
const QC_ROLE = { admin: 'Admin hệ thống', own: 'Admin dự án', user: 'User' };
// trong lúc chờ /api/state (quá 0,25 giây) làm mờ và khoá nội dung trang để không thao tác nhầm khi chưa biết dự án/môi trường
document.documentElement.classList.add('qc-skel');
const loadingTimer = setTimeout(() => document.documentElement.classList.add('qc-loading'), 250);
// khung chờ (qc-skel) ở lại tới khi trang vẽ xong dữ liệu thật: hết thay đổi nội dung 150ms thì gỡ, chậm nhất 4 giây (máy yếu/dữ liệu lớn vẽ lâu hơn 1 nhịp)
const skelOff = () => {
  let t;
  const done = () => { mo.disconnect(); clearTimeout(t); document.documentElement.classList.remove('qc-skel'); };
  const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, 150); });
  mo.observe(document.body, { childList: true, subtree: true });
  t = setTimeout(done, 400); setTimeout(done, 4000);
};
const loaded = () => { clearTimeout(loadingTimer); document.documentElement.classList.remove('qc-loading'); skelOff(); };
stateReq.then((x) => x.clone()).catch((e) => { loaded(); qcNet(false); throw e; }).then((r) => (r.status === 401 ? toLogin() : r.json())).then((st) => {
  loaded();
  if (!st) return;
  qcUser = st.user;
  // nhận dự án/môi trường máy chủ đã chọn (có thể là fallback khi lựa chọn cũ bị xoá) để lời gọi sau không gửi lại id cũ
  ctx.project = st.project?.id ?? ''; ctx.env = st.env ?? '';
  store('qc_project', ctx.project); store('qc_env', ctx.env);
  if (qcEmbed) return;
  const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  // Nhóm theo luồng việc của QC: xem và chạy → tạo kịch bản mới (3 cách) → hỏi AI. Đường dẫn trang giữ nguyên.
  const groups = [['Chạy & theo dõi', [['/dashboard', 'Tổng quan', '<path d="M3 3v18h18M7 16v-5M12 16V7M17 16v-8"/>'], ['/', 'Kịch bản kiểm thử', '<polygon points="6 3 20 12 6 21"/>'], ['/results', 'Kết quả chạy', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>']]],
    ['Tạo kịch bản', [['/editor', 'Soạn kịch bản', '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'], ['/templates', 'Bộ test mẫu', '<path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5"/>'], ['/generate', 'Sinh bằng AI', '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>']]],
    ['Trợ lý AI', [['/chat', 'Chat AI', '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M9 11h6M9 14h4"/>'], ['/ai-jobs', 'Việc AI', '<path d="M4 6h16M4 12h8M4 18h6"/><circle cx="17" cy="16" r="4"/><path d="M17 14v2l1 1"/>']]],
    ['Quản trị & trợ giúp', [...(st.canConfig ? [['/settings', 'Cấu hình', '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>']] : []),
      ...(st.role === 'admin' ? [['/accounts', 'Tài khoản hệ thống', '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>']] : []),
      ['/huong-dan', 'Hướng dẫn', '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h0"/>']]]];
  const role = st.role === 'admin' ? QC_ROLE.admin : st.canConfig ? QC_ROLE.own : QC_ROLE.user;
  const bar = document.createElement('nav');
  bar.className = 'qc-nav'; bar.id = 'qcNav'; bar.setAttribute('aria-label', 'Menu chính');
  bar.innerHTML = `<a class="qc-brand" href="/">Automation Test Management</a><div class="qc-sub">by A1 Consulting</div>
    <div class="qc-links">${groups.map(([g, ls]) => `<div class="qc-group">${g}</div>${ls.map(([href, name, d]) => `<a href="${href}" ${location.pathname === href ? 'aria-current="page"' : ''}>${icon(d)}${name}</a>`).join('')}`).join('')}</div>
    ${st.canConfig ? `<button type="button" class="qc-new-side alt">${qcIcon('plus')} Tạo dự án</button>` : ''}
    <div class="qc-user"><span class="qc-avatar" aria-hidden="true"></span><span class="qc-who"><b></b><small>${role}</small></span><button type="button">Đăng xuất</button></div>`;
  bar.querySelector('.qc-avatar').textContent = st.user.slice(0, 2);
  bar.querySelector('.qc-who b').textContent = st.user;
  bar.querySelector('.qc-who b').title = st.user;
  const priv = st.projects.find((p) => p.id === st.project?.id)?.private;
  const top = document.createElement('header');
  top.className = 'qc-top';
  top.innerHTML = `<button type="button" class="qc-menu alt" aria-label="Mở menu" aria-expanded="false" aria-controls="qcNav">${qcIcon('menu')}</button>
    <div class="qc-grp"><label>Dự án <select id="navProject"></select></label>${st.project ? `<span class="qc-badge ${priv ? 'own' : ''}">${priv ? 'Riêng tư' : 'Dự án chung'}</span>` : ''}</div>
    <div class="qc-grp"><label>Môi trường <select id="navEnv"></select></label></div>
    ${st.canConfig ? `<button type="button" class="qc-new alt" aria-label="Tạo dự án">${qcIcon('plus')}<span class="qc-new-t"> Tạo dự án</span></button>` : ''}`;
  const fill = (id, list, cur, empty, aria) => {
    const sel = top.querySelector(id);
    sel.setAttribute('aria-label', aria);
    sel.innerHTML = list.length ? list.map((x) => `<option value="${qcEsc(x.id)}" ${x.id === cur ? 'selected' : ''}></option>`).join('') : `<option value="">${empty}</option>`;
    list.forEach((x, i) => { sel.options[i].textContent = x.name + (st.owners?.[x.id] && st.owners[x.id] !== st.user ? ` (riêng của ${st.owners[x.id]})` : ''); });
    if (list.length < 2) { sel.disabled = true; sel.title = list.length ? 'Chỉ có 1 lựa chọn, nhờ admin thêm nếu cần' : ''; }
    return sel;
  };
  // đổi dự án/môi trường khi trang còn nội dung chưa lưu: hỏi trước, ở lại thì trả ô chọn về giá trị cũ
  const guarded = (cur, go) => async (e) => { if (await leaveOk()) return go(e.target.value); e.target.value = cur ?? ''; };
  fill('#navProject', st.projects, st.project?.id, '(chưa được giao dự án)', 'Dự án').onchange = guarded(st.project?.id, (v) => window.qcSelectProject(v));
  fill('#navEnv', st.envs, st.env, '(chưa có môi trường)', 'Môi trường').onchange = guarded(st.env, (v) => { store('qc_env', v); location.reload(); });
  top.querySelector('.qc-new')?.addEventListener('click', qcNewProject);
  bar.querySelector('.qc-new-side')?.addEventListener('click', () => { toggle(false); qcNewProject(); }); // màn hình hẹp: nút nằm trong ngăn kéo
  bar.querySelector('.qc-user button').onclick = async () => {
    if (!await leaveOk()) return;
    store(NAVC, '');
    await rawFetch('/api/logout', { method: 'POST' });
    location.assign('/login');
  };
  // ngăn kéo trên mobile: nút menu mở/đóng, Esc hoặc bấm nền tối để đóng, chọn mục thì tự đóng
  const scrim = Object.assign(document.createElement('div'), { className: 'qc-scrim' });
  const menu = top.querySelector('.qc-menu');
  const toggle = (open) => { bar.classList.toggle('open', open); scrim.classList.toggle('open', open); menu.setAttribute('aria-expanded', open); if (!open) menu.focus({ preventScroll: true }); };
  menu.onclick = () => toggle(!bar.classList.contains('open'));
  scrim.onclick = () => toggle(false);
  bar.addEventListener('click', (e) => e.target.closest('a') && toggle(false));
  // đi sang trang khác khi trang này còn nội dung chưa lưu: hỏi ở lại / bỏ / lưu rồi đi (không có thì trình duyệt tự đi)
  bar.addEventListener('click', async (e) => {
    const a = e.target.closest('a[href]');
    if (!a || !window.qcGuard || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
    e.preventDefault();
    if (await leaveOk()) location.assign(a.href);
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && bar.classList.contains('open') && toggle(false));
  // liên kết "bỏ qua menu" cho người dùng bàn phím: nhảy thẳng tới tiêu đề trang
  const h1 = document.querySelector('h1');
  if (h1) { h1.id ||= 'qcMain'; h1.tabIndex = -1; }
  const skip = Object.assign(document.createElement('a'), { className: 'qc-skip', href: '#' + (h1?.id || ''), textContent: 'Bỏ qua menu, tới nội dung' });
  skip.hidden = !h1;
  skip.onclick = (e) => { e.preventDefault(); h1?.focus(); };
  document.querySelectorAll('.qc-cached').forEach((e) => e.remove());
  document.body.prepend(skip, bar, top, scrim);
  store(NAVC, JSON.stringify({ v: NAVV, bar: bar.outerHTML, top: top.outerHTML })); // bar/top chưa có lớp .open nên bản nhớ luôn ở trạng thái đóng
  if (st.project && st.aiEnabled && location.pathname !== '/chat') qcChatPop();
  if (!st.project) { // chưa được giao dự án nào: trạng thái trống rõ ràng thay vì để từng trang tự báo lỗi
    const b = Object.assign(document.createElement('div'), { className: 'banner qc-noproject', role: 'status', textContent: st.canConfig ? 'Bạn chưa có dự án nào. Bấm Tạo dự án ở thanh trên để bắt đầu.' : 'Tài khoản này chưa được giao dự án nào. Nhờ admin hệ thống thêm bạn vào dự án (Cấu hình → Quyền truy cập) rồi tải lại trang.' });
    scrim.after(b);
  }
});
