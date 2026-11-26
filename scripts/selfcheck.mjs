/**
 * 引擎与规则表自检：可复算性、来源完整性、盈亏平衡解、影子情景隔离、模板确定性。
 * 运行：npm run selfcheck
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeAll, computeMarket, templateInterpretation, validateInput } from '../src/engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'public/data/rules.json'), 'utf8'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')); }
}
function near(a, b, tol) { return Math.abs(a - b) <= (tol || 0.02); }

console.log('=== 1. 规则表结构 ===');
check('四个目标市场齐备', rules.markets.length === 4, JSON.stringify(rules.markets.map(m => m.id)));
check('五个品类齐备', rules.categories.length === 5);
check('两种发货方式齐备', rules.shipping_methods.length === 2);
check('三个演示案例齐备', rules.demo_cases.length === 3);
check('免责声明存在', !!rules.disclaimer && rules.disclaimer.includes('非税务'));
check('示例税率免责存在', !!rules.rate_disclaimer);

console.log('=== 2. 来源引用完整性（不得出现悬空 id） ===');
const sourceIds = new Set(rules.sources.map(s => s.id));
const policyIds = new Set(rules.policy_timeline.map(p => p.id));
const missingPolicy = [], missingSource = [];
rules.markets.forEach(m => {
  (m.impact_tags || []).forEach(id => { if (!policyIds.has(id)) missingPolicy.push(m.id + '→' + id); });
  (m.compliance || []).forEach(c => (c.source_ids || []).forEach(id => {
    if (!sourceIds.has(id) && !policyIds.has(id)) missingSource.push(m.id + '/' + c.id + '→' + id);
  }));
  [m.vat, m.platform, m.handling, m.logistics.direct, m.logistics.overseas, m.duty.direct, m.duty.overseas].forEach(o => {
    (o && o.source_ids || []).forEach(id => { if (!sourceIds.has(id) && !policyIds.has(id)) missingSource.push(m.id + '→' + id); });
  });
});
rules.policy_timeline.forEach(p => (p.source_ids || []).forEach(id => { if (!sourceIds.has(id)) missingSource.push(p.id + '→' + id); }));
rules.industry_stats.forEach(s => (s.source_ids || []).forEach(id => { if (!sourceIds.has(id)) missingSource.push(s.id + '→' + id); }));
rules.zhihu_reading.forEach(z => { if (!sourceIds.has(z.id)) missingSource.push('zhihu_reading→' + z.id); });
check('政策时间线引用全部存在', missingPolicy.length === 0, missingPolicy.join(','));
check('来源引用全部存在', missingSource.length === 0, missingSource.join(','));
check('每条标注知乎语料都有可点击链接', rules.sources.filter(s => s.kind === 'zhihu').every(s => /^https:\/\/(www\.zhihu\.com|zhuanlan\.zhihu\.com)\//.test(s.url)));
check('每条政策都有生效状态', rules.policy_timeline.every(p => !!p.status && typeof p.in_calc === 'boolean'));

console.log('=== 3. 计算引擎：逐项可复算 ===');
rules.demo_cases.forEach(dc => {
  const r = computeAll(rules, dc.input);
  check(dc.id + ' 计算成功', r.ok, JSON.stringify(r.errors || []));
  if (!r.ok) return;
  r.markets.forEach(m => {
    const sum = m.lines.reduce((s, l) => s + (l.key === 'revenue' ? l.local : -l.local), 0);
    check(dc.id + '/' + m.market_id + ' 逐项求和 = 净利润', near(sum, m.profit_local, 0.03),
      'sum=' + sum.toFixed(3) + ' profit=' + m.profit_local);
    check(dc.id + '/' + m.market_id + ' 利润率 = 净利/售价', near(m.margin, m.profit_local / m.price_local, 0.001));
    if (m.breakeven_local !== null) {
      const atBe = computeMarket(rules, { ...dc.input, price_cny: m.breakeven_cny, shipping: m.shipping }, m.market_id, m.shipping);
      check(dc.id + '/' + m.market_id + ' 盈亏平衡解 p* 使净利≈0', near(atBe.profit_local, 0, 0.03),
        'p*=' + m.breakeven_cny + ' profit=' + atBe.profit_local);
    }
  });
});

console.log('=== 4. 影子情景隔离（英国未生效政策不得混入现行测算） ===');
const ukCurrent = computeMarket(rules, rules.demo_cases[0].input, 'uk');
check('英国现行关税为 0', ukCurrent.lines.find(l => l.key === 'duty').local === 0);
check('英国现行免关税标注', ukCurrent.duty_model.includes('阈值内免关税'));
check('存在未生效影子情景', !!ukCurrent.pending_scenario && ukCurrent.pending_scenario.in_calc === false);
check('影子情景利润低于现行', ukCurrent.pending_scenario.profit_cny < ukCurrent.profit_cny);
const ukPolicy = rules.policy_timeline.find(p => p.id === 'P_UK_2025_11');
check('英国政策状态 = announced_not_effective', ukPolicy.status === 'announced_not_effective' && ukPolicy.in_calc === false);

console.log('=== 5. 欧盟 €3 已计入、美国无豁免 ===');
const eu = computeMarket(rules, rules.demo_cases[0].input, 'eu', 'direct');
const us = computeMarket(rules, rules.demo_cases[0].input, 'us', 'direct');
check('欧盟直邮按件 €3 计入', near(eu.lines.find(l => l.key === 'duty').local, 3, 0.001));
check('欧盟海外仓不产生按件 €3', computeMarket(rules, rules.demo_cases[0].input, 'eu', 'overseas').lines.find(l => l.key === 'duty').local !== 3);
check('美国直邮已征关税', us.lines.find(l => l.key === 'duty').local > 0);
check('新规冲击标注带出处', us.impacts.some(i => i.id === 'P_US_2025_08' && i.sources.length > 0));

console.log('=== 6. 模板解读确定性与输入校验 ===');
const r1 = computeAll(rules, rules.demo_cases[0].input);
const a = templateInterpretation(rules, r1), b = templateInterpretation(rules, computeAll(rules, rules.demo_cases[0].input));
check('模板解读 3–5 句', a.length >= 3 && a.length <= 5, 'len=' + a.length);
check('两次调用完全一致（零随机）', JSON.stringify(a) === JSON.stringify(b));
check('解读含免责声明', a[a.length - 1].includes('非税务'));
check('非法品类被拒绝', validateInput(rules, { ...rules.demo_cases[0].input, category: 'nope' }).length > 0);
check('负客单价被拒绝', validateInput(rules, { ...rules.demo_cases[0].input, price_cny: -1 }).length > 0);

console.log('\n=== 演示案例结果速览（人民币 / 单件） ===');
rules.demo_cases.forEach(dc => {
  const r = computeAll(rules, dc.input);
  const row = r.markets.map(m => m.market_label + ' ' + (m.profit_cny >= 0 ? '+' : '') + m.profit_cny).join(' | ');
  console.log(dc.label + ' → ' + row);
  console.log('   最佳=' + r.best.market_label + '  盈亏平衡价=¥' + (r.best.breakeven_cny || 'N/A') +
    '  发货建议=' + (r.shipping_comparison.recommended === 'overseas' ? '海外仓' : '小包直邮'));
});

console.log('\n=== RESULT: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail === 0 ? 0 : 1);
