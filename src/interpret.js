import { templateInterpretation } from './engine.js';

/**
 * 解读层：数字永远来自 engine.js，本文件只产文字。
 *
 * 演示模式（默认开启）→ 模板解读，纯确定性、零网络、零随机。
 * 用户在界面上主动开启「AI 解读」后才请求 /api/interpret（轻后端 / serverless 代理位）；
 * 超时、报错、返回不合规一律回退模板，并在界面标注来源。
 */
const LLM_ENDPOINT = './api/interpret';
const TIMEOUT_MS = 1800;

export async function getInterpretation(rules, result, enableLlm) {
  const fallback = templateInterpretation(rules, result);
  if (!enableLlm || !result || !result.ok) {
    return { lines: fallback, source: 'template', note: '确定性模板解读（演示模式）' };
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS);
    let resp;
    try {
      resp = await fetch(LLM_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: result.input,
          summary: result.markets.map(function (m) {
            return {
              market: m.market_label, profit_cny: m.profit_cny,
              margin: m.margin, breakeven_cny: m.breakeven_cny
            };
          }),
          best: result.best && result.best.market_label,
          shipping_recommended: result.shipping_comparison.recommended
        }),
        signal: ctrl.signal
      });
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) throw new Error('bad status');
    const data = await resp.json();
    if (!data || !Array.isArray(data.lines) || data.lines.length < 3) throw new Error('bad payload');
    return {
      lines: data.lines.slice(0, 5),
      source: 'llm',
      note: 'AI 解读（仅文字，数字仍由规则表计算）'
    };
  } catch (e) {
    return {
      lines: fallback, source: 'template',
      note: 'AI 解读不可用，已自动降级为确定性模板解读'
    };
  }
}
