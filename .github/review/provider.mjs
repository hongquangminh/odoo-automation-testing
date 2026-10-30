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
function responseFormat(raw) {
  if (!raw.trim()) return 'empty';
  if (/^\s*</.test(raw)) return 'html';
  if (/^\s*(?:data:|event:)/.test(raw)) return 'event-stream';
  try { JSON.parse(raw); return 'json'; } catch { return 'invalid-json'; }
}
async function request(fetchFn, url, body, apiKey, anthropic) {
  const label = `${anthropic ? 'Messages' : 'Chat Completions'} ${body.stream ? 'stream' : 'tool challenge'}`;
  let r;
  try { r = await fetchFn(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000), headers: { 'Content-Type': 'application/json', Accept: body.stream ? 'text/event-stream' : 'application/json', ...(anthropic ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' } : { Authorization: `Bearer ${apiKey}` }) }, body: JSON.stringify(body) }); }
  catch { throw new CapabilityError(`${label}: Provider network/timeout failure; response omitted`); }
  if (!r.ok) throw new CapabilityError(`${label}: Provider HTTP ${r.status}; response omitted`, [400, 404, 405, 415, 422].includes(r.status));
  let raw;
  try { raw = await r.text(); } catch { throw new CapabilityError(`${label}: Provider response read/timeout failure; response omitted`); }
  if (raw.length > 1000000) throw new CapabilityError(`${label}: Provider response too large`);
  if (body.stream) return raw;
  try { return JSON.parse(raw); } catch {
    // Never print a response excerpt or arbitrary header: either can echo credentials or private data.
    const mime = r.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const contentType = ['application/json', 'text/html', 'text/event-stream', 'text/plain'].includes(mime) ? mime : 'other-or-missing';
    const format = responseFormat(raw);
    throw new CapabilityError(`${label}: Provider HTTP ${r.status}; expected JSON, format=${format}, content-type=${contentType}, bytes=${Buffer.byteLength(raw)}; response omitted`, true);
  }
}
async function handshake(config, fetchFn, anthropic) {
  const { root, chat } = endpoints(config.baseUrl), nonce = randomUUID();
  const protocol = anthropic ? 'Messages' : 'Chat Completions';
  const url = anthropic ? root + '/v1/messages' : chat + '/chat/completions';
  const schema = { type: 'object', properties: { nonce: { type: 'string' } }, required: ['nonce'], additionalProperties: false };
  const messages = [{ role: 'user', content: `NONCE:${nonce}\nCall report_capability with this exact nonce. After receiving the tool result, reply with READY:${nonce}. No other text.` }];
  const tool = anthropic ? { name: 'report_capability', description: 'Report the capability challenge nonce', input_schema: schema } : { type: 'function', function: { name: 'report_capability', description: 'Report the capability challenge nonce', parameters: schema } };
  const common = { model: config.model, max_tokens: 256, tools: [tool], messages };
  const first = await request(fetchFn, url, { ...common, stream: false, ...(anthropic ? { tool_choice: { type: 'tool', name: 'report_capability' } } : { tool_choice: { type: 'function', function: { name: 'report_capability' } } }) }, config.apiKey, anthropic);
  let call;
  if (anthropic) {
    call = Array.isArray(first?.content) ? first.content.find(c => c.type === 'tool_use' && c.name === 'report_capability') : undefined;
    if (!call || call.input?.nonce !== nonce || first.stop_reason !== 'tool_use') throw new CapabilityError(`${protocol} tool challenge: tool_call=${!!call}, nonce_match=${call?.input?.nonce === nonce}, tool_stop=${first?.stop_reason === 'tool_use'}`, true);
    messages.push({ role: 'assistant', content: first.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: 'Accepted. Return the READY text now.' }] });
  } else {
    const message = first?.choices?.[0]?.message; call = Array.isArray(message?.tool_calls) ? message.tool_calls.find(c => c.function?.name === 'report_capability') : undefined;
    let input; try { input = JSON.parse(call?.function?.arguments); } catch {}
    if (!call || input?.nonce !== nonce) throw new CapabilityError(`${protocol} tool challenge: tool_call=${!!call}, nonce_match=${input?.nonce === nonce}`, true);
    messages.push(message, { role: 'tool', tool_call_id: call.id, content: 'Accepted. Return the READY text now.' });
  }
  const raw = await request(fetchFn, url, { ...common, messages, stream: true, tool_choice: anthropic ? { type: 'none' } : 'none' }, config.apiKey, anthropic);
  let result = '', complete = false, frames = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') { if (!anthropic) complete = true; continue; }
    let event; try { event = JSON.parse(payload); } catch { throw new CapabilityError('Provider returned an invalid stream'); }
    frames++;
    if (!event || typeof event !== 'object') throw new CapabilityError(`${protocol} stream: invalid event; response omitted`);
    if (event.error || event.type === 'error') throw new CapabilityError(`${protocol} stream: provider error event; response omitted`);
    if (anthropic) {
      if (event.type === 'content_block_delta') result += event.delta?.text || '';
      if (event.type === 'message_stop') complete = true;
      if (event.type === 'message_delta' && event.delta?.stop_reason && event.delta.stop_reason !== 'end_turn') throw new CapabilityError('Provider returned a truncated stream');
    } else {
      result += event.choices?.[0]?.delta?.content || '';
      if (event.choices?.[0]?.finish_reason && event.choices[0].finish_reason !== 'stop') throw new CapabilityError('Provider returned a truncated stream');
      // Compatible SSE servers may close after the explicit stop frame without sending [DONE].
      if (event.choices?.[0]?.finish_reason === 'stop') complete = true;
    }
  }
  if (!complete || result.trim() !== `READY:${nonce}`) throw new CapabilityError(`${protocol} stream: format=${responseFormat(raw)}, frames=${frames}, terminal=${complete}, ready_match=${result.trim() === `READY:${nonce}`}, ready_contains=${result.includes(`READY:${nonce}`)}, text_chars=${result.length}, bytes=${Buffer.byteLength(raw)}; response omitted`, true);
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
    try { return await handshake(config, fetchFn, false); }
    catch (fallbackError) {
      if (!(fallbackError instanceof CapabilityError)) throw fallbackError;
      throw new CapabilityError(`${error.message}; fallback failed: ${fallbackError.message}`);
    }
  }
}
