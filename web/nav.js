// Thanh trên cùng: tài khoản đang đăng nhập + Đăng xuất. Hết phiên (API trả 401) thì chuyển về trang đăng nhập.
const toLogin = () => location.assign('/login?next=' + encodeURIComponent(location.pathname + location.search));
const rawFetch = window.fetch;
window.fetch = async (...args) => {
  const r = await rawFetch(...args);
  if (r.status === 401) toLogin();
  return r;
};
rawFetch('/api/state').then((r) => (r.status === 401 ? toLogin() : r.json())).then((st) => {
  if (!st) return;
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;justify-content:flex-end;gap:12px;align-items:center;font-size:13px;color:#666';
  bar.innerHTML = `<span>Đang đăng nhập: <b></b> (${st.role === 'admin' ? 'admin' : 'QC'})</span><button type="button" style="background:none;border:1px solid #714b67;color:#714b67;border-radius:4px;padding:4px 10px;cursor:pointer">Đăng xuất / đổi tài khoản</button>`;
  bar.querySelector('b').textContent = st.user;
  bar.querySelector('button').onclick = async () => {
    await rawFetch('/api/logout', { method: 'POST' });
    location.assign('/login');
  };
  document.body.prepend(bar);
});
