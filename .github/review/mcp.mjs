import { createInterface } from 'node:readline';
import { SourceTools, toolsFor } from './source.mjs';
import { submissionTool } from './submission.mjs';

const tools = new SourceTools({ root: process.env.REVIEW_DATA_ROOT, stage: process.env.REVIEW_STAGE, dependencies: process.env.REVIEW_DEPENDENCIES, image: process.env.REVIEW_PROBE_IMAGE });
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  if (!line.trim()) continue;
  let request;
  try { request = JSON.parse(line); } catch { continue; }
  if (request.id === undefined) continue;
  let result, error;
  try {
    if (request.method === 'initialize') result = { protocolVersion: request.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'verified-review-source', version: '3.0.0' } };
    else if (request.method === 'ping') result = {};
    else if (request.method === 'tools/list') result = { tools: [...toolsFor(tools), submissionTool(tools.stage)] };
    else if (request.method === 'tools/call') {
      try { result = { content: [{ type: 'text', text: JSON.stringify(await tools.call(request.params.name, request.params.arguments)) }] }; }
      catch (e) { result = { isError: true, content: [{ type: 'text', text: e.message.replaceAll(tools.root, '[snapshot]') }] }; }
    } else error = { code: -32601, message: 'Method not found' };
  } catch { error = { code: -32603, message: 'Review tool failed' }; }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...(error ? { error } : { result }) }) + '\n');
}
