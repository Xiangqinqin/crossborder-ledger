/**
 * 出海账本 · 引导式问诊引擎（零依赖、零网络、零随机）
 *
 * 与 engine.js 分工：
 *   engine.js  只算钱，输入不变、公式不变，不碰本文件。
 *   advisor.js 只答「我这一单会撞上哪些法规卡点、哪些文化雷区」，
 *              输入是「市场 + 品类 + 商品特征 + 我担心什么」，输出只列命中的规则。
 *
 * 设计原则：不做整表平铺。每条规则带触发条件；未命中的规则被收起，
 * 并在结果里给出 hidden_count，让用户知道「系统替我过滤掉了多少无关条目」。
 * 文化提示一律为定性参考，不是法规，也不是统计结论。
 */
function byId(list, id) {
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}
function uniq(arr) {
  var out = [];
  arr.forEach(function (x) { if (x && out.indexOf(x) < 0) out.push(x); });
  return out;
}
function sevRank(s) { return s === 'blocker' ? 0 : (s === 'high' ? 1 : 2); }
function riskRank(s) { return s === 'high' ? 0 : (s === 'medium' ? 1 : 2); }

var KIND_LABEL = {
  tax: '税', customs: '通关', market_access: '准入',
  certification: '认证', labeling: '标签', listing: '上架', data: '数据'
};
var SEV_LABEL = { blocker: '必须先办', high: '重点核对', medium: '留意跟踪' };

function resolveSources(rules, ids) {
  return (ids || []).map(function (id) {
    var s = byId(rules.sources || [], id);
    return s ? { id: s.id, title: s.title, publisher: s.publisher, url: s.url } : null;
  }).filter(Boolean);
}

/** 判断某条规则是否被这一次输入触发，并给出「为什么会出现」的白话说明 */
function matchTrigger(rules, gate, input) {
  var t = gate.trigger || {};
  var why = [];
  if (t.always) return { hit: true, why: ['这项是所有商品都要办的基础项'] };

  if (t.categories && t.categories.length) {
    if (t.categories.indexOf(input.category) < 0) return { hit: false, why: [] };
    var cat = byId(rules.categories, input.category);
    why.push('因为你选的品类是「' + (cat ? cat.label : input.category) + '」');
  }
  if (t.traits && t.traits.length) {
    var chosen = input.traits || [];
    var inter = t.traits.filter(function (x) { return chosen.indexOf(x) >= 0; });
    if (!inter.length) return { hit: false, why: [] };
    why.push('因为你勾了「' + inter.map(function (x) {
      var tr = byId(rules.product_traits || [], x);
      return tr ? tr.label : x;
    }).join('、') + '」');
  }
  if (t.shipping && t.shipping.length) {
    if (t.shipping.indexOf(input.shipping) < 0) return { hit: false, why: [] };
    var sm = byId(rules.shipping_methods, input.shipping);
    why.push('因为你走的是「' + (sm ? sm.label : input.shipping) + '」');
  }
  if (!why.length) return { hit: true, why: ['这项是所有商品都要办的基础项'] };
  return { hit: true, why: why };
}

/** 关注点决定排序权重：你最怕什么，什么就排前面 */
function concernBoost(rules, gate, concerns) {
  var boost = 0;
  (concerns || []).forEach(function (cid) {
    var c = byId(rules.concerns || [], cid);
    if (c && (c.boost || []).indexOf(gate.kind) >= 0) boost -= 10;
  });
  return boost;
}

/** 单个市场的问诊结果 */
export function adviseMarket(rules, input, marketId) {
  var market = byId(rules.markets, marketId);
  if (!market) return { ok: false, error: '未知市场：' + marketId };

  var gates = [], hidden = 0;
  (rules.compliance_gates || []).forEach(function (g) {
    if (g.market !== marketId) return;
    var m = matchTrigger(rules, g, input);
    if (!m.hit) { hidden++; return; }
    gates.push({
      id: g.id, market: marketId, market_label: market.label,
      title: g.title, kind: g.kind, kind_label: KIND_LABEL[g.kind] || g.kind,
      severity: g.severity, severity_label: SEV_LABEL[g.severity] || g.severity,
      status: g.status, in_calc: !!g.in_calc,
      what: g.what, action: g.action, cost_note: g.cost_note,
      matched_by: m.why,
      policy_id: g.policy_id || null,
      sources: resolveSources(rules, g.source_ids)
    });
  });

  gates.sort(function (a, b) {
    var d = sevRank(a.severity) - sevRank(b.severity);
    if (d) return d;
    d = concernBoost(rules, a, input.concerns) - concernBoost(rules, b, input.concerns);
    if (d) return d;
    return a.id.localeCompare(b.id);
  });

  var cp = (rules.culture_profiles || []).find(function (c) { return c.market === marketId; }) || null;
  var culture = null;
  if (cp) {
    var chosen = input.traits || [];
    var hits = (cp.avoid || []).filter(function (a) {
      return (a.traits || []).some(function (t) { return chosen.indexOf(t) >= 0; });
    }).map(function (a) {
      return {
        aspect: a.aspect, tip: a.tip, risk: a.risk,
        sources: resolveSources(rules, a.source_ids)
      };
    });
    hits.sort(function (a, b) { return riskRank(a.risk) - riskRank(b.risk); });
    var topRisk = hits.length ? hits[0].risk : 'low';
    culture = {
      market: marketId, market_label: market.label,
      summary: cp.summary,
      preferences: (cp.preferences || []).map(function (p) {
        return { aspect: p.aspect, tip: p.tip, sources: resolveSources(rules, p.source_ids) };
      }),
      avoid: (cp.avoid || []).map(function (a) {
        return { aspect: a.aspect, tip: a.tip, risk: a.risk, sources: resolveSources(rules, a.source_ids) };
      }),
      design_advice: cp.design_advice || [],
      market_choice: cp.market_choice,
      hits: hits,
      risk_level: topRisk,
      disclaimer: rules.culture_disclaimer || ''
    };
  }

  var blockers = gates.filter(function (g) { return g.severity === 'blocker'; }).length;
  var highs = gates.filter(function (g) { return g.severity === 'high'; }).length;
  return {
    ok: true,
    market_id: marketId, market_label: market.label,
    gates: gates,
    hidden_count: hidden,
    culture: culture,
    blocker_count: blockers,
    high_count: highs,
    culture_risk: culture ? culture.risk_level : 'low'
  };
}

/** 全量问诊：按用户选中的市场逐一给出个性化结果 */
export function advise(rules, input) {
  var ids = (input && input.markets) || [];
  var perMarket = ids.map(function (id) { return adviseMarket(rules, input, id); }).filter(function (x) { return x.ok; });

  var allGates = [];
  perMarket.forEach(function (p) { p.gates.forEach(function (g) { allGates.push(g); }); });
  allGates.sort(function (a, b) {
    var d = sevRank(a.severity) - sevRank(b.severity);
    if (d) return d;
    d = concernBoost(rules, a, input.concerns) - concernBoost(rules, b, input.concerns);
    if (d) return d;
    return a.market.localeCompare(b.market) || a.id.localeCompare(b.id);
  });

  // 先办三件事：把「必须先办」按市场打散，避免三条全是同一个国家
  var priorities = [], used = {};
  allGates.forEach(function (g) {
    if (priorities.length >= 3) return;
    if (g.severity === 'medium') return;
    if (used[g.market] && priorities.length < 2) return;
    priorities.push(g); used[g.market] = true;
  });
  allGates.forEach(function (g) {
    if (priorities.length >= 3) return;
    if (priorities.some(function (p) { return p.id === g.id; })) return;
    priorities.push(g);
  });

  // 用户明确说「最怕文化踩雷」时，把最高危文化提示插到行动清单最前
  var careCulture = (input.concerns || []).indexOf('culture') >= 0;
  var cultureAlerts = [];
  if (careCulture) {
    perMarket.forEach(function (p) {
      if (!p.culture) return;
      p.culture.hits.forEach(function (h) {
        if (h.risk === 'high') cultureAlerts.push({
          market_label: p.market_label, aspect: h.aspect, tip: h.tip
        });
      });
    });
    cultureAlerts = cultureAlerts.slice(0, 2);
  }

  var totalHidden = perMarket.reduce(function (s, p) { return s + p.hidden_count; }, 0);
  var traitLabels = (input.traits || []).map(function (t) {
    var tr = byId(rules.product_traits || [], t);
    return tr ? tr.label : t;
  });
  var concernLabels = (input.concerns || []).map(function (c) {
    var ob = byId(rules.concerns || [], c);
    return ob ? ob.label : c;
  });

  return {
    ok: true,
    scope: {
      category: input.category,
      category_label: (byId(rules.categories, input.category) || {}).label || input.category,
      shipping: input.shipping,
      shipping_label: (byId(rules.shipping_methods, input.shipping) || {}).label || input.shipping,
      traits: uniq(input.traits || []),
      trait_labels: traitLabels,
      concerns: uniq(input.concerns || []),
      concern_labels: concernLabels,
      markets: ids
    },
    by_market: perMarket,
    gates: allGates,
    priorities: priorities,
    culture_alerts: cultureAlerts,
    hidden_count: totalHidden,
    gate_count: allGates.length,
    blocker_count: allGates.filter(function (g) { return g.severity === 'blocker'; }).length,
    in_calc_count: allGates.filter(function (g) { return g.in_calc; }).length,
    market_fit: perMarket.map(function (p) {
      return {
        market_id: p.market_id, market_label: p.market_label,
        gate_count: p.gates.length, blocker_count: p.blocker_count,
        culture_risk: p.culture_risk,
        verdict: p.blocker_count >= 3 ? '准入手续多' : (p.blocker_count >= 1 ? '有必办项' : '基础项为主')
      };
    }),
    culture_disclaimer: rules.culture_disclaimer || ''
  };
}

export { KIND_LABEL, SEV_LABEL, matchTrigger };
