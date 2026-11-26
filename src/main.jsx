import React, { useState, useEffect, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import rules from './rules.js';
import { computeAll } from './engine.js';
import { getInterpretation } from './interpret.js';
import './styles.css';

/* ---------- 工具 ---------- */
function b64encode(obj) {
  var s = JSON.stringify(obj);
  var bytes = new TextEncoder().encode(s);
  var bin = '';
  bytes.forEach(function (b) { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64decode(str) {
  var s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  var bin = atob(s);
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
}
function money(n) { return (n >= 0 ? '+' : '−') + '¥' + Math.abs(n).toFixed(2); }
function pct(n) { return (n * 100).toFixed(1) + '%'; }
function compact(inp) {
  return {
    v: 1, c: inp.category, p: inp.price_cny, w: inp.weight_g,
    s: inp.shipping, m: inp.markets, g: inp.cogs_cny || 0
  };
}
function expand(o) {
  return {
    category: o.c, price_cny: Number(o.p), weight_g: Number(o.w),
    shipping: o.s, markets: o.m, cogs_cny: o.g || null
  };
}
function statusLabel(s) {
  return {
    effective: '已生效', announced_not_effective: '已宣布 · 未生效',
    scheduled: '已排期', media_report_pending_official: '媒体口径 · 待官方核验'
  }[s] || s;
}
function statusClass(s) {
  return s === 'effective' ? 'st-ok' : (s === 'announced_not_effective' ? 'st-warn' : 'st-muted');
}
function parseHash() {
  var h = (typeof window !== 'undefined' && window.location.hash) || '';
  var m = h.match(/^#\/r\/([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  try { return b64decode(m[1]); } catch (e) { return null; }
}

/* ---------- 小组件 ---------- */
function Bar({ value, max }) {
  var w = max > 0 ? Math.min(100, Math.abs(value) / max * 100) : 0;
  return <div className="bar"><span className={value >= 0 ? 'bar-pos' : 'bar-neg'} style={{ width: w + '%' }} /></div>;
}
function Tag({ children, kind }) { return <span className={'tag ' + (kind || '')}>{children}</span>; }

/* ---------- 输入页 ---------- */
export function InputPanel({ input, setInput, onRun, onDemo }) {
  var toggleMarket = function (id) {
    var has = input.markets.indexOf(id) >= 0;
    var next = has ? input.markets.filter(function (x) { return x !== id; }) : input.markets.concat([id]);
    setInput(Object.assign({}, input, { markets: next }));
  };
  var set = function (k, v) { setInput(Object.assign({}, input, { [k]: v })); };
  return (
    <section className="card input-card">
      <div className="card-head"><h2>① 输入你的商品</h2><span className="muted">四项必填 · 默认全选四市场</span></div>
      <div className="form-grid">
        <label className="field">
          <span>品类</span>
          <select value={input.category} onChange={function (e) { set('category', e.target.value); }}>
            {rules.categories.map(function (c) { return <option key={c.id} value={c.id}>{c.label}</option>; })}
          </select>
          <small>{rules.categories.find(function (c) { return c.id === input.category; }).note}</small>
        </label>
        <label className="field"><span>客单价（人民币 ¥）</span>
          <input type="number" min="1" step="1" value={input.price_cny} onChange={function (e) { set('price_cny', e.target.value); }} />
          <small>含税售价，按示意汇率折算成目的国本币</small>
        </label>
        <label className="field"><span>单件重量（g）</span>
          <input type="number" min="1" step="10" value={input.weight_g} onChange={function (e) { set('weight_g', e.target.value); }} />
          <small>按实际计费重填写；抛货请填体积重</small>
        </label>
        <div className="field"><span>发货方式</span>
          <div className="segmented">
            {rules.shipping_methods.map(function (s) {
              return <button key={s.id} className={input.shipping === s.id ? 'on' : ''} onClick={function () { set('shipping', s.id); }}>{s.label}</button>;
            })}
          </div>
          <small>{rules.shipping_methods.find(function (s) { return s.id === input.shipping; }).note}</small>
        </div>
      </div>
      <div className="field full">
        <span>目标市场（多选）</span>
        <div className="chips">
          {rules.markets.map(function (m) {
            var on = input.markets.indexOf(m.id) >= 0;
            return <button key={m.id} className={'chip ' + (on ? 'on' : '')} onClick={function () { toggleMarket(m.id); }}>{on ? '✓ ' : ''}{m.label}</button>;
          })}
        </div>
      </div>
      <details className="advanced">
        <summary>进阶：单件采购成本（留空则按品类默认比例 {rules.categories.find(function (c) { return c.id === input.category; }).default_cogs_ratio}）</summary>
        <label className="field"><span>采购成本（¥ / 件）</span>
          <input type="number" min="0" step="1" placeholder="留空使用默认比例" value={input.cogs_cny || ''} onChange={function (e) { set('cogs_cny', e.target.value); }} />
          <small>{rules.cogs_disclaimer}</small>
        </label>
      </details>
      <div className="actions">
        <button className="btn primary" onClick={onRun} disabled={input.markets.length === 0}>开始测算 →</button>
        <span className="muted">或用预置案例：</span>
        {rules.demo_cases.map(function (d, i) {
          return <button key={d.id} className="btn ghost" onClick={function () { onDemo(d.input); }}>案例 {i + 1} · {d.label.split(' · ')[0]}</button>;
        })}
      </div>
    </section>
  );
}

/* ---------- 输出页 ---------- */
export function ResultPanel({ result, interp, interpNote, enableLlm, setEnableLlm, shareUrl, onShare, onBack, checked, setChecked }) {
  var [active, setActive] = useState(result.best ? result.best.market_id : result.markets[0].market_id);
  var activeMarket = result.markets.find(function (m) { return m.market_id === active; }) || result.markets[0];
  var maxAbs = Math.max.apply(null, result.markets.map(function (m) { return Math.abs(m.profit_cny); }).concat([1]));

  var allImpacts = [];
  result.markets.forEach(function (m) {
    m.impacts.forEach(function (p) { if (!allImpacts.some(function (x) { return x.id === p.id; })) allImpacts.push(p); });
  });
  allImpacts.sort(function (a, b) { return b.date.localeCompare(a.date); });

  var toggle = function (key) { setChecked(Object.assign({}, checked, { [key]: !checked[key] })); };

  return (
    <div className="result">
      <div className="result-top">
        <button className="btn ghost" onClick={onBack}>← 改参数</button>
        <div className="summary">
          <b>{result.input.category_label}</b> · 客单价 ¥{result.input.price_cny} · {result.input.weight_g}g · {result.input.shipping_label}
          <span className="sep">｜</span> {result.profitable_count}/{result.markets.length} 个市场盈利 · 最佳 <b>{result.best.market_label}</b>
        </div>
      </div>

      <section className="card">
        <div className="card-head"><h2>② 四市场对比仪表盘</h2><span className="muted">红=亏损 · 绿=盈利，数字单位人民币 / 单件</span></div>
        <div className="market-grid">
          {result.markets.map(function (m) {
            var pos = m.profit_cny >= 0;
            return (
              <div key={m.market_id} className={'market-card ' + (pos ? 'pos' : 'neg') + (m.market_id === active ? ' active' : '')} onClick={function () { setActive(m.market_id); }}>
                <div className="mc-head"><b>{m.market_label}</b><Tag kind={pos ? 'tag-pos' : 'tag-neg'}>{pos ? '盈利' : '亏损'}</Tag></div>
                <div className={'mc-profit ' + (pos ? 'pos' : 'neg')}>{money(m.profit_cny)}</div>
                <div className="mc-sub">利润率 {pct(m.margin)}</div>
                <Bar value={m.profit_cny} max={maxAbs} />
                <div className="mc-rows">
                  <div><span>盈亏平衡价</span><b>{m.breakeven_cny === null ? '不可达' : '¥' + m.breakeven_cny}</b></div>
                  <div><span>关税口径</span><b className="tiny">{m.duty_model}</b></div>
                </div>
                {m.pending_scenario && <div className="mc-scenario">若新规生效：{money(m.pending_scenario.profit_cny)}（{money(m.pending_scenario.delta_cny)}）<small>仅情景，未计入左侧</small></div>}
              </div>
            );
          })}
        </div>
      </section>

      <div className="two-col">
        <section className="card">
          <div className="card-head"><h2>③ 成本拆解 · {activeMarket.market_label}</h2><span className="muted">逐项可复算</span></div>
          <table className="tbl">
            <thead><tr><th>项目</th><th>本币 ({activeMarket.currency})</th><th>折人民币</th></tr></thead>
            <tbody>
              {activeMarket.lines.map(function (l) {
                return <tr key={l.key} className={l.key === 'revenue' ? 'row-revenue' : ''}>
                  <td>{l.label}</td><td>{l.local.toFixed(2)}</td><td>¥{l.cny.toFixed(2)}</td>
                </tr>;
              })}
              <tr className="row-total"><td>单件净利</td><td>{activeMarket.profit_local.toFixed(2)}</td><td><b>{money(activeMarket.profit_cny)}</b></td></tr>
            </tbody>
          </table>
          <div className="formula">
            <b>可复算公式</b>　{activeMarket.model.formula}<br />
            <span className="muted">A = {activeMarket.model.A} · B = {activeMarket.model.B} · 盈亏平衡价 = B / A × 汇率</span>
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h2>④ 发货方式建议</h2><span className="muted">同一商品的两条履约路径</span></div>
          <table className="tbl">
            <thead><tr><th>市场</th><th>小包直邮</th><th>海外仓</th><th>差额</th></tr></thead>
            <tbody>
              {result.shipping_comparison.rows.map(function (r) {
                return <tr key={r.market_id}>
                  <td>{r.market_label}</td>
                  <td className={r.direct_profit_cny >= 0 ? 'c-pos' : 'c-neg'}>{money(r.direct_profit_cny)}</td>
                  <td className={r.overseas_profit_cny >= 0 ? 'c-pos' : 'c-neg'}>{money(r.overseas_profit_cny)}</td>
                  <td className={r.delta_cny >= 0 ? 'c-pos' : 'c-neg'}>{money(r.delta_cny)}</td>
                </tr>;
              })}
            </tbody>
          </table>
          <div className="verdict">
            四市场平均，改用<b>{result.shipping_comparison.recommended === 'overseas' ? '海外仓' : '小包直邮'}</b>可让单件净利变化 <b>{money(result.shipping_comparison.avg_delta_cny)}</b>。
            <div className="muted">海外仓需预付头程与仓储、承担滞销风险；销量不稳时不要只看单件数字。</div>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card-head"><h2>⑤ 新规冲击标注</h2><span className="muted">每条带日期、生效状态与出处；未生效政策不计入测算</span></div>
        <div className="timeline">
          {allImpacts.map(function (p) {
            return (
              <div className="tl-item" key={p.id}>
                <div className="tl-date">{p.date}</div>
                <div className="tl-body">
                  <div className="tl-title"><b>{p.title}</b> <Tag kind={statusClass(p.status)}>{statusLabel(p.status)}</Tag> <Tag kind={p.in_calc ? 'tag-calc' : 'tag-nocalc'}>{p.in_calc ? '已计入测算' : '不计入测算'}</Tag></div>
                  <p>{p.detail}</p>
                  <div className="tl-src">出处：{p.sources.length ? p.sources.map(function (s, i) { return <a key={i} href={s.url} target="_blank" rel="noreferrer">{s.publisher}</a>; }) : <span className="muted">交付口令提供，官方出处待补</span>}</div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="two-col">
        <section className="card">
          <div className="card-head"><h2>⑥ 合规 Checklist</h2><span className="muted">按市场勾选，conditional 表示依品类触发</span></div>
          <div className="checklists">
            {result.markets.map(function (m) {
              return <div className="cl-group" key={m.market_id}>
                <b>{m.market_label}</b>
                {m.compliance.map(function (c) {
                  var key = m.market_id + '/' + c.id;
                  return <label key={key} className={'cl-item ' + (checked[key] ? 'done' : '')}>
                    <input type="checkbox" checked={!!checked[key]} onChange={function () { toggle(key); }} />
                    <span>{c.label}</span><Tag kind={c.required === 'required' ? 'tag-req' : 'tag-cond'}>{c.required === 'required' ? '必办' : (c.required === 'conditional' ? '按品类' : '待跟踪')}</Tag>
                  </label>;
                })}
              </div>;
            })}
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>⑦ 人话解读</h2>
            <label className="switch"><input type="checkbox" checked={enableLlm} onChange={function (e) { setEnableLlm(e.target.checked); }} /> 启用 AI 解读（默认关，演示零随机）</label>
          </div>
          <ol className="interpret">
            {(interp || []).map(function (line, i) { return <li key={i}>{line}</li>; })}
          </ol>
          <div className="muted small">{interpNote}</div>
          <div className="share-box">
            <button className="btn primary" onClick={onShare}>生成报告短链 /r/…</button>
            {shareUrl && <div className="share-row"><input readOnly value={shareUrl} onFocus={function (e) { e.target.select(); }} /><button className="btn ghost" onClick={function () { navigator.clipboard && navigator.clipboard.writeText(shareUrl); }}>复制</button></div>}
            <div className="muted small">短链把输入参数编码进 URL，报告页由本地规则表重算，无需后端存储、断网也能打开。</div>
          </div>
        </section>
      </div>

      <ZhihuFooter />
    </div>
  );
}

function ZhihuFooter() {
  return (
    <section className="card">
      <div className="card-head"><h2>延伸阅读 · 知乎跨境话题</h2><span className="muted">规则解读与建议环节的社区语料</span></div>
      <div className="zhihu-links">
        {rules.zhihu_reading.map(function (z) {
          var s = rules.sources.find(function (x) { return x.id === z.id; });
          return s ? <a key={z.id} href={s.url} target="_blank" rel="noreferrer"><b>{z.label}</b><span>{z.use}</span></a> : null;
        })}
      </div>
    </section>
  );
}

/* ---------- 报告页（短链落地，可静态展示） ---------- */
export function ReportPanel({ input, onBack }) {
  var result = computeAll(rules, input);
  if (!result.ok) return <section className="card"><h2>报告参数无效</h2><button className="btn" onClick={onBack}>返回自己算一次</button></section>;
  return (
    <div className="report">
      <section className="card report-head">
        <div className="muted">出海账本 · 独立测算报告</div>
        <h1>{result.input.category_label} · 客单价 ¥{result.input.price_cny}</h1>
        <p>{result.input.weight_g}g · {result.input.shipping_label} · {result.markets.length} 个市场 · 规则表 v{rules.schema_version}（截至 {rules.as_of}）</p>
      </section>
      <section className="card">
        <div className="market-grid">
          {result.markets.map(function (m) {
            return <div key={m.market_id} className={'market-card ' + (m.profit_cny >= 0 ? 'pos' : 'neg')}>
              <div className="mc-head"><b>{m.market_label}</b></div>
              <div className={'mc-profit ' + (m.profit_cny >= 0 ? 'pos' : 'neg')}>{money(m.profit_cny)}</div>
              <div className="mc-sub">利润率 {pct(m.margin)} · 盈亏平衡 ¥{m.breakeven_cny === null ? '不可达' : m.breakeven_cny}</div>
            </div>;
          })}
        </div>
      </section>
      <section className="card">
        <h2>关键新规</h2>
        <ul className="report-tl">
          {rules.policy_timeline.filter(function (p) { return p.in_calc; }).map(function (p) {
            return <li key={p.id}><b>{p.date}</b> {p.title}</li>;
          })}
        </ul>
        <div className="disclaimer">{rules.disclaimer}　{rules.rate_disclaimer}</div>
      </section>
      <ZhihuFooter />
      <div className="center"><button className="btn primary" onClick={onBack}>用我的参数再算一次 →</button></div>
    </div>
  );
}

/* ---------- 主应用 ---------- */
export function App() {
  var [route, setRoute] = useState(parseHash());
  var [input, setInput] = useState({
    category: '3c', price_cny: 80, weight_g: 200,
    shipping: 'direct', markets: rules.markets.map(function (m) { return m.id; }), cogs_cny: ''
  });
  var [result, setResult] = useState(null);
  var [interp, setInterp] = useState([]);
  var [interpNote, setInterpNote] = useState('');
  var [enableLlm, setEnableLlm] = useState(false);
  var [shareUrl, setShareUrl] = useState('');
  var [checked, setChecked] = useState({});
  var [toast, setToast] = useState('');

  useEffect(function () {
    var onHash = function () { var r = parseHash(); setRoute(r); if (r) { setInput(expand(r)); setResult(null); } };
    window.addEventListener('hashchange', onHash);
    return function () { window.removeEventListener('hashchange', onHash); };
  }, []);

  var run = async function (inp) {
    var r = computeAll(rules, inp);
    if (!r.ok) { setToast(r.errors.join('；')); return; }
    setResult(r); setShareUrl(''); setChecked({});
    var it = await getInterpretation(rules, r, enableLlm);
    setInterp(it.lines); setInterpNote(it.note);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // AI 开关切换后，若已在结果页则重新生成解读
  useEffect(function () {
    if (!result) return;
    getInterpretation(rules, result, enableLlm).then(function (it) { setInterp(it.lines); setInterpNote(it.note); });
  }, [enableLlm]); // eslint-disable-line react-hooks/exhaustive-deps

  var doShare = function () {
    if (!result) return;
    var url = window.location.href.split('#')[0] + '#/r/' + b64encode(compact(result.input));
    setShareUrl(url);
    setToast('报告短链已生成，复制后可转发');
  };
  var back = function () { window.location.hash = ''; setRoute(null); setResult(null); setShareUrl(''); };
  var goDemo = function (inp) { setInput(Object.assign({ cogs_cny: '' }, inp)); run(Object.assign({ cogs_cny: '' }, inp)); };

  var stats = useMemo(function () { return rules.industry_stats.slice(0, 4); }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="wrap">
          <div className="brand"><span className="logo">账</span><div><b>出海账本</b><span>CrossBorder Ledger</span></div></div>
          <div className="topmeta"><Tag>知乎黑客松 S3 · AI × 出海</Tag><Tag>规则表 v{rules.schema_version}</Tag><Tag>截至 {rules.as_of}</Tag></div>
        </div>
      </header>

      <div className="wrap">
        <div className="hero">
          <h1>输入一个产品，算清 2026 新规下它卖到哪个市场还能赚钱</h1>
          <p>给深圳 / 大湾区中小跨境卖家的单件利润计算器：关税、VAT、平台佣金、固定处理费、物流，一次算全。</p>
          <div className="stat-row">
            {stats.map(function (s) {
              return <div className="stat" key={s.id}><b>{s.value}</b><span>{s.label}</span></div>;
            })}
          </div>
        </div>

        <div className="disclaimer-bar"><b>测算示意，非税务与合规建议。</b> {rules.rate_disclaimer}；数字全部由本地规则表计算，LLM 只生成解读文字。</div>

        {route ? <ReportPanel input={expand(route)} onBack={back} /> : (
          result ? <ResultPanel result={result} interp={interp} interpNote={interpNote}
            enableLlm={enableLlm} setEnableLlm={setEnableLlm} shareUrl={shareUrl} onShare={doShare}
            onBack={back} checked={checked} setChecked={setChecked} />
            : <InputPanel input={input} setInput={setInput} onRun={function () { run(input); }} onDemo={goDemo} />
        )}

        <footer className="footer">
          <div>规则表 {rules.sources.length} 条出处 · {rules.policy_timeline.length} 条政策时间线 · {rules.categories.length} 品类 × {rules.markets.length} 市场 × {rules.shipping_methods.length} 履约方式</div>
          <div className="muted">{rules.disclaimer}</div>
          <div><a href="https://github.com/Xiangqinqin/crossborder-ledger" target="_blank" rel="noreferrer">GitHub 仓库与规则表来源说明 →</a></div>
        </footer>
      </div>
      {toast && <div className="toast" onClick={function () { setToast(''); }}>{toast} ×</div>}
    </div>
  );
}

// SSR 自检（scripts/selfcheck-ui.mjs）会导入 App 而不挂载 DOM
if (typeof document !== 'undefined' && document.getElementById('root')) {
  createRoot(document.getElementById('root')).render(<App />);
}
