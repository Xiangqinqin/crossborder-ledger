/**
 * 出海账本 · 纯本地计算引擎（零依赖、零网络、零 LLM）
 *
 * 答辩防线：所有数字由 public/data/rules.json 规则表经本文件算出，可逐项复算。
 * 线性模型（全部按目的国本币计价，最后按示意汇率折人民币）：
 *
 *   cogs       = c·p + g          c=成本比例 / g=固定采购成本折算
 *   duty       = d·p + f          d=从价税率 / f=按件固定关税
 *   logistics  = L                由重量与发货方式决定
 *   handling   = H                按件固定处理费
 *   vat        = v·(p + duty + L) 或 v·p（由 rules.json 的 vat.base 决定）
 *   commission = k·p
 *
 *   profit(p) = A·p − B
 *   A = 1 − c − d − v_lin − k
 *   B = g + f + v_const + H + L
 *   盈亏平衡客单价 p* = B / A  （A > 0 时）
 *
 * 该文件不引用 DOM、不引用 React、不发起任何网络请求；Node 与浏览器均可直接运行。
 */

var EPS = 1e-9;

function round(n, digits) {
  var f = Math.pow(10, digits === undefined ? 2 : digits);
  return Math.round((n + Number.EPSILON) * f) / f;
}

function findById(list, id) {
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

export function findSource(rules, id) {
  return findById(rules.sources || [], id) || null;
}

export function findPolicy(rules, id) {
  return findById(rules.policy_timeline || [], id) || null;
}

export function validateInput(rules, input) {
  var errors = [];
  if (!input) return ['缺少输入'];
  if (!findById(rules.categories, input.category)) errors.push('未知品类：' + input.category);
  if (!(Number(input.price_cny) > 0)) errors.push('客单价必须为正数');
  if (!(Number(input.weight_g) > 0)) errors.push('单件重量必须为正数');
  if (input.shipping !== 'direct' && input.shipping !== 'overseas') errors.push('未知发货方式：' + input.shipping);
  if (!Array.isArray(input.markets) || input.markets.length === 0) errors.push('至少选择一个目标市场');
  if (input.cogs_cny !== undefined && input.cogs_cny !== null && !(Number(input.cogs_cny) >= 0)) errors.push('采购成本不能为负');
  return errors;
}

/** 单个市场的成本拆解与线性系数 */
function marketModel(rules, input, marketId, shipping) {
  var market = findById(rules.markets, marketId);
  var cat = findById(rules.categories, input.category);
  if (!market || !cat) return null;

  var fx = market.fx_to_cny;
  var P = Number(input.price_cny);
  var W = Number(input.weight_g);
  var p = P / fx;
  var v = market.vat.rate;
  var k = market.platform.rate;
  var H = market.handling.flat_local;
  var logi = market.logistics[shipping];
  var L = logi.base_local + W * logi.per_gram_local;

  // 采购成本：默认按品类比例；进阶允许按固定单件成本覆盖
  var c = 0, g = 0;
  if (input.cogs_cny !== undefined && input.cogs_cny !== null && input.cogs_cny !== '') {
    g = Number(input.cogs_cny) / fx;
  } else {
    c = cat.default_cogs_ratio;
  }

  // 关税：exempt / flat_per_item / advalorem
  var dutyCfg = market.duty[shipping] || market.duty.direct;
  var d = 0, f = 0, dutyLabel;
  if (dutyCfg.model === 'exempt' && p <= (dutyCfg.threshold_local || market.duty.threshold_local || 0)) {
    dutyLabel = '阈值内免关税';
  } else if (dutyCfg.model === 'flat_per_item' && p < (dutyCfg.threshold_local || market.duty.threshold_local || Infinity)) {
    f = dutyCfg.flat_local;
    dutyLabel = '按件/按类固定关税 ' + market.currency + ' ' + dutyCfg.flat_local;
  } else {
    d = cat.duty_sample;
    dutyLabel = '从价 ' + round(cat.duty_sample * 100, 1) + '%（' + rules.rate_disclaimer + '）';
  }

  // VAT 计税基数
  var v_lin, v_const;
  if (market.vat.base === 'price_only') {
    v_lin = v;
    v_const = 0;
  } else {
    v_lin = v * (1 + d);
    v_const = v * (f + L);
  }

  var A = 1 - c - d - v_lin - k;
  var B = g + f + v_const + H + L;

  return {
    market: market, cat: cat, fx: fx, shipping: shipping,
    p: p, c: c, g: g, d: d, f: f, v: v, v_lin: v_lin, v_const: v_const,
    k: k, H: H, L: L, A: A, B: B, dutyLabel: dutyLabel
  };
}

/** 按线性模型计算某市场在给定客单价下的逐项金额（本币） */
function breakdown(m, p) {
  var cogs = m.c * p + m.g;
  var duty = m.d * p + m.f;
  var logistics = m.L;
  var handling = m.H;
  var vat = m.v_lin * p + m.v_const;
  var commission = m.k * p;
  var profit = p - cogs - duty - vat - commission - handling - logistics;
  return {
    revenue: p, cogs: cogs, duty: duty, vat: vat,
    commission: commission, handling: handling, logistics: logistics,
    profit: profit, margin: p > 0 ? profit / p : 0
  };
}

function toCny(m, amount) {
  return amount * m.fx;
}

/** 计算一个市场 */
export function computeMarket(rules, input, marketId, shippingOverride) {
  var shipping = shippingOverride || input.shipping;
  var m = marketModel(rules, input, marketId, shipping);
  if (!m) return null;

  var b = breakdown(m, m.p);
  var breakevenLocal = m.A > EPS ? m.B / m.A : null;
  var breakevenCny = breakevenLocal === null ? null : breakevenLocal * m.fx;

  var items = [
    ['revenue', '售价'], ['cogs', '采购成本'], ['duty', '关税'], ['vat', m.market.vat.label],
    ['commission', m.market.platform.label], ['handling', m.market.handling.label], ['logistics', '物流成本']
  ];
  var lines = items.map(function (it) {
    return {
      key: it[0], label: it[1],
      local: round(b[it[0]], 2), cny: round(toCny(m, b[it[0]]), 2)
    };
  });

  var impacts = (m.market.impact_tags || []).map(function (id) {
    var pol = findPolicy(rules, id);
    return pol ? {
      id: pol.id, date: pol.date, title: pol.title, status: pol.status,
      in_calc: pol.in_calc, detail: pol.detail,
      sources: (pol.source_ids || []).map(function (s) { return findSource(rules, s); }).filter(Boolean)
    } : null;
  }).filter(Boolean);

  var result = {
    market_id: m.market.id,
    market_label: m.market.label,
    currency: m.market.currency,
    fx_to_cny: m.fx,
    shipping: shipping,
    duty_model: m.dutyLabel,
    price_local: round(m.p, 2),
    profit_local: round(b.profit, 2),
    profit_cny: round(toCny(m, b.profit), 2),
    margin: round(b.margin, 4),
    breakeven_local: breakevenLocal === null ? null : round(breakevenLocal, 2),
    breakeven_cny: breakevenCny === null ? null : round(breakevenCny, 2),
    breakeven_gap_cny: breakevenCny === null ? null : round(breakevenCny - Number(input.price_cny), 2),
    lines: lines,
    compliance: m.market.compliance || [],
    impacts: impacts,
    notes: m.market.notes || '',
    model: {
      A: round(m.A, 6), B: round(m.B, 6),
      formula: 'profit(p) = A·p − B；A = 1 − c − d − v_lin − k，B = g + f + v_const + H + L'
    }
  };

  // 未生效政策的影子情景：只对比展示，绝不混入现行净利润
  var sc = m.market.scenario_pending;
  if (sc && sc.in_calc === false) {
    var m2 = marketModel(rules, input, marketId, shipping);
    m2.d += sc.extra_duty_rate; // 仅影子情景：假设关税豁免取消后按 8% 从价计征
    if (m2.market.vat.base === 'price_only') {
      m2.v_lin = m2.v; m2.v_const = 0;
    } else {
      m2.v_lin = m2.v * (1 + m2.d);
      m2.v_const = m2.v * (m2.f + m2.L);
    }
    m2.A = 1 - m2.c - m2.d - m2.v_lin - m2.k;
    m2.B = m2.g + m2.f + m2.v_const + m2.H + m2.L;
    var b2 = breakdown(m2, m2.p);
    result.pending_scenario = {
      id: sc.id, label: sc.label, extra_duty_rate: sc.extra_duty_rate,
      profit_cny: round(toCny(m2, b2.profit), 2),
      delta_cny: round(toCny(m2, b2.profit) - toCny(m, b.profit), 2),
      note: sc.note, in_calc: false,
      sources: (sc.source_ids || []).map(function (s) { return findSource(rules, s); }).filter(Boolean)
    };
  }

  return result;
}

/** 发货方式对比：同一输入分别按直邮 / 海外仓计算 */
function shippingComparison(rules, input, marketIds) {
  var rows = marketIds.map(function (id) {
    var d = computeMarket(rules, input, id, 'direct');
    var o = computeMarket(rules, input, id, 'overseas');
    var delta = o.profit_cny - d.profit_cny;
    return {
      market_id: id, market_label: d.market_label,
      direct_profit_cny: d.profit_cny, overseas_profit_cny: o.profit_cny,
      delta_cny: round(delta, 2),
      better: delta > 0.5 ? 'overseas' : (delta < -0.5 ? 'direct' : 'tie')
    };
  });
  var avg = rows.reduce(function (s, r) { return s + r.delta_cny; }, 0) / rows.length;
  return { rows: rows, avg_delta_cny: round(avg, 2), recommended: avg > 0.5 ? 'overseas' : 'direct' };
}

/** 完整计算：四市场对比 + 盈亏平衡 + 发货建议 + 新规标注 */
export function computeAll(rules, input) {
  var errors = validateInput(rules, input);
  if (errors.length) return { ok: false, errors: errors };

  var ids = input.markets;
  var rows = ids.map(function (id) { return computeMarket(rules, input, id); }).filter(Boolean);
  var sorted = rows.slice().sort(function (a, b) { return b.profit_cny - a.profit_cny; });
  var profitable = rows.filter(function (r) { return r.profit_cny > 0; });

  var comparison = shippingComparison(rules, input, ids);
  var marketMap = {};
  rules.markets.forEach(function (m) { marketMap[m.id] = m; });

  return {
    ok: true,
    input: {
      category: input.category,
      category_label: findById(rules.categories, input.category).label,
      price_cny: Number(input.price_cny),
      weight_g: Number(input.weight_g),
      shipping: input.shipping,
      shipping_label: findById(rules.shipping_methods, input.shipping).label,
      cogs_cny: input.cogs_cny === undefined || input.cogs_cny === null || input.cogs_cny === ''
        ? null : Number(input.cogs_cny),
      markets: ids
    },
    markets: rows,
    ranking: sorted.map(function (r) { return { market_id: r.market_id, label: r.market_label, profit_cny: r.profit_cny }; }),
    best: sorted[0] || null,
    worst: sorted[sorted.length - 1] || null,
    profitable_count: profitable.length,
    shipping_comparison: comparison,
    audit: {
      rules_version: rules.schema_version,
      as_of: rules.as_of,
      disclaimer: rules.disclaimer,
      rate_disclaimer: rules.rate_disclaimer,
      cogs_disclaimer: rules.cogs_disclaimer,
      formula: 'profit(p) = A·p − B；盈亏平衡 p* = B / A',
      engine: 'src/engine.js（纯本地 JS，无 LLM 参与）'
    }
  };
}

/** 模板化解读：LLM 故障 / 未接入时的确定性降级，演示路径零随机 */
export function templateInterpretation(rules, result) {
  if (!result || !result.ok) return ['输入有误，请检查品类、客单价与重量。'];
  var s = [];
  var best = result.best, worst = result.worst;
  var money = function (n) { return (n >= 0 ? '+' : '') + '¥' + round(n, 2); };

  s.push('在 ¥' + result.input.price_cny + ' 客单价、' + result.input.weight_g + 'g、' +
    result.input.shipping_label + ' 的条件下，' + result.markets.length + ' 个市场中有 ' +
    result.profitable_count + ' 个仍为正利润。');

  if (best) {
    s.push('表现最好的是' + best.market_label + '：单件净利 ' + money(best.profit_cny) +
      '（利润率 ' + round(best.margin * 100, 1) + '%）；' +
      (best.breakeven_cny === null
        ? '当前成本结构下不存在可盈亏平衡的定价，建议直接放弃该定价带。'
        : '盈亏平衡客单价为 ¥' + best.breakeven_cny + '，当前定价' +
          (best.breakeven_gap_cny > 0 ? '还差 ¥' + round(best.breakeven_gap_cny, 2) + ' 才不亏。' : '已高于该线。')));
  }
  if (worst && worst.market_id !== (best && best.market_id)) {
    s.push('最吃力的是' + worst.market_label + '：单件净利 ' + money(worst.profit_cny) +
      '，主要由' + (worst.lines.find(function (l) { return l.key === 'logistics'; }) || {}).label +
      '与新增税费共同挤压。');
  }

  var cmp = result.shipping_comparison;
  var method = cmp.recommended === 'overseas' ? '海外仓' : '小包直邮';
  s.push('按四市场平均，改用' + method + '可让单件净利变化 ' + money(cmp.avg_delta_cny) +
    '；海外仓还会带来备货资金占用与滞销风险，需结合销量稳定性判断。');

  s.push('注意欧盟列：2026-07-01 起过渡期按商品类别固定征 €3，已计入本次测算；英国 135 英镑豁免目前仅「宣布取消」尚未生效，本表按现行规则计算并单列影子情景。以上为测算示意，非税务与合规建议，实际税率以 HS 编码归类、目的国当期法规与平台账单为准。');
  return s;
}
