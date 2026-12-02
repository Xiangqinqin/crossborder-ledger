/**
 * 引擎与规则表自检：可复算性、来源完整性、盈亏平衡解、影子情景隔离、模板确定性。
 * 运行：npm run selfcheck
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeAll, computeMarket, templateInterpretation, validateInput } from '../src/engine.js';
import { advise } from '../src/advisor.js';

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

console.log('=== 7. 引导式问诊与文化画像（个性化过滤，不做整表平铺） ===');
const allGates = rules.compliance_gates || [];
const allProfiles = rules.culture_profiles || [];
const srcSet = new Set(rules.sources.map(s => s.id));
const polSet = new Set(rules.policy_timeline.map(p => p.id));
const mktSet = new Set(rules.markets.map(m => m.id));
check('商品特征标签齐备', (rules.product_traits || []).length >= 10);
check('关注点选项齐备', (rules.concerns || []).length >= 4);
check('法规卡点齐备', allGates.length >= 25, 'count=' + allGates.length);
check('四市场都有文化画像', mktSet.size === allProfiles.length && allProfiles.every(c => mktSet.has(c.market)));
check('文化免责声明明确「不是法规」', (rules.culture_disclaimer || '').includes('不是法规'));
check('卡点引用无悬空 id', allGates.every(g =>
  (g.source_ids || []).every(s => srcSet.has(s)) && (!g.policy_id || polSet.has(g.policy_id))));
check('卡点市场、等级、类别合法', allGates.every(g =>
  mktSet.has(g.market) && ['blocker', 'high', 'medium'].includes(g.severity) && !!g.kind));
check('文化画像引用无悬空 id', allProfiles.every(c =>
  (c.source_ids || []).every(s => srcSet.has(s)) &&
  [...(c.preferences || []), ...(c.avoid || [])].every(x => (x.source_ids || []).every(s => srcSet.has(s)))));

const baseAdv = { category: '3c', shipping: 'direct', markets: [...mktSet], traits: [], concerns: [] };
const a0 = advise(rules, baseAdv);
check('默认不整表平铺（命中数 < 总规则数）', a0.gate_count < allGates.length && a0.hidden_count > 0,
  'hit=' + a0.gate_count + ' hidden=' + a0.hidden_count);
check('命中数与隐藏数守恒', a0.gate_count + a0.hidden_count === allGates.length);
check('每条命中规则都说明「为什么给你看」', a0.gates.every(g => g.matched_by && g.matched_by.length > 0));
check('先办三件事不超过 3 条', a0.priorities.length > 0 && a0.priorities.length <= 3);
check('存在已计入测算的卡点', a0.in_calc_count > 0 && a0.in_calc_count < a0.gate_count);
check('欧盟 €3 标为已计入、英国未生效标为不计入',
  allGates.find(g => g.id === 'eu_flat3').in_calc === true &&
  allGates.find(g => g.id === 'uk_135').in_calc === false &&
  allGates.find(g => g.id === 'uk_135').status === 'announced_not_effective');

const a1 = advise(rules, { ...baseAdv, traits: ['wireless', 'battery', 'green_claim'] });
const newIds = a1.gates.filter(g => !a0.gates.some(x => x.id === g.id)).map(g => g.id);
check('勾选商品特征后自动追加对应卡点', newIds.length >= 5, newIds.join(','));
check('特征触发具体认证项', newIds.includes('us_fcc') && newIds.includes('eu_ce') && newIds.includes('eu_epr_weee'));
const a2 = advise(rules, { ...baseAdv, shipping: 'overseas' });
check('发货方式触发：海外仓不出现按件 €3', !a2.gates.some(g => g.id === 'eu_flat3') && a0.gates.some(g => g.id === 'eu_flat3'));

const cultureInput = { category: 'beauty', shipping: 'direct', markets: ['eu', 'sea'], traits: ['skin_contact', 'religious_symbol', 'human_figure'], concerns: [] };
const a3 = advise(rules, cultureInput);
const a4 = advise(rules, { ...cultureInput, concerns: ['culture'] });
check('文化画像按特征给出高危命中', a3.by_market.some(p => p.culture_risk === 'high' && p.culture.hits.length > 0));
check('关注「文化踩雷」时才插入文化预警', a3.culture_alerts.length === 0 && a4.culture_alerts.length > 0);
check('问诊结果零随机（两次调用一致）', JSON.stringify(advise(rules, baseAdv)) === JSON.stringify(a0));
check('文化提示都带免责口径', a3.by_market.every(p => !p.culture || !!p.culture.disclaimer));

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
