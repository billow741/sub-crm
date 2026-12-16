// JSX 未定义组件检查（包A：Settings AlertTriangle 未导入白屏的防回归）。
// 现行 eslint 配置不查 JSX 标识符 no-undef，本脚本补位：
// 收集每文件 import 名 + 顶层/局部声明名，与大写 JSX 标签比对，未声明即报错退出 1。
// 用法：node scripts/check-jsx-undef.mjs [目录，默认 src]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] || 'src';
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(jsx|js)$/.test(name)) files.push(p);
  }
})(root);

let bad = 0;
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const declared = new Set(['React', 'Fragment']);
  for (const m of src.matchAll(/import\s+([A-Za-z_$][\w$]*)\s*(?:,|from)/g)) declared.add(m[1]);
  for (const m of src.matchAll(/import\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) declared.add(name);
    }
  }
  for (const m of src.matchAll(/(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1]);
  for (const m of src.matchAll(/\(\{\s*([A-Za-z_$][\w$]*)/g)) declared.add(m[1]); // 解构参数首项
  for (const m of src.matchAll(/,\s*([A-Z][\w$]*)\s*(?=[,)=}])/g)) declared.add(m[1]); // 参数/解构中的组件名
  for (const m of src.matchAll(/\(\s*([A-Z][\w$]*)\s*(?=[,)])/g)) declared.add(m[1]); // 函数参数组件
  const used = new Set();
  for (const m of src.matchAll(/<([A-Z][\w$]*)(?=[\s/>])/g)) used.add(m[1]);
  for (const name of used) {
    if (!declared.has(name)) {
      console.error(`${file}: JSX 组件 <${name}> 未导入/未声明`);
      bad++;
    }
  }
}
if (bad) { console.error(`共 ${bad} 处未定义 JSX 组件`); process.exit(1); }
console.log(`JSX 未定义检查通过（${files.length} 文件）`);
