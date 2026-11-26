/**
 * 生成 3 个演示案例的预计算缓存（容错之一：LLM/网络故障时直接静态展示）。
 * 运行：npm run demo-cache
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeAll, templateInterpretation } from '../src/engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'public/data/rules.json'), 'utf8'));

const out = {
  generated_at: new Date().toISOString(),
  rules_version: rules.schema_version,
  as_of: rules.as_of,
  disclaimer: rules.disclaimer,
  cases: rules.demo_cases.map(dc => {
    const result = computeAll(rules, dc.input);
    // 缓存只保留展示所需字段；完整 impacts / 出处以 rules.json 为唯一源，不重复内联
    const slim = {
      ok: true, input: result.input, ranking: result.ranking,
      best: result.best && { market_id: result.best.market_id, market_label: result.best.market_label },
      profitable_count: result.profitable_count,
      shipping_comparison: result.shipping_comparison, audit: result.audit,
      markets: result.markets.map(m => ({
        market_id: m.market_id, market_label: m.market_label, currency: m.currency,
        price_local: m.price_local, profit_local: m.profit_local, profit_cny: m.profit_cny,
        margin: m.margin, breakeven_cny: m.breakeven_cny, duty_model: m.duty_model,
        lines: m.lines, compliance: m.compliance,
        pending_scenario: m.pending_scenario || null
      }))
    };
    return {
      id: dc.id, label: dc.label, note: dc.note, input: dc.input,
      interpretation: templateInterpretation(rules, result),
      result: slim
    };
  })
};

const dest = path.join(root, 'public/data/demo-results.json');
fs.writeFileSync(dest, JSON.stringify(out, null, 2), 'utf8');
console.log('WROTE', dest, fs.statSync(dest).size, 'bytes');
out.cases.forEach(c => console.log('  ', c.id, c.label, 'ok=' + c.result.ok, 'best=' + c.result.best.market_label));
