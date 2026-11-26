/**
 * 生成零依赖单文件保底页 public/standalone.html
 * 内联：规则表 + 计算引擎 + 3 个预生成案例结果 + 简版渲染逻辑。
 * file:// 双击即可打开，不发任何网络请求；用于路演现场断网 / 主站异常时兜底。
 * 运行：npm run standalone
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'public/data/rules.json'), 'utf8'));
const cache = JSON.parse(fs.readFileSync(path.join(root, 'public/data/demo-results.json'), 'utf8'));
const engine = fs.readFileSync(path.join(root, 'src/engine.js'), 'utf8').replace(/^export /gm, '');

// 精简缓存：去掉重复的 sources / impacts 大段，保底页只展示必要字段
const slim = {
  generated_at: cache.generated_at,
  rules_version: cache.rules_version,
  as_of: cache.as_of,
  disclaimer: cache.disclaimer,
  cases: cache.cases.map(c => ({
    id: c.id, label: c.label, note: c.note,
    interpretation: c.interpretation,
    input: c.input,
    markets: c.result.markets.map(m => ({
      market_id: m.market_id, market_label: m.market_label, currency: m.currency,
      profit_cny: m.profit_cny, margin: m.margin, breakeven_cny: m.breakeven_cny,
      duty_model: m.duty_model, lines: m.lines,
      pending_scenario: m.pending_scenario ? {
        label: m.pending_scenario.label,
        profit_cny: m.pending_scenario.profit_cny,
        delta_cny: m.pending_scenario.delta_cny
      } : null
    })),
    ranking: c.result.ranking,
    shipping_comparison: c.result.shipping_comparison,
    audit: c.result.audit
  }))
};

const safeJson = obj => JSON.stringify(obj).replace(/</g, '\\u003c');

const css = `
:root{--bg:#f5f7f9;--card:#fff;--ink:#1b2531;--muted:#6b7785;--line:#e2e8ee;--brand:#12695c;--pos:#16794a;--neg:#cf3d3d;--warn:#b06a12}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.65 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
a{color:var(--brand)}.wrap{max-width:1080px;margin:0 auto;padding:0 20px}
header{background:#fff;border-bottom:1px solid var(--line);padding:16px 0}
header b{font-size:18px}header span{color:var(--muted);font-size:12px;margin-left:8px}
h1{font-size:24px;margin:24px 0 6px}h2{font-size:17px;margin:0 0 14px}
p.sub{color:var(--muted);margin:0 0 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px;margin-bottom:16px}
.warn{background:#fdf3e2;border:1px solid #f0e0c0;color:#7a5418;border-radius:9px;padding:10px 14px;font-size:12.5px;margin-bottom:16px}
.cases{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
.cases button{border:1px solid var(--line);background:#fff;border-radius:999px;padding:7px 15px;cursor:pointer;color:var(--muted)}
.cases button.on{background:var(--brand);border-color:var(--brand);color:#fff;font-weight:600}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.mc{border:1px solid var(--line);border-radius:10px;padding:15px;background:#fff}
.mc b{font-size:13px}.mc .v{font-size:25px;font-weight:700;margin:8px 0 2px}
.pos{color:var(--pos)}.neg{color:var(--neg)}.muted{color:var(--muted)}.small{font-size:12px}
.scenario{margin-top:10px;background:#fdf3e2;color:#7a5418;border-radius:7px;padding:7px;font-size:11.5px}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:7px 9px;border-bottom:1px solid var(--line);text-align:right}th:first-child,td:first-child{text-align:left}th{color:var(--muted);font-weight:500;background:#fafbfc}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}
ol{padding-left:20px}ol li{margin-bottom:8px}
.tl{font-size:12.5px;line-height:1.9}.tl b{color:var(--brand);margin-right:8px}
.links a{display:inline-block;margin:0 12px 8px 0;font-size:12.5px}
footer{color:var(--muted);font-size:12px;padding:16px 0 34px;border-top:1px solid var(--line)}
@media(max-width:820px){.grid,.two{grid-template-columns:1fr 1fr}}
@media(max-width:520px){.grid,.two{grid-template-columns:1fr}}
`;

const js = `
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function money(n){return (n>=0?'+':'\u2212')+'\u00a5'+Math.abs(n).toFixed(2);}
function render(i){
  var c=DATA.cases[i], r={ok:true,markets:c.markets,ranking:c.ranking,best:c.ranking[0],worst:c.ranking[c.ranking.length-1],
    profitable_count:c.markets.filter(function(m){return m.profit_cny>0;}).length,
    shipping_comparison:c.shipping_comparison,input:{price_cny:c.input.price_cny,weight_g:c.input.weight_g,
    shipping_label:c.input.shipping==='direct'?'小包直邮':'海外仓'}};
  document.querySelectorAll('.cases button').forEach(function(b,k){b.className=k===i?'on':'';});
  var h='<div class="grid">';
  c.markets.forEach(function(m){
    h+='<div class="mc"><div><b>'+esc(m.market_label)+'</b></div>'+
       '<div class="v '+(m.profit_cny>=0?'pos':'neg')+'">'+money(m.profit_cny)+'</div>'+
       '<div class="muted small">利润率 '+(m.margin*100).toFixed(1)+'% \u00b7 盈亏平衡 \u00a5'+(m.breakeven_cny===null?'不可达':m.breakeven_cny)+'</div>'+
       '<div class="muted small" style="margin-top:6px">'+esc(m.duty_model)+'</div>';
    if(m.pending_scenario) h+='<div class="scenario">'+esc(m.pending_scenario.label)+'：'+money(m.pending_scenario.profit_cny)+'（'+money(m.pending_scenario.delta_cny)+'）<br>仅情景，未计入左侧</div>';
    h+='</div>';
  });
  h+='</div>';
  document.getElementById('markets').innerHTML=h;

  var best=c.markets.find(function(m){return m.market_id===c.ranking[0].market_id;})||c.markets[0];
  var t='<table><thead><tr><th>项目 · '+esc(best.market_label)+'</th><th>本币 ('+esc(best.currency)+')</th><th>折人民币</th></tr></thead><tbody>';
  best.lines.forEach(function(l){t+='<tr><td>'+esc(l.label)+'</td><td>'+l.local.toFixed(2)+'</td><td>\u00a5'+l.cny.toFixed(2)+'</td></tr>';});
  t+='<tr><td><b>单件净利</b></td><td></td><td><b>'+money(best.profit_cny)+'</b></td></tr></tbody></table>';
  document.getElementById('breakdown').innerHTML=t;

  var s='<div class="tl">';
  RULES.policy_timeline.filter(function(p){return p.in_calc;}).forEach(function(p){
    s+='<div><b>'+esc(p.date)+'</b>'+esc(p.title)+'</div>';
  });
  s+='</div><div class="warn" style="margin-top:12px">'+esc(DATA.disclaimer)+'</div>';
  document.getElementById('timeline').innerHTML=s;

  document.getElementById('interpret').innerHTML=c.interpretation.map(function(x){return '<li>'+esc(x)+'</li>';}).join('');

  var cmp=c.shipping_comparison;
  var ct='<table><thead><tr><th>市场</th><th>小包直邮</th><th>海外仓</th><th>差额</th></tr></thead><tbody>';
  cmp.rows.forEach(function(x){ct+='<tr><td>'+esc(x.market_label)+'</td><td>'+money(x.direct_profit_cny)+'</td><td>'+money(x.overseas_profit_cny)+'</td><td>'+money(x.delta_cny)+'</td></tr>';});
  ct+='</tbody></table><p class="small muted">四市场平均改用 '+(cmp.recommended==='overseas'?'海外仓':'小包直邮')+' 可让单件净利变化 '+money(cmp.avg_delta_cny)+'。</p>';
  document.getElementById('shipping').innerHTML=ct;
  document.getElementById('caseinfo').textContent=c.label+' · '+c.note+' · 客单价 \u00a5'+c.input.price_cny+' / '+c.input.weight_g+'g / '+(c.input.shipping==='direct'?'小包直邮':'海外仓');
}
document.querySelectorAll('.cases button').forEach(function(b,i){b.onclick=function(){render(i);};});
render(0);
`;

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>出海账本 · 离线保底报告</title><style>${css}</style></head>
<body>
<header><div class="wrap"><b>出海账本 CrossBorder Ledger</b><span>离线保底报告 · 规则表 v${rules.schema_version} · 截至 ${rules.as_of}</span></div></header>
<div class="wrap">
  <h1>2026 新规下，这批货还赚钱吗？</h1>
  <p class="sub">本页面完全离线：规则表、计算引擎与 3 个预生成案例已内联，不发起任何网络请求。用于路演现场断网或主站异常时兜底。</p>
  <div class="warn"><b>测算示意，非税务与合规建议。</b> 示例税率，实际以 HS 编码归类为准；未生效政策不计入测算。</div>
  <div class="cases">${slim.cases.map((c, i) => `<button class="${i === 0 ? 'on' : ''}">案例 ${i + 1} · ${c.label.split(' · ')[0]}</button>`).join('')}</div>
  <div class="card"><div class="muted small" id="caseinfo"></div></div>
  <section class="card"><h2>四市场对比（人民币 / 单件）</h2><div id="markets"></div></section>
  <div class="two">
    <section class="card"><h2>成本拆解 · 逐项可复算</h2><div id="breakdown"></div></section>
    <section class="card"><h2>发货方式建议</h2><div id="shipping"></div></section>
  </div>
  <section class="card"><h2>已计入测算的新规</h2><div id="timeline"></div></section>
  <section class="card"><h2>人话解读（确定性模板）</h2><ol id="interpret"></ol></section>
  <section class="card"><h2>延伸阅读 · 知乎跨境话题</h2><div class="links">${rules.sources.filter(s => s.kind === 'zhihu').map(s => `<a href="${s.url}" target="_blank" rel="noreferrer">${s.title}</a>`).join('')}</div></section>
  <footer>规则表 ${rules.sources.length} 条出处 · ${rules.policy_timeline.length} 条政策时间线 · 生成于 ${new Date().toISOString()}<br>完整交互版请访问线上 Demo；本页面为静态保底，不含输入表单。</footer>
</div>
<script>const RULES=${safeJson(rules)};</script>
<script>const DATA=${safeJson(slim)};</script>
<script>${engine}</script>
<script>${js}</script>
</body></html>`;

const dest = path.join(root, 'public/standalone.html');
fs.writeFileSync(dest, html, 'utf8');
console.log('WROTE', dest, fs.statSync(dest).size, 'bytes');
console.log('  inline: rules + engine + ' + slim.cases.length + ' precomputed cases, zero network requests');
