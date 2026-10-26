// Thanh trên cùng: chọn Dự án + Môi trường, tài khoản đang đăng nhập + Đăng xuất. Hết phiên (API trả 401) thì chuyển về trang đăng nhập.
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
  const links = [['/', 'Chạy test'], ['/dashboard', 'Dashboard'], ['/templates', 'Bộ test mẫu'], ['/editor', 'Soạn kịch bản'], ...(st.role === 'admin' ? [['/settings', 'Cấu hình']] : [])];
  bar.innerHTML = `<a class="qc-brand" href="/">Odoo QC</a>
    <span class="qc-links">${links.map(([href, name]) => `<a href="${href}" ${location.pathname === href ? 'aria-current="page"' : ''}>${name}</a>`).join('')}</span>
    <span class="qc-ctx"><span>Dự án <select id="navProject" aria-label="Dự án"></select></span> <span>Môi trường <select id="navEnv" aria-label="Môi trường"></select></span>
    <span><b></b> (${st.role === 'admin' ? 'admin' : 'QC'}) <button type="button">Đăng xuất</button></span></span>`;
  bar.querySelector('b').textContent = st.user;
  const fill = (id, list, cur, empty) => {
    const sel = bar.querySelector(id);
    sel.innerHTML = list.length ? opt(list, cur) : `<option value="">${empty}</option>`;
    list.forEach((x, i) => { sel.options[i].textContent = x.name; });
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
