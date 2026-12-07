import { config, llmEnabled } from '../config.js';

export function llmStatus() {
  return {
    enabled: llmEnabled,
    baseUrl: config.llm.baseUrl ? config.llm.baseUrl.replace(/\/\/([^/]+)/, '//$1') : null,
    model: config.llm.model || null,
  };
}

export async function llmChat(messages, { temperature = config.llm.temperature, maxTokens = 700, timeout = 45000 } = {}) {
  if (!llmEnabled) return null;
  try {
    const res = await fetch(`${config.llm.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.llm.apiKey}`,
      },
      body: JSON.stringify({ model: config.llm.model, messages, temperature, max_tokens: maxTokens }),
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * OpenAI 兼容的只读工具调用循环。工具白名单由调用方给出；未授权工具只返回错误，不执行。
 * 不在这里做任何写操作，也不决定买卖；最终文本仍需事实守卫校验。
 */
export async function llmChatWithTools(
  messages,
  { tools = [], allowedTools = [], toolHandler = null, temperature = config.llm.temperature, maxTokens = 700, timeout = 45000, maxRounds = 3 } = {},
) {
  if (!llmEnabled) return null;
  const history = [...messages];
  const calls = [];
  const toolResults = [];
  for (let round = 1; round <= maxRounds; round++) {
    let json;
    try {
      const body = { model: config.llm.model, messages: history, temperature, max_tokens: maxTokens };
      if (tools.length) {
        body.tools = tools;
        body.tool_choice = 'auto';
      }
      const res = await fetch(`${config.llm.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.llm.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) return null;
      json = await res.json();
    } catch {
      return null;
    }
    const msg = json?.choices?.[0]?.message;
    if (!msg) return null;
    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (!toolCalls.length) {
      return { content: msg.content?.trim() || null, calls, toolResults, rounds: round };
    }
    history.push(msg);
    for (const call of toolCalls) {
      const name = call.function?.name || '';
      let args = {};
      try {
        args = JSON.parse(call.function?.arguments || '{}');
      } catch {
        args = {};
      }
      let result;
      if (!allowedTools.includes(name) || typeof toolHandler !== 'function') {
        result = { error: `工具 ${name} 未授权或不可用（只允许只读工具）` };
      } else {
        try {
          result = await toolHandler(name, args);
        } catch (err) {
          result = { error: err.message };
        }
      }
      calls.push({ name, args, ok: !result?.error });
      toolResults.push(result);
      history.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 12000) });
    }
  }
  return { content: null, calls, toolResults, rounds: maxRounds, truncated: true };
}
