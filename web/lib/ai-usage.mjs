// Ghi số token, cache và độ trễ của mỗi lần gọi AI để đo trước khi bật prompt caching/chunk theo token (#196, #170). Không ghi prompt.
// shortcut: chỉ in ra log máy chủ và chỉ cho Anthropic (usage chuẩn); cộng dồn theo job và đường OpenAI-compatible làm khi cần số liệu theo job.
export const logUsage = (kind, model, usage, startedAt) => console.log('AI usage ' + JSON.stringify({
  kind, model, in: usage?.input_tokens, out: usage?.output_tokens,
  cache_read: usage?.cache_read_input_tokens, cache_write: usage?.cache_creation_input_tokens, ms: Date.now() - startedAt,
}));
