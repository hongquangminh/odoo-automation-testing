// Hiển thị kết quả "AI kiểm tra" (dùng chung cho trang chính và trang soạn Gherkin)
const aiEsc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** So từng dòng hai đoạn kịch bản: dòng bị bỏ gạch đỏ, dòng AI thêm tô xanh */
function aiDiff(a, b) {
  const x = a.trimEnd().split('\n'), y = b.trimEnd().split('\n');
  const t = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = [];
  for (let i = 0, j = 0; i < x.length || j < y.length;) {
    if (i < x.length && j < y.length && x[i] === y[j]) out.push(`<div>  ${aiEsc(x[i++])}</div>`), j++;
    else if (i < x.length && (j === y.length || t[i + 1][j] >= t[i][j + 1])) out.push(`<div class="del">- ${aiEsc(x[i++])}</div>`);
    else out.push(`<div class="add">+ ${aiEsc(y[j++])}</div>`);
  }
  return out.join('');
}
/** Phần "duyệt từng chỗ sửa": mỗi kịch bản AI sửa là một ô tick (mặc định nhận hết) kèm so sánh trước/sau. */
function aiPickHtml(changes) {
  const name = (b) => /^\s*(?:Khung )?kịch bản[^:]*:\s*(.*)$/mi.exec(b)?.[1] || 'Kịch bản không tên';
  const n = changes.filter((c) => c.after !== undefined).length;
  return `<details><summary>Tuỳ chọn: xem và bỏ bớt chỗ AI sửa (${n} kịch bản)</summary>
    ${changes.map((c, i) => c.after === undefined ? '' : `<details class="pick"><summary><label><input type="checkbox" data-i="${i}" checked> ${i === 0 ? 'Phần đầu file (Tính năng, Bối cảnh)' : aiEsc(name(c.before))}</label></summary><div class="diff">${aiDiff(c.before, c.after)}</div></details>`).join('')}</details>`;
}
/** Tên các kịch bản khác nhau giữa hai bản (null nếu số kịch bản khác nhau, không so từng kịch bản được); dùng để tóm tắt "AI đã sửa gì" */
function aiChangedScenarios(a, b) {
  const split = (t) => {
    const l = t.split('\n'), starts = [];
    l.forEach((x, i) => { if (/^\s*(Khung )?kịch bản/i.test(x)) { let k = i; while (k > 0 && /^\s*[@#]/.test(l[k - 1])) k--; starts.push(k); } });
    return starts.map((x, i) => l.slice(x, starts[i + 1] ?? l.length).join('\n'));
  };
  const x = split(a), y = split(b);
  if (x.length !== y.length) return null;
  const name = (blk) => /^\s*(?:Khung )?kịch bản[^:]*:\s*(.*)$/mi.exec(blk)?.[1] || 'Kịch bản không tên';
  return y.flatMap((blk, i) => (blk.trim() === x[i].trim() ? [] : [name(blk)]));
}
function renderAi(el, r, onApply, again) {
  const esc = aiEsc;
  if (r.errors) { el.innerHTML = `<div class="ai bad">${r.errors.map(esc).join('<br>')}</div>`; return; }
  const icon = { 'lỗi': '✘', 'cảnh báo': '⚠', 'gợi ý': '💡' };
  // nút áp dụng đặt ngay dưới nhận xét chung (trước danh sách ý kiến có thể rất dài ở file lớn)
  // một nút "AI sửa tất cả" (mặc định nhận hết, chưa lưu, hoàn tác được); chọn từng chỗ chỉ là tuỳ chọn trong phần gập
  const apply = !onApply || !r.suggestion ? '' : r.changes ? '<p class="ai-apply"><button type="button" class="apply"></button> <button type="button" class="alt pick-all" hidden></button></p>'
    : `<p class="ai-apply"><button type="button" class="apply">${esc(onApply.label || '✨ AI sửa tất cả')}</button></p>`;
  // có góp ý nhưng AI chưa kèm bản sửa: một nút để nhờ AI tự sửa
  const retry = again && !r.suggestion && r.issues.length && !r.fix ? '<p class="ai-apply"><button type="button" class="retry">🤖 Nhờ AI tự sửa các góp ý này</button></p>' : '';
  el.innerHTML = `<div class="ai"><b>🤖 AI nhận xét${r.file ? ` (${esc(r.file)})` : ''}:</b> ${esc(r.summary)}
    ${apply}${retry}
    ${r.issues.length ? `<ul>${r.issues.map((i) => `<li>${icon[i.level] || ''} ${i.line ? `Dòng ${i.line}: ` : ''}${esc(i.message)}</li>`).join('')}</ul>` : '<p>Không thấy vấn đề.</p>'}
    ${r.suggestion && r.changes ? aiPickHtml(r.changes) : r.suggestion ? `<details><summary>Xem bản AI đề xuất sửa</summary><pre>${esc(r.suggestion)}</pre></details>` : ''}
    <p class="muted">AI chỉ góp ý để tham khảo, có thể sai. Vẫn chạy được bình thường.</p></div>`;
  if (r.changes) {
    const boxes = [...el.querySelectorAll('.pick input')], btn = el.querySelector('.apply'), all = el.querySelector('.pick-all');
    const sync = () => {
      const k = boxes.filter((b) => b.checked).length;
      if (!btn) return;
      btn.disabled = !k;
      btn.textContent = `${onApply.label || '✨ AI sửa tất cả'} (${k === boxes.length ? `${k} kịch bản` : `${k}/${boxes.length} kịch bản đã chọn`})`;
      all.textContent = k === boxes.length ? 'Bỏ chọn hết' : 'Chọn hết';
      all.hidden = k === boxes.length; // đang nhận hết thì không cần nút này
    };
    boxes.forEach((b) => b.addEventListener('change', sync));
    all?.addEventListener('click', () => { const on = boxes.some((b) => !b.checked); boxes.forEach((b) => { b.checked = on; }); sync(); });
    btn?.addEventListener('click', () => onApply(r.changes.map((c, i) => (c.after !== undefined && boxes.find((b) => +b.dataset.i === i)?.checked ? c.after : c.before)).join('')));
    sync();
  } else el.querySelector('.apply')?.addEventListener('click', () => onApply(r.suggestion));
  el.querySelector('.retry')?.addEventListener('click', again);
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
/** Khung kết quả nằm đầu trang còn nút bấm ở cuối danh sách: cuộn tới khung nếu nó đang ngoài màn hình để QC thấy tiến độ và kết quả */
const aiReveal = (el) => { el.style.scrollMarginTop = '80px'; const t = el.getBoundingClientRect().top; if (t < 0 || t > innerHeight * 0.6) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
async function askAi(el, url, body, onApply) {
  el.innerHTML = '<div class="ai">🤖 AI đang đọc kịch bản…</div>';
  aiReveal(el);
  const data = await pollAi(url, { method: 'POST', body }, (d) => {
    el.innerHTML = `<div class="ai">🤖 AI đang đọc kịch bản${d.total > 1 ? `, đã xong ${d.done}/${d.total} phần` : ''}… Có thể đóng trang, kết quả xem lại ở mục <a href="ai-jobs?job=${encodeURIComponent(d.pending)}">Việc AI</a>.
      ${d.total > 1 ? `<button type="button" class="alt" data-stop="${encodeURIComponent(d.pending)}">Dừng</button>` : ''}</div>`;
    el.querySelector('[data-stop]')?.addEventListener('click', (e) => { e.target.disabled = true; fetch('api/job/stop?id=' + e.target.dataset.stop, { method: 'POST' }); });
  });
  renderAi(el, data, onApply, () => askAi(el, url + '&fix=1', body, onApply));
  aiReveal(el);
}
