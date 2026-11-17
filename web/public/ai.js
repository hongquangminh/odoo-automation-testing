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
/** Kết quả chạy thử của "AI sửa và chạy thử": mỗi kịch bản một dòng (đạt / còn lỗi + lý do + việc QC cần làm) */
function aiVerifyHtml(v) {
  if (v.skipped) return `<p class="muted">${qcIcon('alert')} Chưa chạy thử được: ${aiEsc(v.skipped)}.</p>`;
  const ic = { pass: 'check', fail: 'x', data: 'alert', unverified: 'alert' };
  const lab = { pass: 'Đạt', fail: 'Còn lỗi', data: 'Thiếu dữ liệu trong Odoo', unverified: 'Chưa chạy thử được' };
  return `<div class="verify"><b>Kết quả chạy thử thật trên ${aiEsc(v.env || '')} (${v.rounds} lượt)</b><ul class="vlist">${v.scenarios.map((s) => `<li class="v-${s.status}">${qcIcon(ic[s.status])} <b>${aiEsc(s.name)}</b>: ${lab[s.status]}${s.status === 'pass' && s.edits ? `, AI đã tự sửa lại ${s.edits} lần${s.fixNote ? ` (${aiEsc(s.fixNote)})` : ''}` : ''}
    ${s.reason ? `<div class="muted">${aiEsc(s.reason)}</div>` : ''}${s.status === 'fail' && s.error ? `<div class="muted">Lỗi khi chạy thật${s.step ? ` ở bước ${aiEsc(s.step)}` : ''}: ${aiEsc(s.error)}</div>` : ''}${s.qcAction ? `<div><b>QC cần làm:</b> ${aiEsc(s.qcAction)}</div>` : ''}</li>`).join('')}</ul></div>`;
}
/** Tiến độ của việc "AI sửa và chạy thử" (d.info do máy chủ cập nhật): lượt hiện tại, từng kịch bản đang chờ/đang chạy/đạt/lỗi */
function aiFixProgressHtml(d, stopping) {
  const i = d.info, ic = { pending: 'hourglass', running: 'play', pass: 'check', fail: 'x', data: 'alert', unverified: 'alert' };
  const until = i.deadline ? ` Tối đa đến ${aiEsc(new Date(i.deadline).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }))}.` : '';
  return `<div class="ai fixrun"><p>${qcIcon('bot')} <b>AI đang sửa và chạy thử kịch bản</b></p><p>${aiEsc(i.text)}</p>
    <ul class="vlist">${i.scenarios.map((s) => `<li class="v-${s.status}">${qcIcon(ic[s.status])} ${aiEsc(s.name)}</li>`).join('')}</ul>
    <p class="muted">Có thể đóng trang, AI vẫn chạy tiếp; kết quả xem lại ở mục <a href="ai-jobs?job=${encodeURIComponent(d.pending)}">Việc AI</a>.${until}</p>
    <button type="button" class="alt" data-stop="${encodeURIComponent(d.pending)}"${stopping ? ' disabled' : ''}>${stopping ? 'Đang dừng…' : 'Dừng'}</button></div>`;
}
function renderAi(el, r, onApply, again, fold) {
  const esc = aiEsc;
  fold = fold && !r.verify; // kết quả chạy thử luôn hiện đủ: QC cần thấy kịch bản nào đạt, kịch bản nào còn lỗi
  // bản AI sửa chưa chạy thử trên file .feature: nút áp dụng sẽ để AI chạy thử rồi mới đưa bản cuối (nút phụ để bỏ qua)
  const canFix = !r.verify && !!onApply && /\.feature$/.test(r.path || '');
  const label = r.verify ? 'Dùng bản đã chạy thử' : canFix ? 'AI sửa tất cả và chạy thử' : onApply?.label || 'AI sửa tất cả';
  const go = (text) => (canFix ? askFix(el, r, text, onApply) : onApply(text, r.verify));
  if (r.errors) { el.innerHTML = `<div class="ai bad">${r.errors.map(esc).join('<br>')}</div>`; return; }
  const icon = { 'lỗi': qcIcon('x'), 'cảnh báo': qcIcon('alert'), 'gợi ý': qcIcon('bulb') };
  // nút áp dụng đặt ngay dưới nhận xét chung (trước danh sách ý kiến có thể rất dài ở file lớn)
  // một nút "AI sửa tất cả" (mặc định nhận hết, chưa lưu, hoàn tác được); chọn từng chỗ chỉ là tuỳ chọn trong phần gập
  const note = canFix ? '<span class="muted">AI sửa xong sẽ tự chạy thử trên môi trường đang chọn, đọc lỗi và sửa tiếp (tối đa 4 lượt) rồi mới đưa bản cuối.</span>' : '';
  const skip = canFix ? ' <button type="button" class="alt skip-run">Chỉ áp dụng, không chạy thử</button>' : '';
  const apply = !onApply || !r.suggestion ? '' : r.changes ? `<p class="ai-apply"><button type="button" class="apply"></button> <button type="button" class="alt pick-all" hidden></button>${skip}<br>${note}</p>`
    : `<p class="ai-apply"><button type="button" class="apply">${qcIcon('sparkles')} ${esc(label)}</button>${skip}<br>${note}</p>`;
  // có góp ý nhưng AI chưa kèm bản sửa: một nút để nhờ AI tự sửa
  const retry = again && !r.suggestion && r.issues.length && !r.fix ? `<p class="ai-apply"><button type="button" class="retry">${qcIcon('bot')} Nhờ AI tự sửa các góp ý này</button></p>` : '';
  const body = r.verify ? `${aiVerifyHtml(r.verify)}${r.suggestion && r.changes ? aiPickHtml(r.changes) : ''}` : `${r.issues.length ? `<ul>${r.issues.map((i) => `<li>${icon[i.level] || ''} ${i.line ? `Dòng ${i.line}: ` : ''}${esc(i.message)}</li>`).join('')}</ul>` : '<p>Không thấy vấn đề.</p>'}
    ${r.suggestion && r.changes ? aiPickHtml(r.changes) : r.suggestion ? `<details><summary>Xem bản AI đề xuất sửa</summary><pre>${esc(r.suggestion)}</pre></details>` : ''}`;
  const head = `<b>${qcIcon('bot')} AI nhận xét${r.file ? ` (${esc(r.file)})` : ''}</b>`;
  // fold: nhận xét dài gập lại, chỉ để lại tiêu đề + nút áp dụng (nút nằm ngoài phần gập)
  el.innerHTML = `<div class="ai">${fold ? `${head}${r.issues.length ? ` <span class="muted">· ${r.issues.length} góp ý</span>` : ''}${apply}${retry}
    <details class="ai-full"><summary>Xem nhận xét đầy đủ</summary><p>${esc(r.summary)}</p>${body}</details>`
    : `${head}: ${esc(r.summary)}${apply}${retry}${body}`}
    <p class="muted">AI chỉ góp ý để tham khảo, có thể sai. Vẫn chạy được bình thường.</p></div>`;
  if (r.changes) {
    const boxes = [...el.querySelectorAll('.pick input')], btn = el.querySelector('.apply'), all = el.querySelector('.pick-all');
    const sync = () => {
      const k = boxes.filter((b) => b.checked).length;
      if (!btn) return;
      btn.disabled = !k;
      btn.innerHTML = `${qcIcon('sparkles')} ${esc(label)} (${k === boxes.length ? `${k} kịch bản` : `${k}/${boxes.length} kịch bản đã chọn`})`;
      all.textContent = k === boxes.length ? 'Bỏ chọn hết' : 'Chọn hết';
      all.hidden = k === boxes.length; // đang nhận hết thì không cần nút này
    };
    boxes.forEach((b) => b.addEventListener('change', sync));
    all?.addEventListener('click', () => { const on = boxes.some((b) => !b.checked); boxes.forEach((b) => { b.checked = on; }); sync(); });
    const picked = () => r.changes.map((c, i) => (c.after !== undefined && boxes.find((b) => +b.dataset.i === i)?.checked ? c.after : c.before)).join('');
    btn?.addEventListener('click', () => go(picked()));
    el.querySelector('.skip-run')?.addEventListener('click', () => onApply(picked()));
    sync();
  } else {
    el.querySelector('.apply')?.addEventListener('click', () => go(r.suggestion));
    el.querySelector('.skip-run')?.addEventListener('click', () => onApply(r.suggestion));
  }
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
/** Khung kết quả có thể được dùng lại (kiểm tra file khác, kiểm tra lại) khi lần trước còn đang chờ: mỗi lần dùng nhận số lượt mới, kết quả của lượt cũ đến trễ thì bỏ, không ghi đè kết quả mới */
const aiClaim = (el) => (el.aiSeq = (el.aiSeq || 0) + 1);
/** Chờ việc AI xong và hiện tiến độ (có nút Dừng cho việc nhiều phần) */
const aiStopping = new Set(); // việc đã bấm Dừng: nút giữ trạng thái "Đang dừng…" qua các lần vẽ lại
const aiWait = (el, url, opts, seq = el.aiSeq) => pollAi(url, opts, (d) => {
  if (el.aiSeq !== seq) return;
  if (d.info) { el.innerHTML = aiFixProgressHtml(d, aiStopping.has(d.pending)); } else el.innerHTML = `<div class="ai">${qcIcon('bot')} AI đang đọc kịch bản${d.total > 1 ? `, đã xong ${d.done}/${d.total} phần` : ''}… Có thể đóng trang, kết quả xem lại ở mục <a href="ai-jobs?job=${encodeURIComponent(d.pending)}">Việc AI</a>.
    ${d.total > 1 ? `<button type="button" class="alt" data-stop="${encodeURIComponent(d.pending)}">Dừng</button>` : ''}</div>`;
  el.querySelector('[data-stop]')?.addEventListener('click', async (e) => {
    const btn = e.target;
    btn.disabled = true; btn.textContent = 'Đang dừng…'; aiStopping.add(d.pending);
    const r = await fetch('api/job/stop?id=' + btn.dataset.stop, { method: 'POST' }).then((x) => x.json()).catch(() => ({ errors: ['Không kết nối được máy chủ'] }));
    if (!r.errors) return;
    aiStopping.delete(d.pending);
    btn.disabled = false; btn.textContent = 'Dừng';
    el.insertAdjacentHTML('beforeend', `<p class="err">${aiEsc(r.errors.join(' '))}</p>`);
  });
});
async function askAi(el, url, body, onApply) {
  const seq = aiClaim(el);
  el.innerHTML = `<div class="ai">${qcIcon('bot')} AI đang đọc kịch bản…</div>`;
  aiReveal(el);
  const data = await aiWait(el, url, { method: 'POST', body }, seq);
  if (el.aiSeq !== seq) return;
  renderAi(el, data, onApply, () => askAi(el, url + '&fix=1', body, onApply));
  aiReveal(el);
}
/** "AI sửa tất cả": gửi bản AI đề xuất (text) để máy chủ sửa và chạy thử đến khi ổn; kết quả hiện lại ở khung này với nút "Dùng bản đã chạy thử" */
async function askFix(el, r, text, onApply) {
  const seq = aiClaim(el);
  el.innerHTML = `<div class="ai">${qcIcon('bot')} Đang bắt đầu sửa và chạy thử…</div>`;
  aiReveal(el);
  const original = r.changes ? r.changes.map((c) => c.before).join('') : '';
  const data = await aiWait(el, 'api/ai/fix?path=' + encodeURIComponent(r.path), { method: 'POST', body: JSON.stringify({ original, text }) }, seq);
  if (el.aiSeq !== seq) return;
  renderAi(el, { ...data, path: r.path }, onApply);
  aiReveal(el);
}
/**
 * Mở lại trang thì hiện kết quả AI kiểm tra gần nhất (còn trong 14 ngày) của file path, path rỗng = gần nhất của cả dự án; việc còn đang chạy thì chờ tiếp.
 * mkApply(path) trả hàm áp dụng cho file đó (hoặc undefined nếu không áp dụng được). Không làm gì nếu chưa có kết quả hoặc QC đã bấm kiểm tra lần mới.
 */
async function aiRestore(el, path, mkApply) {
  let d;
  const seq = aiClaim(el);
  try { d = await (await fetch('api/ai/last' + (path ? '?path=' + encodeURIComponent(path) : ''))).json(); } catch { return; }
  const j = d.job;
  if (!j || el.aiSeq !== seq || el.innerHTML.trim()) return;
  const apply = mkApply(j.path), again = () => askAi(el, 'api/ai?path=' + encodeURIComponent(j.path) + '&fix=1', '', apply);
  if (j.status === 'running') {
    el.innerHTML = `<div class="ai">${qcIcon('bot')} AI đang đọc kịch bản…</div>`;
    const r = await aiWait(el, 'api/job?id=' + encodeURIComponent(j.id), {}, seq);
    if (el.aiSeq === seq) { renderAi(el, { path: j.path, ...r }, apply, again); aiReveal(el); }
    return;
  }
  const hideKey = 'qc-ai-hidden:' + j.id;
  try { if (localStorage.getItem(hideKey)) return; } catch { /* không có localStorage thì vẫn hiện */ }
  const when = aiEsc(new Date(j.startedAt).toLocaleString('vi-VN'));
  const hide = () => { el.innerHTML = ''; try { localStorage.setItem(hideKey, '1'); } catch { /* bỏ qua */ } };
  if (j.applied) { // hết việc cần làm: một dòng gọn, mở chi tiết khi cần
    const line = () => {
      el.innerHTML = `<div class="ai ai-done">${qcIcon('check')} <span>Kết quả AI kiểm tra lúc ${when} đã áp dụng hết.</span> <button type="button" class="alt" data-act="more">Xem chi tiết</button> <button type="button" class="alt" data-act="hide">Ẩn</button></div>`;
      el.querySelector('[data-act=more]').onclick = () => { renderAi(el, d.result, undefined, again); el.querySelector('.ai').insertAdjacentHTML('afterbegin', '<p><button type="button" class="alt" data-act="less">Thu gọn</button> <button type="button" class="alt" data-act="hide">Ẩn</button></p>'); el.querySelector('[data-act=less]').onclick = line; el.querySelector('[data-act=hide]').onclick = hide; };
      el.querySelector('[data-act=hide]').onclick = hide;
    };
    line();
    return;
  }
  renderAi(el, { path: j.path, ...d.result }, apply, again, true);
  const note = j.stale ? 'Kịch bản đã đổi sau lần kiểm tra này, kết quả có thể đã cũ. Cần chắc thì bấm AI kiểm tra lại.' : '';
  el.querySelector('.ai')?.insertAdjacentHTML('afterbegin', `<p class="muted ai-when">Kết quả AI kiểm tra gần nhất, lúc ${when} (lưu 14 ngày). ${j.stale ? qcIcon('alert') + ' ' : ''}${aiEsc(note)} <button type="button" class="link" data-act="hide">Ẩn</button></p>`);
  el.querySelector('[data-act=hide]').onclick = hide;
  aiReveal(el); // ở trình soạn thảo khung nằm dưới ô soạn dài, cuộn tới để QC thấy ngay
}
