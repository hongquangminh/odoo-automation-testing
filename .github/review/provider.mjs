import { randomUUID } from 'node:crypto';

class CapabilityError extends Error {
  constructor(message, fallback = false) { super(message); this.fallback = fallback; }
}
function endpoints(baseUrl) {
  const u = new URL(baseUrl);
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) throw new Error('Provider URL must be HTTPS without credentials/query/fragment');
  const base = u.href.replace(/\/$/, ''), root = base.replace(/\/v1$/, '');
  return { root, chat: base.endsWith('/v1') ? base : base + '/v1' };
}
async function request(fetchFn, url, body, apiKey, anthropic) {
  let r;
  try { r = await fetchFn(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000), headers: { 'Content-Type': 'application/json', ...(anthropic ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' } : { Authorization: `Bearer ${apiKey}` }) }, body: JSON.stringify(body) }); }
  catch { throw new CapabilityError('Provider network/timeout failure; response omitted'); }
  if (!r.ok) throw new CapabilityError(`Provider HTTP ${r.status}; response omitted`, [400, 404, 405, 415, 422].includes(r.status));
  const raw = await r.text();
  if (raw.length > 1000000) throw new CapabilityError('Provider response too large');
  if (body.stream) return raw;
  try { return JSON.parse(raw); } catch { throw new CapabilityError('Provider returned invalid JSON', true); }
}
async function handshake(config, fetchFn, anthropic) {
  const { root, chat } = endpoints(config.baseUrl), nonce = randomUUID();
  const url = anthropic ? root + '/v1/messages' : chat + '/chat/completions';
  const schema = { type: 'object', properties: { nonce: { type: 'string' } }, required: ['nonce'], additionalProperties: false };
  const messages = [{ role: 'user', content: `NONCE:${nonce}\nCall report_capability with this exact nonce. After receiving the tool result, reply with READY:${nonce}. No other text.` }];
  const tool = anthropic ? { name: 'report_capability', description: 'Report the capability challenge nonce', input_schema: schema } : { type: 'function', function: { name: 'report_capability', description: 'Report the capability challenge nonce', parameters: schema } };
  const common = { model: config.model, max_tokens: 256, tools: [tool], messages };
  const first = await request(fetchFn, url, { ...common, ...(anthropic ? { tool_choice: { type: 'tool', name: 'report_capability' } } : { tool_choice: { type: 'function', function: { name: 'report_capability' } } }) }, config.apiKey, anthropic);
  let call;
  if (anthropic) {
    call = first.content?.find(c => c.type === 'tool_use' && c.name === 'report_capability');
    if (!call || call.input?.nonce !== nonce || first.stop_reason !== 'tool_use') throw new CapabilityError('Provider did not complete the tool challenge', true);
    messages.push({ role: 'assistant', content: first.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: 'Accepted. Return the READY text now.' }] });
  } else {
    const message = first.choices?.[0]?.message; call = message?.tool_calls?.find(c => c.function?.name === 'report_capability');
    let input; try { input = JSON.parse(call?.function?.arguments); } catch {}
    if (!call || input?.nonce !== nonce) throw new CapabilityError('Provider did not complete the tool challenge', true);
    messages.push(message, { role: 'tool', tool_call_id: call.id, content: 'Accepted. Return the READY text now.' });
  }
  const raw = await request(fetchFn, url, { ...common, messages, stream: true, tool_choice: anthropic ? { type: 'none' } : 'none' }, config.apiKey, anthropic);
  let result = '', complete = false;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') { if (!anthropic) complete = true; continue; }
    let event; try { event = JSON.parse(payload); } catch { throw new CapabilityError('Provider returned an invalid stream'); }
    if (anthropic) {
      if (event.type === 'content_block_delta') result += event.delta?.text || '';
      if (event.type === 'message_stop') complete = true;
      if (event.type === 'message_delta' && event.delta?.stop_reason && event.delta.stop_reason !== 'end_turn') throw new CapabilityError('Provider returned a truncated stream');
    } else {
      result += event.choices?.[0]?.delta?.content || '';
      if (event.choices?.[0]?.finish_reason && event.choices[0].finish_reason !== 'stop') throw new CapabilityError('Provider returned a truncated stream');
    }
  }
  if (!complete || result.trim() !== `READY:${nonce}`) throw new CapabilityError('Provider stream/tool round trip incomplete', true);
  return { engine: anthropic ? 'claude' : 'opencode', baseUrl: anthropic ? root : chat, model: config.model, verified: true };
}
export async function selectProvider(config, fetchFn = fetch) {
  endpoints(config.baseUrl);
  if (!config.apiKey || !config.model) throw new Error('Missing REVIEW_API_KEY or REVIEW_MODEL');
  if (!['auto', 'claude', 'opencode'].includes(config.engine)) throw new Error('REVIEW_ENGINE must be auto, claude or opencode');
  if (config.engine === 'opencode') return handshake(config, fetchFn, false);
  try { return await handshake(config, fetchFn, true); }
  catch (error) {
    if (config.engine !== 'auto' || !error.fallback) throw error;
    return handshake(config, fetchFn, false);
  }
}
