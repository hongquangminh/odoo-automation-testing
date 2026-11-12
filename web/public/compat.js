/* Bù cho Safari/iPad cũ (iOS 12–15): thiếu <dialog> và vài hàm JS mới. Server chèn nguyên file này vào <head> mọi trang (xem withUi),
   viết bằng cú pháp cũ vì chạy trước mọi thứ khác. Trình duyệt mới không bị đổi gì. */
(function () {
  function def(obj, name, fn) { if (!obj[name]) Object.defineProperty(obj, name, { value: fn, writable: true, configurable: true }); }
  function at(i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; }
  def(Array.prototype, 'at', at);
  def(String.prototype, 'at', at);
  def(Array.prototype, 'findLast', function (f, t) { for (var i = this.length - 1; i >= 0; i--) if (f.call(t, this[i], i, this)) return this[i]; });
  def(String.prototype, 'replaceAll', function (a, b) { return this.replace(typeof a === 'string' ? new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : a, b); });
  if (window.HTMLFormElement) def(HTMLFormElement.prototype, 'requestSubmit', function () { if (this.reportValidity && !this.reportValidity()) return; if (this.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))) this.submit(); });

  if (window.HTMLDialogElement) return;
  document.documentElement.className += ' no-dialog';
  var P = HTMLElement.prototype, lastBtn = null;
  function open(el, modal) {
    el.setAttribute('open', '');
    if (modal && el.parentNode) { var b = document.createElement('div'); b.className = 'qc-backdrop'; el.parentNode.insertBefore(b, el); el.__backdrop = b; }
  }
  P.show = function () { if (this.localName === 'dialog') open(this, false); };
  P.showModal = function () { if (this.localName === 'dialog') open(this, true); };
  P.close = function (value) {
    if (this.localName !== 'dialog' || !this.hasAttribute('open')) return;
    if (value !== undefined) this.returnValue = value;
    this.removeAttribute('open');
    if (this.__backdrop) { this.__backdrop.remove(); this.__backdrop = null; }
    var e = new Event('close');
    this.dispatchEvent(e);
    if (typeof this.onclose === 'function') this.onclose(e);
  };
  document.addEventListener('click', function (e) { lastBtn = e.target.closest ? e.target.closest('button') : null; }, true);
  // <form method="dialog"> cũng không có: trình duyệt cũ sẽ gửi form như GET và tải lại trang
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if ((f.getAttribute('method') || '').toLowerCase() !== 'dialog') return;
    var cancelled = e.defaultPrevented;
    e.preventDefault();
    var d = f.closest('dialog');
    if (cancelled || !d) return;
    d.close(lastBtn && f.contains(lastBtn) ? lastBtn.value : '');
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' && e.key !== 'Esc') return;
    var all = document.querySelectorAll('dialog[open]'), d = all[all.length - 1];
    if (d && d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close('');
  });
})();
