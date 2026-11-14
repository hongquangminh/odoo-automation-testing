/* Bộ icon SVG dùng chung thay emoji: nét 1 màu theo currentColor nên đổi theo màu chữ/nút, không phụ thuộc font emoji của máy.
   Server chèn nguyên file này vào <head> mọi trang (xem withUi). Viết cú pháp cũ vì chạy trước mọi thứ khác (Safari/iPad cũ).
   Trong JS: qcIcon('check') trả chuỗi <svg>; trong HTML tĩnh: <i data-ic="check"></i> (tự thay khi trang tải xong).
   Icon chỉ đi kèm chữ nên ẩn với trình đọc màn hình; cần icon đứng một mình thì truyền nhãn: qcIcon('menu', 'Mở menu'). */
(function () {
  var S = '<path d="';
  var P = {
    bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4.5V8M9 13v1.5M15 13v1.5M9.5 17.5h5"/><circle cx="12" cy="3.6" r=".9"/>',
    sparkles: S + 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
    alert: S + 'M12 3.5 2.8 19.5h18.4z"/><path d="M12 10v4M12 17v.1"/>',
    check: S + 'm5 12.5 4.5 4.5L19 7.5"/>',
    x: S + 'M6 6l12 12M18 6 6 18"/>',
    hourglass: S + 'M7 3h10M7 21h10M8 3v3.5a4 4 0 0 0 1.6 3.2L12 12l-2.4 2.3A4 4 0 0 0 8 17.5V21M16 3v3.5a4 4 0 0 1-1.6 3.2L12 12l2.4 2.3a4 4 0 0 1 1.6 3.2V21"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor"/>',
    play: S + 'M7 4.5v15l12-7.5z" fill="currentColor"/>',
    download: S + 'M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
    ticket: S + 'M3 9V6.5h18V9a2.5 2.5 0 0 0 0 5v3.5H3V14a2.5 2.5 0 0 0 0-5z"/><path d="M14.5 6.5v11" stroke-dasharray="1.6 2.2"/>',
    alarm: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 1.5M4 5.5 7 3M20 5.5 17 3"/>',
    bulb: S + 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    chat: S + 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M9 11h6M9 14h4"/>',
    link: S + 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    paperclip: S + 'm20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/>',
    pencil: S + 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    undo: S + 'M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    retry: S + 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5"/>',
    sliders: S + 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    menu: S + 'M4 7h16M4 12h16M4 17h16"/>',
    plus: S + 'M12 5v14M5 12h14"/>',
    dot: '<circle cx="12" cy="12" r="5" fill="currentColor"/>',
    minus: S + 'M6 12h12"/>',
    'chevron-right': S + 'm9 6 6 6-6 6"/>',
    'chevron-down': S + 'm6 9 6 6 6-6"/>',
    'arrow-left': S + 'M19 12H5m0 0 6-6m-6 6 6 6"/>',
    'arrow-right': S + 'M5 12h14m0 0-6-6m6 6-6 6"/>'
  };
  window.qcIcon = function (name, label) {
    if (!P[name]) return '';
    var a = label ? 'role="img" aria-label="' + String(label).replace(/"/g, '&quot;') + '"' : 'aria-hidden="true" focusable="false"';
    return '<svg class="ic ic-' + name + '" viewBox="0 0 24 24" ' + a + '>' + P[name] + '</svg>';
  };
  function fill() {
    var l = document.querySelectorAll('i[data-ic]');
    for (var i = 0; i < l.length; i++) l[i].outerHTML = window.qcIcon(l[i].getAttribute('data-ic'), l[i].getAttribute('data-label'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();
})();
