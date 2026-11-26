/**
 * 前端渲染契约自检：用 React 服务端渲染真实组件，验证输入页 / 结果页 / 报告页三个视图。
 * 本机无头浏览器启动受限，此脚本提供可复现的替代验证（不依赖浏览器、不依赖网络）。
 * 运行：npm run selfcheck:ui
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, '_ssr-check.mjs');
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')); }
}

try {
  await esbuild.build({
    entryPoints: [path.join(root, 'src/main.jsx')],
    outfile: tmp, bundle: true, format: 'esm', platform: 'node',
    jsx: 'transform', loader: { '.css': 'empty' },
    external: ['react', 'react-dom', 'react-dom/client'], logLevel: 'silent'
  });

  global.window = {
    location: { hash: '', href: 'http://localhost/' },
    addEventListener: function () {}, removeEventListener: function () {}, scrollTo: function () {}
  };
  // Node 22 的 global.navigator 是只读 getter；SSR 不会触发 clipboard，无需桩。

  const mod = await import('file://' + tmp.replace(/\\/g, '/') + '?v=' + Date.now());
  const rules = JSON.parse(fs.readFileSync(path.join(root, 'public/data/rules.json'), 'utf8'));
  const { computeAll, templateInterpretation } = await import('../src/engine.js');
  const input = rules.demo_cases[0].input;
  const result = computeAll(rules, input);
  const interp = templateInterpretation(rules, result);

  console.log('=== 1. 输入页（App 默认路由） ===');
  const h1 = renderToStaticMarkup(React.createElement(mod.App));
  check('标题与定位渲染', h1.includes('出海账本') && h1.includes('算清 2026 新规'));
  check('表单四项齐备', ['品类', '客单价', '单件重量', '发货方式'].every(s => h1.includes(s)));
  check('四市场默认全选', rules.markets.every(m => h1.includes(m.label)));
  check('三个演示案例按钮', rules.demo_cases.every((d, i) => h1.includes('案例 ' + (i + 1))));
  check('免责声明可见', h1.includes('非税务与合规建议'));
  check('开场数据可见', h1.includes('2845 亿元') && h1.includes('超 12 万家'));
  check('无 undefined / NaN', !h1.includes('undefined') && !h1.includes('NaN'));

  console.log('=== 2. 结果页（ResultPanel） ===');
  const h2 = renderToStaticMarkup(React.createElement(mod.ResultPanel, {
    result, interp, interpNote: '确定性模板解读（演示模式）',
    enableLlm: false, setEnableLlm: function () {}, shareUrl: '',
    onShare: function () {}, onBack: function () {}, checked: {}, setChecked: function () {}
  }));
  check('四市场卡片全部渲染', rules.markets.every(m => h2.includes(m.label)));
  check('对比仪表盘标题', h2.includes('四市场对比仪表盘'));
  check('新规冲击标注与出处链接', h2.includes('新规冲击标注') && h2.includes('出处：') && h2.includes('ccpitzj.gov.cn'));
  check('欧盟 €3 标注', h2.includes('每类商品固定征 €3') || h2.includes('€3'));
  check('英国未生效状态可见', h2.includes('已宣布 · 未生效') && h2.includes('不计入测算'));
  check('发货方式建议', h2.includes('发货方式建议') && h2.includes('小包直邮'));
  check('合规 checklist', h2.includes('合规 Checklist') && h2.includes('IOSS'));
  check('解读 3–5 句渲染', interp.length >= 3 && interp.length <= 5 && h2.includes(interp[0].slice(0, 12)));
  check('可复算公式', h2.includes('profit(p) = A·p − B'));
  check('知乎回流', h2.includes('延伸阅读 · 知乎跨境话题'));
  check('无 undefined / NaN', !h2.includes('undefined') && !h2.includes('NaN'));

  console.log('=== 3. 报告页（短链落地） ===');
  const compact = { v: 1, c: input.category, p: input.price_cny, w: input.weight_g, s: input.shipping, m: input.markets, g: 0 };
  let bin = ''; new TextEncoder().encode(JSON.stringify(compact)).forEach(b => { bin += String.fromCharCode(b); });
  const code = Buffer.from(bin, 'binary').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  global.window.location.hash = '#/r/' + code;
  const h3 = renderToStaticMarkup(React.createElement(mod.App));
  check('短链路由命中报告页', h3.includes('独立测算报告'));
  check('报告页四市场', rules.markets.every(m => h3.includes(m.label)));
  check('报告页关键新规', h3.includes('关键新规') && h3.includes('2026-07-01'));
  check('报告页免责', h3.includes('非税务与合规建议'));
  check('报告页知乎回流', h3.includes('延伸阅读 · 知乎跨境话题'));
  check('无 undefined / NaN', !h3.includes('undefined') && !h3.includes('NaN'));
  global.window.location.hash = '';

  console.log('=== 4. 构建产物与凭证 ===');
  const distHtml = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  check('dist/index.html 引用打包 JS', /assets\/index-.*\.js/.test(distHtml));
  check('dist 含规则表与保底页', fs.existsSync(path.join(root, 'dist/data/rules.json')) && fs.existsSync(path.join(root, 'dist/standalone.html')));
  const all = h1 + h2 + h3 + distHtml;
  check('渲染产物无密钥', !/ghp_[A-Za-z0-9]{20,}|ark-[0-9a-f]{8}-|tsk_[A-Za-z0-9]{20,}/.test(all));
} catch (e) {
  fail++;
  console.log('  ERROR  ' + (e && e.stack ? e.stack.slice(0, 700) : String(e)));
} finally {
  if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
}

console.log('\n=== RESULT: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail === 0 ? 0 : 1);
