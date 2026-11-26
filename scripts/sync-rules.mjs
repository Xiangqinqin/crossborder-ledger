/**
 * 同步规则表：public/data/rules.json 是唯一人工策展源，
 * 生成本文件供 Vite 构建期内联（运行期零网络、零 fetch）。
 * 运行：npm run sync
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'public/data/rules.json');
const dest = path.join(root, 'src/rules.js');
const rules = JSON.parse(fs.readFileSync(src, 'utf8'));
const out = '/* 自动生成，请勿手改；策展源为 public/data/rules.json */\nexport default ' + JSON.stringify(rules, null, 2) + ';\n';
fs.writeFileSync(dest, out, 'utf8');
console.log('SYNCED src/rules.js  ' + fs.statSync(dest).size + ' bytes  (schema ' + rules.schema_version + ')');
