// "AI kiểm tra": gửi kịch bản (dạng Gherkin) cho Claude để góp ý trước khi chạy. Chỉ để tham khảo, QC vẫn chạy được.
// Nhà cung cấp, API key và model lấy từ trang Cấu hình (mặc định ANTHROPIC_API_KEY / AI_MODEL trong .env); không có key thì tính năng tự tắt.
import Anthropic from '@anthropic-ai/sdk';
import { readFileSync } from 'node:fs';
import { checkFeature } from '../../scripts/check-feature.mjs';
import { isRedirect, redirectError } from './net-guard.mjs';
import { logUsage } from './ai-usage.mjs';
import { safeMsg } from './safe-error.mjs';

export const DEFAULT_MODEL = 'claude-opus-5-5';
/** Model Claude đời mới: có fallbacks/effort và trả lời cắt được ở trần cao */
export const isModernModel = (model) => /^claude-(opus-5|fable-5-[12]|sonnet-5-5)/.test(model);
const keywords = readFileSync(new URL('../../src/bdd/keywords.json', import.meta.url), 'utf8');

/** Phần mô tả cách bộ máy chạy, dùng chung cho AI kiểm tra và AI sinh kịch bản */
export const ENGINE = `Bộ máy chỉ hiểu đúng các bước sau (tên hành động → mẫu câu, {string} là chữ trong dấu ""):
${keywords}
Ví dụ đúng cho từng bước (bỏ tiền tố Biết/Khi/Thì/Và):
- mở menu "Sales > Orders > Quotations"
- bấm nút "New"
- nhập "Customer" là "Azure Interior"
- thêm dòng sản phẩm "Office Chair" số lượng "3"
- sửa dòng "Office Chair > Quantity" là "5"   (đích luôn dạng "chữ trên dòng > tên cột")
- lưu
- kiểm tra trạng thái là "Quotation"
- kiểm tra trường "Customer" là "Azure Interior"
- kiểm tra dòng "Office Chair > Quantity" là "3"   (KHÔNG được bỏ phần "> tên cột")
- kiểm tra thấy chữ "Sales Order"
Cách bộ máy chạy:
- "mở menu" nhận đường dẫn "App > Mục > Menu" theo chữ hiển thị trên thanh menu Odoo.
- "bấm nút", "nhập", "kiểm tra trường" tìm theo chữ hiển thị trên màn hình. Tài khoản QC dùng giao diện tiếng Anh, nên nhãn phải là tiếng Anh như trên Odoo (vd "Customer", "Confirm", "Sales Order"), không phải tên kỹ thuật như partner_id.
- "nhập" với field liên kết (many2one) sẽ chọn gợi ý khớp; dữ liệu phải có sẵn trong Odoo.
- "kiểm tra trạng thái" đọc thanh trạng thái (statusbar) của form, vd "Quotation", "Sales Order".
- Nếu có danh sách "Nhãn thật đọc từ Odoo" kèm theo, dùng nó để kiểm tra menu/ô/nút/trạng thái; nhãn ngoài danh sách có thể vẫn đúng nếu nằm trong cửa sổ bật lên.
- Mỗi Kịch bản chạy độc lập từ đầu (đã đăng nhập), nên phải tự mở menu trước khi thao tác.
- Bộ máy tự làm ngầm, không cần thêm bước: "lưu" tự chờ tới khi lưu xong (bấm lại nếu Odoo bỏ qua lần bấm); "đóng quầy" tự chờ tới khi quầy đóng xong; "bấm nút" bấm được cả nút trong cửa sổ bật lên.
- Sau "Cancel" (phiếu, đơn, lệnh sản xuất), "Produce All" hay "Create Invoice" Odoo mở hộp thoại; các bước "bấm nút" ngay sau đó ("Confirm", "Ok", "Create Draft"...) là nút trong hộp thoại đó, đây là bình thường, không phải bấm nhầm hay bấm thừa.
- Trong cửa sổ "Create Invoice" của đơn bán hàng, nút "Create Draft" mở luôn hóa đơn nháp, nên "kiểm tra trạng thái là \"Draft\"" ngay sau đó đọc trạng thái của hóa đơn (không phải của đơn bán hàng).
- "bấm nút \"List View\"" chuyển màn hình CRM Pipeline từ dạng thẻ sang danh sách để "New" mở form đầy đủ; đừng gợi ý bỏ.`;

const SYSTEM = `Bạn là QC lead kiểm tra kịch bản test tự động Odoo 19 do QC (không biết code) viết bằng Gherkin tiếng Việt.
Mỗi dòng bước bắt đầu bằng một từ nối Gherkin: Biết / Khi / Thì / Và (hoặc *). Từ nối chỉ là tiền tố, KHÔNG thuộc về bước, nên "Biết mở menu ..." và "Và mở menu ..." đều hợp lệ; tuyệt đối không coi tiền tố là lỗi.
Hệ thống đã tự kiểm tra cú pháp từng dòng bằng máy trước khi gửi cho bạn (kết quả ở cuối tin nhắn). Đừng nhắc lại lỗi cú pháp, chỉ đánh giá ý nghĩa nghiệp vụ, nhãn Odoo, thứ tự và độ đầy đủ.
${ENGINE}
Hãy kiểm tra: bước bộ máy không hiểu; nhãn/menu/nút có vẻ sai hoặc không có trên Odoo 19; thứ tự sai logic nghiệp vụ (vd xác nhận trước khi thêm dòng, quên lưu); thiếu bước kiểm tra kết quả ở cuối.
Hệ thống cũng đã kiểm tra bằng máy trên Odoo thật xem menu, nút, ô, trạng thái, tên khách/nhà cung cấp/sản phẩm có tồn tại không (kết quả ở cuối tin nhắn). Nhãn nào máy không báo thiếu thì CÓ trên Odoo: tuyệt đối không nói menu/nút/ô/dữ liệu "không tồn tại" hay "không có trên Odoo 19", và không bịa tên menu/nút khác để thay. Máy chỉ đọc nhãn của form mở từ menu đầu tiên, nên nút/trạng thái xuất hiện SAU khi bấm một nút mở hộp thoại hoặc chuyển sang màn hình khác (phiếu nhận hàng, hóa đơn...) bị báo thiếu là bình thường, không phải lỗi.
Dữ liệu mẫu (tên khách, sản phẩm...) sẽ được thay bằng dữ liệu thật của từng môi trường và máy đã kiểm tra tồn tại, nên KHÔNG nhắc chuyện "dữ liệu cứng", "phải có sẵn", "dễ trùng lặp" hay "nên dọn dữ liệu" (bộ máy không có bước xóa).
Trả lời bằng tiếng Việt ngắn gọn, dễ hiểu với người không biết code. Chỉ nêu vấn đề có bằng chứng; không chắc thì không nêu. Mức "lỗi" chỉ dùng khi chắc chắn bước sẽ làm test hỏng (ví dụ cú pháp sai, máy báo thiếu). Mức "gợi ý" tối đa 2 ý và chỉ khi bổ sung một việc chưa được kiểm tra; đừng gợi ý kiểm tra điều bộ máy đã tự làm. Kịch bản tốt thì để danh sách trống.
"suggestion" là toàn bộ kịch bản đã sửa (Gherkin, chỉ dùng các bước ở trên, giữ nguyên menu/nút/dữ liệu đang có trừ khi máy báo thiếu, không xóa bước nào đang đúng), hoặc chuỗi rỗng nếu không có lỗi hay cảnh báo thật cần sửa.`;

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Nhận xét chung 1-2 câu' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          line: { type: 'integer', description: 'Số dòng trong kịch bản, 0 nếu nói chung' },
          level: { type: 'string', enum: ['lỗi', 'cảnh báo', 'gợi ý'] },
          message: { type: 'string' },
        },
        required: ['line', 'level', 'message'],
        additionalProperties: false,
      },
    },
    suggestion: { type: 'string' },
  },
  required: ['summary', 'issues', 'suggestion'],
  additionalProperties: false,
};

/** Nhà cung cấp AI. Gemini và "OpenAI-compatible" (OpenRouter, Ollama, gateway nội bộ...) dùng chung chuẩn API của OpenAI. */
export const PROVIDERS = {
  anthropic: { name: 'Anthropic (Claude)' },
  openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  gemini: { name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  custom: { name: 'OpenAI-compatible (nhập địa chỉ)' },
};
export const aiReady = (ai) => !!(ai.apiKey || (ai.provider === 'custom' && ai.baseUrl));
const baseOf = ({ provider, baseUrl }) => (PROVIDERS[provider]?.baseUrl || baseUrl || '').replace(/\/$/, '');

/**
 * Đích AI thực sự được gọi với cấu hình đã chuẩn hoá: provider lạ là lỗi (không có endpoint cố định nên baseUrl sẽ được dùng tuỳ ý),
 * `base` là địa chỉ sẽ fetch (endpoint cố định của provider, hoặc baseUrl của custom). Dùng chung cho route lưu/thử và lúc chạy để hai bên không lệch nhau.
 * @returns {{ provider: string, base: string } | { error: string }}
 */
export function aiTarget(ai) {
  const provider = String(ai?.provider ?? '').trim();
  const baseUrl = String(ai?.baseUrl ?? '').trim();
  if (!Object.hasOwn(PROVIDERS, provider)) return { error: `Nhà cung cấp AI "${provider || '(trống)'}" không hợp lệ, chọn lại trong Cấu hình dự án` };
  return { provider, base: baseOf({ provider, baseUrl }) };
}

async function openaiFetch(ai, path, body, signal) {
  const base = baseOf(ai);
  const r = await fetch(base + path, {
    method: body ? 'POST' : 'GET', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(300_000)]) : AbortSignal.timeout(300_000),
    headers: { 'content-type': 'application/json', ...(ai.apiKey && { authorization: `Bearer ${ai.apiKey}` }) },
    // stream:true để dữ liệu chảy liên tục: gateway sau Cloudflare mà im lặng quá 100 giây sẽ bị 524; sseToJson ghép lại thành 1 trả lời
    body: body && JSON.stringify({ ...body, stream: true }),
    redirect: 'manual', // không đi theo redirect: địa chỉ công khai có thể bị bẻ sang máy nội bộ, kèm cả prompt
  });
  if (isRedirect(r)) throw redirectError(r, base, 'API AI');
  const text = await r.text();
  let d;
  try { d = JSON.parse(text); } catch { d = sseToJson(text); }
  if (!r.ok) throw Object.assign(new Error(d.error?.message || d[0]?.error?.message || `HTTP ${r.status}`), { status: r.status });
  return d;
}

/** Trả lời dạng SSE ("data: {...}"): ghép các đoạn delta lại thành 1 trả lời */
function sseToJson(text) {
  const parts = [...text.matchAll(/^data: (\{.*\})\s*$/gm)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } }).filter(Boolean);
  if (!parts.length) return {};
  const err = parts.find((p) => p.error);
  return err || { choices: [{ message: { content: parts.map((p) => p.choices?.[0]?.delta?.content ?? '').join('') } }] };
}

/** Kiểm tra kết nối bằng cách lấy danh sách model */
export async function listModels(ai) {
  if (ai.provider === 'anthropic') {
    const ids = [];
    for await (const m of new Anthropic({ apiKey: ai.apiKey }).models.list()) ids.push(m.id);
    return ids;
  }
  if (!baseOf(ai)) throw new Error('Chưa nhập địa chỉ API');
  const d = await openaiFetch(ai, '/models');
  return (d.data || d.models || []).map((m) => String(m.id || m.name).replace(/^models\//, '')).sort();
}

const dropped = (r, message) => ({ ...r, suggestion: '', issues: [...r.issues, { line: 0, level: 'gợi ý', message }] });
/** Bỏ tiền tố "file (dòng): " để so cảnh báo của hai bản kịch bản dù số dòng lệch nhau */
export const bare = (w) => w.replace(/^.*?(?:\(\d+\)|"): /, '');

/**
 * @param {{ hint?: string, warnings?: string[], verify?: (feature: string) => Promise<string[]> }} labels
 *   hint = nhãn thật của Odoo; warnings = cảnh báo nhãn của bản gốc (labelWarnings); verify = kiểm tra bản đề xuất bằng labelWarnings
 * @returns {Promise<{summary: string, issues: {line: number, level: string, message: string}[], suggestion: string}>}
 */
export async function aiReview(featureText, name, ai, { hint = '', warnings, verify, fix = false, signal } = {}) {
  const r = await askModel(featureText, name, ai, hint, warnings, fix, signal);
  if (!r.suggestion) return r;
  // bản đề xuất sai cú pháp hoặc đưa vào menu/nút/dữ liệu mà Odoo thật không có (AI hay bịa) thì bỏ phần sửa hỏng, tránh QC áp dụng rồi không chạy được;
  // chỉ so phần mới so với bản gốc vì nút trong cửa sổ bật lên luôn bị báo thiếu
  const syntax = checkFeature(r.suggestion, name);
  let added = [];
  if (verify) {
    const [orig, next] = await Promise.all([warnings ?? verify(featureText), verify(r.suggestion)]);
    const known = new Set(orig.map(bare));
    added = next.filter((w) => !/^Không kiểm tra được/.test(w) && !known.has(bare(w)));
  }
  if (!syntax.length && !added.length) return r;
  const why = syntax.length ? 'sai cú pháp' : `dùng nhãn không thấy trên Odoo (${added.map(bare).join('; ')})`;
  const all = dropped(r, `AI có đề xuất bản sửa nhưng bản đó ${why} nên hệ thống đã bỏ.${syntax.length ? ' Bấm AI kiểm tra lần nữa hoặc tự sửa theo góp ý.' : ''}`);
  const kept = salvage(featureText, r.suggestion, [...syntax, ...added]);
  if (kept && !kept.reverted) return r; // mọi lỗi nằm ở kịch bản AI không đụng tới: lỗi sẵn có của bản gốc
  if (!kept || kept.text.trim() === featureText.trim()) return all;
  // vẫn còn kịch bản sửa tốt: giữ, chỉ báo những kịch bản bị bỏ
  return { ...r, suggestion: kept.text, issues: [...r.issues, { line: 0, level: 'gợi ý', message: `AI cũng đề xuất sửa ${kept.reverted} kịch bản khác nhưng bản đó ${why} nên hệ thống bỏ riêng phần đó, các chỗ sửa còn lại vẫn giữ.` }] };
}

/** Ép AI trả bản đã sửa thay vì chỉ nhận xét: khi máy đã thấy lỗi/cảnh báo, hoặc QC bấm "Nhờ AI sửa" */
const FIX = '\n\nCHẾ ĐỘ SỬA: QC muốn AI tự sửa luôn. "suggestion" BẮT BUỘC là toàn bộ kịch bản đã sửa mọi lỗi, cảnh báo và gợi ý ở trên mà sửa được bằng các bước hợp lệ (đúng cú pháp, nhãn có trên Odoo, giữ nguyên các kịch bản không cần sửa). Chỉ để trống khi thật sự không sửa được gì, và nói rõ lý do trong "summary".';
async function askModel(featureText, name, ai, hint, warnings, fix, signal) {
  const numbered = featureText.split('\n').map((l, i) => `${String(i + 1).padStart(3)}| ${l}`).join('\n');
  const local = checkFeature(featureText, name);
  const list = (a, ok) => (a.length ? '\n' + a.join('\n') : ok);
  const odoo = !warnings ? 'chưa kiểm tra được, không kết luận gì về nhãn và dữ liệu'
    : warnings.some((w) => /^Không kiểm tra được/.test(w)) ? `chưa kiểm tra được (${warnings[0]}), không kết luận gì về nhãn và dữ liệu`
    : list(warnings, 'mọi menu, nút, ô, trạng thái và tên khách/nhà cung cấp/sản phẩm đều có trên Odoo');
  const user = `File: ${name}\n\n${numbered}${hint && `\n\n${hint}`}\n\nKết quả kiểm tra cú pháp bằng máy: ${list(local, 'tất cả các dòng đều hợp lệ')}\n\nKết quả kiểm tra nhãn và dữ liệu trên Odoo thật bằng máy: ${odoo}${fix || local.length || warnings?.some((w) => !/^Không kiểm tra được/.test(w)) ? FIX : ''}`; // máy đã thấy lỗi/cảnh báo thì luôn yêu cầu AI kèm bản sửa
  return parseJson(await complete(ai, SYSTEM, SCHEMA, user, signal));
}

/** Gọi model của nhà cung cấp đã cấu hình, ép trả JSON theo schema; trả về nội dung thô để từng tính năng tự đọc */
export async function complete(ai, system, schema, user, signal) {
  try { return await completeOnce(ai, system, schema, user, signal); } catch (e) {
    if (signal?.aborted) throw new Error('Đã dừng theo yêu cầu'); // bấm Dừng thì không báo lỗi mạng khó hiểu
    throw e;
  }
}
async function completeOnce(ai, system, schema, user, signal) {
  if (!ai.model && ai.provider !== 'anthropic') throw new Error('Admin chưa chọn model trong trang Cấu hình');
  if (ai.provider !== 'anthropic') {
    // gateway/model không ép được json_schema thường trả văn xuôi, nên luôn nhắc định dạng ngay trong prompt
    const req = { model: ai.model, messages: [{ role: 'system', content: `${system}\n\nChỉ trả về một object JSON đúng schema này, không thêm chữ nào khác: ${JSON.stringify(schema)}` }, { role: 'user', content: user }] };
    let d;
    try {
      d = await openaiFetch(ai, '/chat/completions', { ...req, response_format: { type: 'json_schema', json_schema: { name: 'result', schema, strict: true } } }, signal);
    } catch (e) {
      // shortcut: một số server tương thích không hỗ trợ json_schema; gửi lại, chỉ dựa vào yêu cầu trong prompt
      if (e.status !== 400) throw e;
      d = await openaiFetch(ai, '/chat/completions', req, signal);
    }
    return d.choices?.[0]?.message?.content;
  }
  const model = ai.model || DEFAULT_MODEL;
  // fallbacks/effort chỉ có ở các model Claude đời mới (Opus 5/5.5, Sonnet 5.5, Fable 5.1/5.2)
  const modern = isModernModel(model);
  // stream để trần 64k không bị giới hạn 10 phút của gọi không streaming; phần suy nghĩ ăn vào trần nên 16k dễ cụt
  const t0 = Date.now();
  const stream = new Anthropic({ apiKey: ai.apiKey }).beta.messages.stream({
    model,
    max_tokens: 64000,
    ...(modern && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
    system,
    output_config: { ...(modern && { effort: 'medium' }), format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content: user }],
  }, { signal });
  const response = await stream.finalMessage();
  logUsage('complete', model, response.usage, t0);
  if (response.stop_reason === 'refusal') throw new Error('AI từ chối xử lý nội dung này');
  if (response.stop_reason === 'max_tokens') throw new Error('Nội dung quá dài để AI xử lý một lần, hãy tách thành nhiều file');
  return response.content.find((b) => b.type === 'text')?.text;
}

/** Chấp nhận trả lời có rào ```json, chữ dẫn trước/sau, content dạng mảng, thiếu "issues"; thử từng object JSON cho đến khi có cái dùng được */
function parseJson(raw) {
  const text = (Array.isArray(raw) ? raw.map((p) => p?.text ?? '').join('') : String(raw ?? '')).replace(/```(?:json)?/gi, '');
  for (let i = text.indexOf('{'); i !== -1; i = text.indexOf('{', i + 1)) {
    for (let j = text.lastIndexOf('}'); j > i; j = text.lastIndexOf('}', j - 1)) {
      let r;
      try { r = JSON.parse(text.slice(i, j + 1)); } catch { continue; }
      if (r && (typeof r.summary === 'string' || Array.isArray(r.issues))) {
        // câu trả lời bị cắt giữa chừng có thể để lại ý không có nội dung
        const issues = (Array.isArray(r.issues) ? r.issues : []).map((x) => ({ line: Number(x?.line) || 0, level: x?.level || 'gợi ý', message: String(x?.message ?? x).trim() })).filter((x) => x.message);
        return { summary: r.summary || '', issues, suggestion: typeof r.suggestion === 'string' ? r.suggestion : '' };
      }
    }
  }
  console.error('AI trả lời không đọc được JSON, nội dung gốc:', JSON.stringify(raw));
  // shortcut: không có JSON thì hiện nguyên văn AI trả lời làm nhận xét chung; nâng cấp khi cần tách ý
  if (text.trim()) return { summary: text.trim().slice(0, 2000), issues: [], suggestion: '' };
  throw new Error('AI không trả về nội dung nào, thử lại hoặc đổi model (model dạng "reasoning" có thể cần nhiều token hơn)');
}

const PART_CHARS = 20_000;
const PART_SCENARIOS = 15;

/**
 * Kịch bản dài (file sinh từ Excel hàng trăm test case) vượt giới hạn một lần gọi AI: cắt theo kịch bản, mỗi phần kèm phần đầu file (Tính năng/Bối cảnh).
 * @returns {{text: string, head: number, start: number}[]} head = số dòng phần đầu, start = dòng (từ 0) của phần trong file gốc; file ngắn thì 1 phần nguyên
 */
/** Số dòng (từ 0) bắt đầu mỗi kịch bản: dòng "Kịch bản:" kèm các dòng tag/ghi chú ngay phía trên */
const scenarioStarts = (lines) => {
  const starts = [];
  lines.forEach((l, i) => {
    if (!/^\s*(Khung )?kịch bản/i.test(l)) return;
    let s = i;
    while (s > 0 && /^\s*[@#]/.test(lines[s - 1])) s--;
    starts.push(s);
  });
  return starts;
};

/**
 * Chia bản gốc và bản đề xuất thành "phần đầu file" + từng kịch bản (nối lại bằng chuỗi rỗng ra đúng văn bản) để QC nhận/bỏ từng chỗ AI sửa.
 * Chỉ làm được khi hai bản có cùng số kịch bản; không có chỗ nào khác nhau hoặc khác số kịch bản thì trả undefined (giao diện quay về "dùng cả bản").
 * @returns {{before: string, after?: string}[] | undefined} phần tử 0 là phần đầu file; after chỉ có ở chỗ AI sửa
 */
export function diffScenarios(original, suggestion) {
  const a = scenarioBlocks(original), b = scenarioBlocks(suggestion);
  if (!a || !b || a.length !== b.length) return undefined;
  const items = a.map((before, i) => (b[i] === before ? { before } : { before, after: b[i] }));
  return items.some((x) => x.after !== undefined) ? items : undefined;
}

/** Phần đầu file + từng kịch bản (nối lại bằng chuỗi rỗng ra đúng văn bản); null nếu không có kịch bản nào */
export function scenarioBlocks(text) {
  const l = text.split('\n'), s = scenarioStarts(l);
  if (!s.length) return null;
  const cut = [...s, l.length];
  const head = s[0] ? l.slice(0, s[0]).join('\n') + '\n' : '';
  return [head, ...s.map((x, i) => l.slice(x, cut[i + 1]).join('\n') + (cut[i + 1] < l.length ? '\n' : ''))];
}

/**
 * Giữ phần AI sửa tốt, bỏ phần sửa hỏng: kịch bản đề xuất có dòng bị báo lỗi (`problems` dạng "file (dòng): ...") quay về bản gốc, các kịch bản khác vẫn nhận.
 * Lỗi không có số dòng, hoặc bản đề xuất khác số kịch bản với bản gốc, thì không quy về từng kịch bản được: trả undefined (bỏ cả bản).
 * Lỗi rơi vào kịch bản AI không đụng tới là lỗi sẵn có của bản gốc, bỏ qua.
 * @returns {{ text: string, reverted: number } | undefined}
 */
export function salvage(original, suggestion, problems) {
  const a = scenarioBlocks(original), b = scenarioBlocks(suggestion);
  if (!a || !b || a.length !== b.length) return undefined;
  const lines = problems.map((p) => +/\((\d+)\)/.exec(p)?.[1]);
  if (lines.some((n) => !n)) return undefined;
  const bad = new Set();
  let from = 0;
  b.forEach((blk, i) => {
    const to = from + blk.split('\n').length - (blk.endsWith('\n') ? 1 : 0); // dòng (từ 1) của khối: from+1..to
    if (b[i] !== a[i] && lines.some((n) => n > from && n <= to)) bad.add(i);
    from = to;
  });
  return { text: b.map((blk, i) => (bad.has(i) ? a[i] : blk)).join(''), reverted: bad.size };
}

export function splitFeature(text) {
  const lines = text.split('\n');
  const starts = scenarioStarts(lines);
  if (text.length <= PART_CHARS || starts.length < 2) return [{ text, head: 0, start: 0 }];
  const head = lines.slice(0, starts[0]);
  const parts = [];
  let from = 0, n = 0;
  const flush = (to) => { parts.push({ text: [...head, ...lines.slice(starts[from], to)].join('\n'), head: head.length, start: starts[from] }); };
  starts.forEach((s, k) => {
    const size = (to) => head.join('\n').length + lines.slice(starts[from], to).join('\n').length;
    if (n && (n >= PART_SCENARIOS || size(s) > PART_CHARS)) { flush(s); from = k; n = 0; }
    n++;
  });
  flush(lines.length);
  return parts;
}

/**
 * Kiểm tra từng phần (3 phần cùng lúc) rồi gộp: dòng được quy về số dòng của file gốc. Bản đề xuất của cả file được ghép từ bản đề xuất từng phần;
 * phần nào AI không sửa, hoặc bản sửa làm đổi số kịch bản, thì giữ nguyên phần gốc (tránh "Dùng bản đề xuất" làm mất kịch bản).
 * @param {(partText: string) => Promise<{summary: string, issues: {line: number, level: string, message: string}[]}>} review
 */
export async function aiReviewParts(text, review, name = 'kịch bản', { progress = () => {}, stopped = () => false } = {}) {
  const parts = splitFeature(text);
  if (parts.length === 1) { if (stopped()) throw new Error('Đã dừng trước khi có phần nào xong'); return review(text); }
  const got = new Array(parts.length);
  let next = 0, done = 0;
  progress(0, parts.length);
  const worker = async () => {
    while (!stopped() && next < parts.length) {
      const i = next++;
      try { got[i] = await review(parts[i].text); } catch (e) { got[i] = { error: safeMsg(e, `AI lỗi${e?.status ? ` (HTTP ${e.status})` : ''}`) }; }
      progress(++done, parts.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (!got.some((g) => g && !g.error)) throw new Error(got.find((g) => g?.error)?.error ?? 'Đã dừng trước khi có phần nào xong');
  const issues = parts.flatMap((p, i) => (!got[i] || got[i].error
    ? [{ line: p.start + 1, level: 'cảnh báo', message: `Phần này (từ dòng ${p.start + 1}) AI chưa kiểm tra được: ${got[i]?.error ?? 'đã dừng trước khi tới phần này'}. Bấm AI kiểm tra lại.` }]
    : got[i].issues.map((x) => ({ ...x, line: x.line > p.head ? p.start + (x.line - p.head) : x.line }))));
  const originalHead = parts[0].text.split('\n').slice(0, parts[0].head);
  const proposals = parts.map((p, i) => {
    const orig = p.text.split('\n').slice(p.head);
    const sg = got[i]?.suggestion?.split('\n') ?? [];
    const at = scenarioStarts(sg);
    return at.length && at.length === scenarioStarts(orig).length ? { head: sg.slice(0, at[0]), body: sg.slice(at[0]) } : { head: originalHead, body: orig };
  });
  // Bối cảnh và tag của Tính năng áp dụng cho cả file: giữ bản sửa đầu file nếu các phần đồng ý, không tự chọn giữa các bản sửa mâu thuẫn.
  const headText = (head) => head.join('\n').trimEnd();
  const editedHeads = proposals.map((p) => p.head).filter((head) => headText(head) !== headText(originalHead));
  const headConflict = new Set(editedHeads.map(headText)).size > 1;
  if (headConflict) issues.push({ line: 0, level: 'cảnh báo', message: 'Các phần AI đề xuất sửa phần đầu file (Tính năng/Bối cảnh) khác nhau nên hệ thống chưa ghép bản sửa. Hãy kiểm tra phần đầu file rồi chạy AI kiểm tra lại.' });
  const heads = editedHeads[0] ?? originalHead;
  const bodies = proposals.map((p) => p.body);
  const merged = [...heads, ...bodies.flat()].join('\n');
  const changed = !headConflict && merged.trim() !== text.trim() && checkFeature(merged, name).length <= checkFeature(text, name).length; // lỗi sẵn có ở file gốc không làm mất bản sửa
  const fixed = proposals.filter((p, i) => headText(p.head) !== headText(originalHead) || p.body.join('\n') !== parts[i].text.split('\n').slice(parts[i].head).join('\n')).length;
  return {
    summary: `File dài nên được kiểm tra theo ${parts.length} phần. ${changed ? `AI đề xuất sửa ở ${fixed}/${parts.length} phần, bản đề xuất đã ghép lại cả file (phần không sửa giữ nguyên). ` : 'AI không đề xuất bản sửa. '}${got.filter((g) => g && !g.error).map((g) => g.summary).filter(Boolean).slice(0, 3).join(' ')}`.trim(),
    issues,
    suggestion: changed ? merged : '',
  };
}
