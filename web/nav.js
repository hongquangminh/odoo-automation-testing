// Khung điều hướng: sidebar trái (nhóm Kiểm thử/Quản trị, tài khoản + Đăng xuất) và thanh trên (Dự án → Môi trường, ＋ Tạo dự án); bố cục do ui.css quyết định, ngăn kéo trên mobile. Hết phiên (API trả 401) thì chuyển về trang đăng nhập.
// Dự án/môi trường đang chọn nhớ trong trình duyệt và gửi kèm mọi lời gọi API qua header x-project, x-env.
const toLogin = () => location.assign('/login?next=' + encodeURIComponent(location.pathname + location.search));
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const ctx = { project: store('qc_project') || '', env: store('qc_env') || '' };
const headers = (h) => { const x = new Headers(h); x.set('x-project', ctx.project); x.set('x-env', ctx.env); return x; };
const rawFetch = window.fetch;
window.fetch = async (url, opts = {}) => {
  const r = await rawFetch(url, { ...opts, headers: headers(opts.headers) });
  if (r.status === 401) toLogin();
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
const qcEsc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** Hộp thoại nhập tên dự án mới; tạo xong chuyển sang dự án đó (cùng API với tab Dự án trong Cấu hình) */
const qcNewProject = () => {
  const d = document.createElement('dialog');
  d.className = 'qc-dlg';
  d.innerHTML = `<form method="dialog"><h2 style="margin:0">Tạo dự án mới</h2><label for="qcPn">Tên dự án (vd tên khách hàng)</label><input id="qcPn" maxlength="80" required><p class="err" role="alert"></p>
    <div class="acts"><button type="button" class="alt" value="x">Huỷ</button><button class="ok">Tạo dự án</button></div></form>`;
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
const QC_ROLE = { admin: 'Admin hệ thống', own: 'Admin dự án', user: 'User' };
rawFetch('/api/state', { headers: headers() }).then((r) => (r.status === 401 ? toLogin() : r.json())).then((st) => {
  if (!st) return;
  store('qc_project', st.project?.id ?? ''); store('qc_env', st.env ?? '');
  const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const groups = [['Kiểm thử', [['/dashboard', 'Tổng quan', '<path d="M3 3v18h18M7 16v-5M12 16V7M17 16v-8"/>'], ['/', 'Kịch bản kiểm thử', '<polygon points="6 3 20 12 6 21"/>'], ['/results', 'Kết quả chạy', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'],
    ['/templates', 'Bộ test mẫu', '<path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5"/>'], ['/generate', 'Sinh bằng AI', '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>'], ['/editor', 'Soạn kịch bản', '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>']]],
    ['Quản trị & trợ giúp', [...(st.canConfig ? [['/settings', 'Cấu hình', '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>']] : []),
      ...(st.role === 'admin' ? [['/accounts', 'Tài khoản hệ thống', '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>']] : []),
      ['/huong-dan', 'Hướng dẫn', '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h0"/>']]]];
  const role = st.role === 'admin' ? QC_ROLE.admin : st.canConfig ? QC_ROLE.own : QC_ROLE.user;
  const bar = document.createElement('nav');
  bar.className = 'qc-nav'; bar.id = 'qcNav'; bar.setAttribute('aria-label', 'Menu chính');
  bar.innerHTML = `<a class="qc-brand" href="/">Odoo QC</a><div class="qc-sub">Test management</div>
    <div class="qc-links">${groups.map(([g, ls]) => `<div class="qc-group">${g}</div>${ls.map(([href, name, d]) => `<a href="${href}" ${location.pathname === href ? 'aria-current="page"' : ''}>${icon(d)}${name}</a>`).join('')}`).join('')}</div>
    <div class="qc-user"><span class="qc-avatar" aria-hidden="true"></span><span class="qc-who"><b></b><small>${role}</small></span><button type="button">Đăng xuất</button></div>`;
  bar.querySelector('.qc-avatar').textContent = st.user.slice(0, 2);
  bar.querySelector('.qc-who b').textContent = st.user;
  bar.querySelector('.qc-who b').title = st.user;
  const priv = st.projects.find((p) => p.id === st.project?.id)?.private;
  const top = document.createElement('header');
  top.className = 'qc-top';
  top.innerHTML = `<button type="button" class="qc-menu alt" aria-label="Mở menu" aria-expanded="false" aria-controls="qcNav">☰</button>
    <label>Dự án <select id="navProject"></select></label>${st.project ? `<span class="qc-badge ${priv ? 'own' : ''}">${priv ? 'Riêng tư' : 'Dự án chung'}</span>` : ''}
    <label>Môi trường <select id="navEnv"></select></label>
    ${st.canConfig ? '<span class="qc-sep"></span><button type="button" class="qc-new alt">＋ Tạo dự án</button>' : ''}`;
  const fill = (id, list, cur, empty, aria) => {
    const sel = top.querySelector(id);
    sel.setAttribute('aria-label', aria);
    sel.innerHTML = list.length ? list.map((x) => `<option value="${qcEsc(x.id)}" ${x.id === cur ? 'selected' : ''}></option>`).join('') : `<option value="">${empty}</option>`;
    list.forEach((x, i) => { sel.options[i].textContent = x.name + (st.owners?.[x.id] && st.owners[x.id] !== st.user ? ` (riêng của ${st.owners[x.id]})` : ''); });
    if (list.length < 2) { sel.disabled = true; sel.title = list.length ? 'Chỉ có 1 lựa chọn, nhờ admin thêm nếu cần' : ''; }
    return sel;
  };
  fill('#navProject', st.projects, st.project?.id, '(chưa được giao dự án)', 'Dự án').onchange = (e) => window.qcSelectProject(e.target.value);
  fill('#navEnv', st.envs, st.env, '(chưa có môi trường)', 'Môi trường').onchange = (e) => { store('qc_env', e.target.value); location.reload(); };
  top.querySelector('.qc-new')?.addEventListener('click', qcNewProject);
  bar.querySelector('.qc-user button').onclick = async () => {
    await rawFetch('/api/logout', { method: 'POST' });
    location.assign('/login');
  };
  // ngăn kéo trên mobile: ☰ mở/đóng, Esc hoặc bấm nền tối để đóng, chọn mục thì tự đóng
  const scrim = Object.assign(document.createElement('div'), { className: 'qc-scrim' });
  const menu = top.querySelector('.qc-menu');
  const toggle = (open) => { bar.classList.toggle('open', open); scrim.classList.toggle('open', open); menu.setAttribute('aria-expanded', open); if (!open) menu.focus({ preventScroll: true }); };
  menu.onclick = () => toggle(!bar.classList.contains('open'));
  scrim.onclick = () => toggle(false);
  bar.addEventListener('click', (e) => e.target.closest('a') && toggle(false));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && bar.classList.contains('open') && toggle(false));
  document.body.prepend(bar, top, scrim);
});
