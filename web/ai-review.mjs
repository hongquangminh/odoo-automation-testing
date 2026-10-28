// "AI kiểm tra": gửi kịch bản (dạng Gherkin) cho Claude để góp ý trước khi chạy. Chỉ để tham khảo, QC vẫn chạy được.
// Nhà cung cấp, API key và model lấy từ trang Cấu hình (mặc định ANTHROPIC_API_KEY / AI_MODEL trong .env); không có key thì tính năng tự tắt.
import Anthropic from '@anthropic-ai/sdk';
import { readFileSync } from 'node:fs';
import { checkFeature } from '../scripts/check-feature.mjs';

export const DEFAULT_MODEL = 'claude-opus-5-5';
const keywords = readFileSync(new URL('../src/bdd/keywords.json', import.meta.url), 'utf8');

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
- Mỗi Kịch bản chạy độc lập từ đầu (đã đăng nhập), nên phải tự mở menu trước khi thao tác.`;

const SYSTEM = `Bạn là QC lead kiểm tra kịch bản test tự động Odoo 19 do QC (không biết code) viết bằng Gherkin tiếng Việt.
Mỗi dòng bước bắt đầu bằng một từ nối Gherkin: Biết / Khi / Thì / Và (hoặc *). Từ nối chỉ là tiền tố, KHÔNG thuộc về bước, nên "Biết mở menu ..." và "Và mở menu ..." đều hợp lệ; tuyệt đối không coi tiền tố là lỗi.
Hệ thống đã tự kiểm tra cú pháp từng dòng bằng máy trước khi gửi cho bạn (kết quả ở cuối tin nhắn). Đừng nhắc lại lỗi cú pháp, chỉ đánh giá ý nghĩa nghiệp vụ, nhãn Odoo, thứ tự và độ đầy đủ.
${ENGINE}
Hãy kiểm tra: bước bộ máy không hiểu; nhãn/menu/nút có vẻ sai hoặc không có trên Odoo 19; thứ tự sai logic nghiệp vụ (vd xác nhận trước khi thêm dòng, quên lưu); thiếu bước kiểm tra kết quả ở cuối; dữ liệu cứng dễ trùng lặp.
Trả lời bằng tiếng Việt ngắn gọn, dễ hiểu với người không biết code. Chỉ nêu vấn đề có thật; kịch bản tốt thì để danh sách trống.
"suggestion" là toàn bộ kịch bản đã sửa (Gherkin, chỉ dùng các bước ở trên), hoặc chuỗi rỗng nếu không cần sửa.`;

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

async function openaiFetch(ai, path, body) {
  const r = await fetch(baseOf(ai) + path, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(180_000),
    headers: { 'content-type': 'application/json', ...(ai.apiKey && { authorization: `Bearer ${ai.apiKey}` }) },
    body: body && JSON.stringify({ ...body, stream: false }), // một số gateway mặc định trả SSE nếu không nói rõ
  });
  const text = await r.text();
  let d;
  try { d = JSON.parse(text); } catch { d = sseToJson(text); }
  if (!r.ok) throw Object.assign(new Error(d.error?.message || d[0]?.error?.message || `HTTP ${r.status}`), { status: r.status });
  return d;
}

/** Gateway vẫn trả SSE ("data: {...}") dù đã yêu cầu stream:false: ghép các đoạn delta lại thành 1 trả lời */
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

/** @returns {Promise<{summary: string, issues: {line: number, level: string, message: string}[], suggestion: string}>} */
export async function aiReview(featureText, name, ai, hint = '') {
  const r = await askModel(featureText, name, ai, hint);
  // bản đề xuất sai cú pháp thì bỏ, tránh QC bấm "Dùng bản đề xuất" rồi không chạy được
  const bad = r.suggestion && checkFeature(r.suggestion, name);
  if (bad?.length) return { ...r, suggestion: '', issues: [...r.issues, { line: 0, level: 'gợi ý', message: 'AI có đề xuất bản sửa nhưng bản đó sai cú pháp nên hệ thống đã bỏ. Bấm AI kiểm tra lần nữa hoặc tự sửa theo góp ý.' }] };
  return r;
}

async function askModel(featureText, name, ai, hint) {
  const numbered = featureText.split('\n').map((l, i) => `${String(i + 1).padStart(3)}| ${l}`).join('\n');
  const local = checkFeature(featureText, name);
  const user = `File: ${name}\n\n${numbered}${hint && `\n\n${hint}`}\n\nKết quả kiểm tra cú pháp bằng máy: ${local.length ? '\n' + local.join('\n') : 'tất cả các dòng đều hợp lệ'}`;
  return parseJson(await complete(ai, SYSTEM, SCHEMA, user));
}

/** Gọi model của nhà cung cấp đã cấu hình, ép trả JSON theo schema; trả về nội dung thô để từng tính năng tự đọc */
export async function complete(ai, system, schema, user) {
  if (!ai.model && ai.provider !== 'anthropic') throw new Error('Admin chưa chọn model trong trang Cấu hình');
  if (ai.provider !== 'anthropic') {
    // gateway/model không ép được json_schema thường trả văn xuôi, nên luôn nhắc định dạng ngay trong prompt
    const req = { model: ai.model, messages: [{ role: 'system', content: `${system}\n\nChỉ trả về một object JSON đúng schema này, không thêm chữ nào khác: ${JSON.stringify(schema)}` }, { role: 'user', content: user }] };
    let d;
    try {
      d = await openaiFetch(ai, '/chat/completions', { ...req, response_format: { type: 'json_schema', json_schema: { name: 'result', schema, strict: true } } });
    } catch (e) {
      // shortcut: một số server tương thích không hỗ trợ json_schema; gửi lại, chỉ dựa vào yêu cầu trong prompt
      if (e.status !== 400) throw e;
      d = await openaiFetch(ai, '/chat/completions', req);
    }
    return d.choices?.[0]?.message?.content;
  }
  const model = ai.model || DEFAULT_MODEL;
  // fallbacks/effort chỉ có ở các model Claude đời mới
  const modern = /^claude-(opus-5|fable-5-1|sonnet-5-5)/.test(model);
  const response = await new Anthropic({ apiKey: ai.apiKey }).beta.messages.create({
    model,
    max_tokens: 16000,
    ...(modern && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
    system,
    output_config: { ...(modern && { effort: 'medium' }), format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content: user }],
  });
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
        const issues = (Array.isArray(r.issues) ? r.issues : []).map((x) => ({ line: Number(x?.line) || 0, level: x?.level || 'gợi ý', message: String(x?.message ?? x) }));
        return { summary: r.summary || '', issues, suggestion: typeof r.suggestion === 'string' ? r.suggestion : '' };
      }
    }
  }
  console.error('AI trả lời không đọc được JSON, nội dung gốc:', JSON.stringify(raw));
  // shortcut: không có JSON thì hiện nguyên văn AI trả lời làm nhận xét chung; nâng cấp khi cần tách ý
  if (text.trim()) return { summary: text.trim().slice(0, 2000), issues: [], suggestion: '' };
  throw new Error('AI không trả về nội dung nào, thử lại hoặc đổi model (model dạng "reasoning" có thể cần nhiều token hơn)');
}
