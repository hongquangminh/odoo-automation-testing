// Hiển thị kết quả "AI kiểm tra" (dùng chung cho trang chính và trang soạn Gherkin)
function renderAi(el, r, onApply) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  if (r.errors) { el.innerHTML = `<div class="ai bad">${r.errors.map(esc).join('<br>')}</div>`; return; }
  const icon = { 'lỗi': '✘', 'cảnh báo': '⚠', 'gợi ý': '💡' };
  el.innerHTML = `<div class="ai"><b>🤖 AI nhận xét${r.file ? ` (${esc(r.file)})` : ''}:</b> ${esc(r.summary)}
    ${r.issues.length ? `<ul>${r.issues.map((i) => `<li>${icon[i.level] || ''} ${i.line ? `Dòng ${i.line}: ` : ''}${esc(i.message)}</li>`).join('')}</ul>` : '<p>Không thấy vấn đề.</p>'}
    ${r.suggestion ? `<details><summary>Xem bản AI đề xuất sửa</summary><pre>${esc(r.suggestion)}</pre>${onApply ? `<button type="button" class="apply">${esc(onApply.label || 'Dùng bản đề xuất')}</button>` : ''}</details>` : ''}
    <p class="muted">AI chỉ góp ý để tham khảo, có thể sai. Vẫn chạy được bình thường.</p></div>`;
  el.querySelector('.apply')?.addEventListener('click', () => onApply(r.suggestion));
}
/** Hỏi api/job đến khi việc AI xong (mỗi request ngắn để Cloudflare không cắt 524); onWait(d) mỗi lần còn chạy, d có { pending: id, done, total }. Luôn trả object (lỗi mạng/HTML cũng thành { errors }) */
async function pollAi(url, opts, onWait = () => {}) {
  try {
    for (;;) {
      const r = await fetch(url, opts);
      const text = await r.text();
      // trang HTML (lỗi từ proxy/Cloudflare, hết phiên...) thì báo bằng lời thay vì lỗi JSON khó hiểu
      let data;
      try { data = JSON.parse(text); } catch { return { errors: [`Máy chủ trả về trang lỗi (HTTP ${r.status}) thay vì kết quả AI. Thử lại; nếu vẫn lỗi, đăng nhập lại hoặc báo admin.`] }; }
      if (!data.pending) return data;
      onWait(data);
      url = 'api/job?id=' + encodeURIComponent(data.pending); opts = {};
    }
  } catch (e) { return { errors: ['Không kết nối được máy chủ: ' + e.message] }; }
}
async function askAi(el, url, body, onApply) {
  el.innerHTML = '<div class="ai">🤖 AI đang đọc kịch bản…</div>';
  const data = await pollAi(url, { method: 'POST', body }, (d) => {
    el.innerHTML = `<div class="ai">🤖 AI đang đọc kịch bản${d.total > 1 ? `, đã xong ${d.done}/${d.total} phần` : ''}… Có thể đóng trang, kết quả xem lại ở mục <a href="ai-jobs?job=${encodeURIComponent(d.pending)}">Việc AI</a>.
      ${d.total > 1 ? `<button type="button" class="alt" data-stop="${encodeURIComponent(d.pending)}">Dừng</button>` : ''}</div>`;
    el.querySelector('[data-stop]')?.addEventListener('click', (e) => { e.target.disabled = true; fetch('api/job/stop?id=' + e.target.dataset.stop, { method: 'POST' }); });
  });
  renderAi(el, data, onApply);
}
