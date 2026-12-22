// sync-stage-report-render — 把共享渲染源 src/shared/stageReportRender.js
// 内联进家长端 parent-portal/index.html 的生成区，防止管理端与家长端
// 报告渲染漂移（2026-12-22 Roger 定：两端一模一样）。
//
// 用法：
//   node scripts/sync-stage-report-render.mjs          # 同步（改共享源后必跑）
//   node scripts/sync-stage-report-render.mjs --check  # 只校验，未同步则退出码 1
//
// 家长端生成区标记（勿手改区内内容）：
//   /* STAGE-REPORT-RENDER:BEGIN ... */
//   ...生成内容...
//   /* STAGE-REPORT-RENDER:END */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcPath = join(root, 'src/shared/stageReportRender.js');
const parentPath = join(root, 'parent-portal/index.html');
const BEGIN = '/* STAGE-REPORT-RENDER:BEGIN 由 scripts/sync-stage-report-render.mjs 从 src/shared/stageReportRender.js 生成，勿手改 */';
const END = '/* STAGE-REPORT-RENDER:END */';

const source = readFileSync(srcPath, 'utf8');
if (source.includes('</script>')) {
  console.error('共享渲染源含 </script>，不能内联进家长端单文件');
  process.exit(1);
}
// ESM → 家长端经典脚本：去掉 export 前缀，挂到 window 供页面调用。
const inlined = source.replace(/^export (const|function)/gm, '$1')
  + '\nwindow.renderStageReportHtml = renderStageReportHtml;\n'
  + 'window.renderStageReportPosterHtml = renderStageReportPosterHtml;\n'
  + 'window.STAGE_REPORT_CSS = STAGE_REPORT_CSS;\n';
const block = `${BEGIN}\n${inlined}${END}`;

const parent = readFileSync(parentPath, 'utf8');
const beginAt = parent.indexOf('/* STAGE-REPORT-RENDER:BEGIN');
const endAt = parent.indexOf(END);
if (beginAt === -1 || endAt === -1 || endAt < beginAt) {
  console.error('parent-portal/index.html 缺少 STAGE-REPORT-RENDER 生成区标记');
  process.exit(1);
}
const current = parent.slice(beginAt, endAt + END.length);
if (process.argv.includes('--check')) {
  if (current !== block) {
    console.error('家长端生成区与共享渲染源不一致：请运行 node scripts/sync-stage-report-render.mjs');
    process.exit(1);
  }
  console.log('stage report render sync check ok');
} else if (current === block) {
  console.log('stage report render already in sync');
} else {
  writeFileSync(parentPath, parent.slice(0, beginAt) + block + parent.slice(endAt + END.length));
  console.log('stage report render synced into parent-portal/index.html');
}
