// Thanh điều hướng (sidebar trái trên màn hình rộng, thanh trên ở màn hình hẹp - do ui.css quyết định): chọn Dự án + Môi trường, tài khoản đang đăng nhập + Đăng xuất. Hết phiên (API trả 401) thì chuyển về trang đăng nhập.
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
rawFetch('/api/state', { headers: headers() }).then((r) => (r.status === 401 ? toLogin() : r.json())).then((st) => {
  if (!st) return;
  store('qc_project', st.project?.id ?? ''); store('qc_env', st.env ?? '');
  const opt = (list, cur) => list.map((x) => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}></option>`).join('');
  const bar = document.createElement('nav');
  bar.className = 'qc-nav';
  const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const links = [['/', 'Chạy test', '<polygon points="6 3 20 12 6 21"/>'], ['/dashboard', 'Dashboard', '<path d="M3 3v18h18M7 16v-5M12 16V7M17 16v-8"/>'],
    ['/templates', 'Bộ test mẫu', '<path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5"/>'], ['/generate', 'Sinh bằng AI', '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>'], ['/editor', 'Soạn kịch bản', '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'],
    ['/huong-dan', 'Hướng dẫn', '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h0"/>'],
    ...(st.canConfig ? [['/settings', 'Cấu hình', '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>']] : [])];
  bar.innerHTML = `<a class="qc-brand" href="/">Odoo QC</a>
    <span class="qc-links">${links.map(([href, name, d]) => `<a href="${href}" ${location.pathname === href ? 'aria-current="page"' : ''}>${icon(d)}${name}</a>`).join('')}</span>
    <span class="qc-ctx"><span>Dự án <select id="navProject" aria-label="Dự án"></select></span> <span>Môi trường <select id="navEnv" aria-label="Môi trường"></select></span>
    <span><b></b> (${st.role === 'admin' ? 'admin' : st.canConfig ? 'admin dự án' : 'user'}) <button type="button">Đăng xuất</button></span></span>`;
  bar.querySelector('b').textContent = st.user;
  const fill = (id, list, cur, empty) => {
    const sel = bar.querySelector(id);
    sel.innerHTML = list.length ? opt(list, cur) : `<option value="">${empty}</option>`;
    list.forEach((x, i) => { sel.options[i].textContent = x.name + (st.owners?.[x.id] && st.owners[x.id] !== st.user ? ` (riêng của ${st.owners[x.id]})` : ''); });
    if (list.length < 2) { sel.disabled = true; sel.title = list.length ? 'Chỉ có 1 lựa chọn, nhờ admin thêm nếu cần' : ''; }
    return sel;
  };
  fill('#navProject', st.projects, st.project?.id, '(chưa được giao dự án)').onchange = (e) => window.qcSelectProject(e.target.value);
  fill('#navEnv', st.envs, st.env, '(chưa có môi trường)').onchange = (e) => { store('qc_env', e.target.value); location.reload(); };
  bar.querySelector('button').onclick = async () => {
    await rawFetch('/api/logout', { method: 'POST' });
    location.assign('/login');
  };
  document.body.prepend(bar);
});
