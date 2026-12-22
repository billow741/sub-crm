// stageReportRender — 阶段评估报告共享渲染源（2026-12-22，Roger 定：
// 智能教研预览与家长端显示一模一样；同日 C 包呈现重排 + 海报喜报版；
// 同日晚新口径：报告以赞扬和鼓励为主，不做详细对账式内容）。
//
// 一份纯 JS 渲染函数 + CSS 字符串，同时供两端使用，禁止在任一端另写
// 一套报告 HTML：
// - 管理端（React）：import { renderStageReportHtml,
// renderStageReportPosterHtml} 后用 dangerouslySetInnerHTML 注入。
// - 家长端（parent-portal/index.html 单文件）：由
// scripts/sync-stage-report-render.mjs 把本文件内联进生成区
// （STAGE-REPORT-RENDER:BEGIN/END 标记之间），改本文件后必须重跑
// 同步脚本；脚本 --check 可校验两处未漂移。
//
// 赞扬鼓励口径（2026-12-22 晚 Roger 定，supersede C 包对账式呈现）：
// - 只保留：姓名/阶段 → 一句话夸夸（summary 首句，不展开补充段）→
// 看得见的进步（≤3，insights/strengths 合并去重，单条截短）→
// 还在练习中只正向轻描一句、不列弱项细节 → 鼓励寄语 → 录播。
// - 数据对账一律隐藏：数据格（节数/词汇数）、五维评分/雷达/样本
// 节数、阶段节次范围、下一阶段课堂目标与在家任务都不再展示
// （后端字段照旧下发，只是不渲染，不编也不报数）。
// - 海报只做喜报版：姓名/阶段/一句话夸夸/进步/品牌，不含五维、
// 弱项、家庭建议、录播链接与 NEW 角标，姓名日期取报告快照。
// 本文件无任何 import，可在浏览器与 Node 直接运行。

export const STAGE_REPORT_CSS = `
.sbr-card{box-sizing:border-box;background:#fff;border:1px solid #f2c078;border-radius:18px;padding:20px;box-shadow:0 8px 28px rgba(28,36,75,.07);color:#17233b;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;text-align:left}
.sbr-card *{box-sizing:border-box}
.sbr-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start}
.sbr-name{font-size:20px;font-weight:800;color:#0f172a;line-height:1.3;margin-bottom:7px;word-break:break-word}
.sbr-name small{font-size:13px;font-weight:600;color:#718096;margin-left:6px}
.sbr-pill{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap;background:#e9f9f1;color:#07865a;font-weight:700;font-size:14px;padding:6px 12px;border-radius:999px}
.sbr-badge{background:#fff1d6;color:#92580a;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:700}
.sbr-new{background:linear-gradient(135deg,#ef4444,#f97316);color:#fff;padding:3px 8px;border-radius:999px;font-size:12px;font-weight:800}
.sbr-meta{font-size:12.5px;color:#718096;margin-top:9px;line-height:1.7}
.sbr-level{font-size:12.5px;color:#6d28d9;font-weight:600;margin-top:2px}
.sbr-actions{display:flex;gap:7px;align-items:center;flex-wrap:wrap}
.sbr-conclusion{margin-top:14px;background:linear-gradient(135deg,#fff7e8,#eef7ff);border:1px solid #f2c078;border-radius:14px;padding:14px 16px}
.sbr-conclusion h3{margin:0 0 6px;font-size:13px;color:#92580a}
.sbr-conclusion.sbr-lead{margin:0;font-size:16px;font-weight:700;line-height:1.65;color:#17233b;word-break:break-word}
.sbr-sec{border-radius:14px;padding:15px 16px;margin-top:12px}
.sbr-sec h3{margin:0 0 8px;font-size:14px;line-height:1.4}
.sbr-sec p,.sbr-sec li{font-size:13.5px;line-height:1.75}
.sbr-sec p{margin:0;white-space:pre-wrap;word-break:break-word}
.sbr-sec ul{margin:0;padding-left:18px}
.sbr-growth{background:linear-gradient(135deg,#eef2ff,#faf5ff);border:1px solid #ddd6fe}
.sbr-growth h3{color:#4338ca}
.sbr-soft{background:#f0fdf4;border:1px solid #bbf7d0}
.sbr-soft h3{color:#166534}
.sbr-teacher{background:linear-gradient(135deg,#eef7ff,#fff7e8);border-left:4px solid #f59e0b}
.sbr-teacher h3{color:#d97706}
.sbr-rec{background:#eff6ff;border:1px solid #bfdbfe;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.sbr-rec a{padding:4px 12px;background:#2563eb;color:#fff;border-radius:6px;font-size:12px;text-decoration:none;font-weight:600}
.sbp-poster{box-sizing:border-box;width:375px;max-width:100%;margin:0 auto;padding:24px 20px 20px;background:linear-gradient(180deg,#fff9f2 0%,#ffffff 30%,#f5f9ff 100%);border:2px solid rgba(245,166,35,.4);border-radius:18px;color:#17233b;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;text-align:left}
.sbp-poster *{box-sizing:border-box}
.sbp-brand{display:flex;align-items:center;gap:10px;padding-bottom:12px;border-bottom:2px solid rgba(245,166,35,.3)}
.sbp-brand img{height:40px;width:auto;object-fit:contain;display:block}
.sbp-brand-name{font-size:14px;font-weight:800;color:#1c244b}
.sbp-brand-sub{font-size:12px;color:#718096;margin-top:2px}
.sbp-joy{margin-top:16px;text-align:center}
.sbp-joy.sbp-kicker{font-size:13px;font-weight:800;letter-spacing:4px;color:#e26b31}
.sbp-joy.sbp-student{font-size:26px;font-weight:900;color:#0f172a;line-height:1.3;margin-top:6px;word-break:break-word}
.sbp-joy.sbp-stage{font-size:14px;font-weight:700;color:#07865a;margin-top:6px}
.sbp-joy.sbp-badge{display:inline-block;margin-top:8px;background:#fff1d6;color:#92580a;padding:4px 12px;border-radius:999px;font-size:12.5px;font-weight:800}
.sbp-lead{margin-top:14px;background:linear-gradient(135deg,#fff7e8,#eef7ff);border:1px solid #f2c078;border-radius:14px;padding:13px 15px;font-size:15px;font-weight:700;line-height:1.65;color:#17233b;word-break:break-word}
.sbp-sec{background:rgba(255,255,255,.92);border:1px solid #e6edf3;border-radius:14px;padding:14px 16px;margin-top:14px}
.sbp-sec h3{margin:0 0 8px;font-size:14px;color:#4338ca}
.sbp-sec ul{margin:0;padding-left:18px}
.sbp-sec li{font-size:13.5px;line-height:1.75}
.sbp-foot{margin-top:16px;padding-top:12px;border-top:1px dashed #e6edf3;text-align:center}
.sbp-foot.sbp-slogan{font-size:13px;font-weight:800;color:#1c244b}
.sbp-foot.sbp-site{font-size:12px;color:#4b9fe0;font-weight:700;margin-top:4px}
.sbp-foot.sbp-date{font-size:12px;color:#94a3b8;margin-top:4px}
@media(max-width:640px){
.sbr-card{padding:15px}
.sbr-name{font-size:18px}
.sbr-actions{margin-left:auto}
}
@media print{
@page{size:A4;margin:14mm}
.sbr-card{box-shadow:none;border-color:#e6edf3;break-inside:auto}
.sbr-actions,.sbr-new,.sbr-rec{display:none!important}
.sbr-head,.sbr-conclusion,.sbr-sec{break-inside:avoid;page-break-inside:avoid}
.sbr-sec h3{break-after:avoid;page-break-after:avoid}
}
`;

const SBR_TYPE_META = {
milestone_8: { medal: '🥉', label: '第 8 节 · 阶段评估报告', badge: '新星学员'},
milestone_30: { medal: '🥈', label: '第 30 节 · 阶段评估报告', badge: '稳步跃升'},
milestone_60: { medal: '🥇', label: '第 60 节 · 阶段评估报告', badge: '学期先锋'},
milestone_100: { medal: '💎', label: '第 100 节 · 阶段评估报告', badge: '百节里程碑'},
level_up: { medal: '🎓', label: '能力进阶 · 阶段评估报告', badge: '级别提升'},
};

// 存量英文徽章 → 中文（未知纯英文徽章回落到报告类型默认徽章，不把
// 英文原样亮给家长；已是中文的徽章原样保留）。
const SBR_BADGE_MAP = {
'rising star': '新星学员',
'shining star': '闪耀之星',
'steady climber': '稳步跃升',
'steady progress': '稳步跃升',
'semester pioneer': '学期先锋',
'milestone achiever': '百节里程碑',
'100 lessons': '百节里程碑',
'level up': '级别提升',
};

function sbrEsc(v) {
return String(v?? '').replace(/[&<>"']/g, (c) => ({
'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
}

function sbrParseJson(v) {
if (v == null) return null;
if (typeof v!== 'string') return v;
const t = v.trim();
if (!t.startsWith('{') &&!t.startsWith('[')) return null;
try { return JSON.parse(t);} catch { return null;}
}

// 条目归一：对象条目取可读字段，取不到就丢弃，绝不渲染
// [object Object]。
function sbrItemText(x) {
if (x == null) return '';
if (typeof x === 'object') {
for (const k of ['text', 'title', 'content', 'description', 'goal', 'name']) {
if (x[k]!= null && String(x[k]).trim()) return String(x[k]).trim();
}
return '';
}
return String(x).trim();
}

// 文本字段 → 条目数组：兼容数组、JSON 数组字符串、• / - 分行文本、
// 单段纯文本。空内容返回 []（该区块不渲染）。
function sbrList(v) {
const parsed = sbrParseJson(v);
const arr = Array.isArray(parsed)? parsed
: Array.isArray(v)? v: null;
if (arr) return arr.map(sbrItemText).filter(Boolean);
const t = sbrItemText(v);
if (!t) return [];
return t.split('\n').map((s) => s.replace(/^\s*[•·\-*]\s*/, '').trim()).filter(Boolean);
}

function sbrText(v) {
return sbrList(v).join('\n');
}

// 轻量截短：赞扬鼓励版不展开长段细节，超长截断加省略号。
function sbrShorten(text, max) {
const t = String(text?? '').trim();
if (t.length <= max) return t;
return `${t.slice(0, max).replace(/[，。；：、,.!?！？;:\s]+$/, '')}…`;
}

// 去重：归一化后完全相同、互为包含或二元组相似度过高视为同一句，
// summary / insights / strengths 复述时只留一处。
function sbrNorm(s) {
return String(s?? '').toLowerCase().replace(/[\s，。；：、,.!?！？;:""''“”‘’（）()[]·•—…-]/g, '');
}

function sbrSimilar(a, b) {
const x = sbrNorm(a); const y = sbrNorm(b);
if (!x ||!y) return false;
if (x === y) return true;
const short = x.length <= y.length? x: y;
const long = x.length <= y.length? y: x;
if (short.length >= 8 && long.includes(short)) return true;
if (x.length < 6 || y.length < 6) return false;
const grams = (s) => {
const set = new Set();
for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
return set;
};
const gx = grams(x); const gy = grams(y);
let hit = 0;
gx.forEach((g) => { if (gy.has(g)) hit += 1;});
return (2 * hit) / (gx.size + gy.size) >= 0.62;
}

function sbrDedupe(items, against = []) {
const kept = [];
items.forEach((item) => {
if (against.some((a) => sbrSimilar(item, a))) return;
if (kept.some((k) => sbrSimilar(item, k))) return;
kept.push(item);
});
return kept;
}

// 一句话夸夸：只取 summary 首句作赞扬结论，其余详细补充不再展开；
// 无 summary 时回落第一条进步。
function sbrConclusion(report) {
const summary = sbrText(report.summary);
if (summary) {
const flat = summary.replace(/\n+/g, ' ');
const m = flat.match(/^(.+?[。！？!?])\s*(.*)$/);
const lead = (m && m[1].length >= 8)? m[1]: flat;
return { lead: sbrShorten(lead, 90), source: summary};
}
const growth = sbrList(report.stage_growth_insights);
if (growth.length) return { lead: sbrShorten(growth[0], 90), source: growth[0]};
return { lead: '', source: ''};
}

// 看得见的进步：insights + strengths 合并，与结论去重后取 ≤3 条，
// 单条截短，不展开成详细对账。
function sbrGrowthItems(report, conclusion) {
const merged = [...sbrList(report.stage_growth_insights),...sbrList(report.strengths)];
return sbrDedupe(merged, conclusion.source? [conclusion.source]: [])
.slice(0, 3).map((x) => sbrShorten(x, 70));
}

function sbrBadge(report) {
const meta = SBR_TYPE_META[report.report_type] || {};
const raw = String(report.badge_name?? '').trim();
if (!raw) return meta.badge || '';
if (/[一-鿿]/.test(raw)) return raw;
const plain = raw.replace(/^[^\p{L}]+/u, '').trim().toLowerCase();
return SBR_BADGE_MAP[plain] || meta.badge || raw;
}

// 学员姓名取报告快照字段，不取页面当前学员（多孩/截图/PDF/海报
// 都能自证是谁的报告）。
function sbrStudentName(report) {
const name = String(report.student_name?? '').trim();
const english = String(report.student_english_name?? '').trim();
return { name, english: english && english!== name? english: ''};
}

function sbrDate(report) {
return String(report.evaluated_at || report.assessed_at
|| report.published_at || report.created_at || '').substring(0, 10);
}

function sbrSection(cls, title, inner) {
if (!inner) return '';
return `<section class="sbr-sec ${cls}"><h3>${title}</h3>${inner}</section>`;
}

function sbrListHtml(items) {
if (!items.length) return '';
return `<ul>${items.map((x) => `<li>${sbrEsc(x)}</li>`).join('')}</ul>`;
}

// renderStageReportHtml(report, opts)
// opts: { isNew?: boolean, actionsHtml?: string（按钮区，两端唯一允许
// 不同之处，由调用方注入）, includeCss?: boolean（默认 true）}
export function renderStageReportHtml(report, opts = {}) {
const r = report || {};
const meta = SBR_TYPE_META[r.report_type] || { medal: '📋', label: '阶段评估报告'};
const badge = sbrBadge(r);
const date = sbrDate(r);
const student = sbrStudentName(r);
const conclusion = sbrConclusion(r);
const growth = sbrGrowthItems(r, conclusion);

let h = opts.includeCss === false? '': `<style>${STAGE_REPORT_CSS}</style>`;
h += '<article class="sbr-card">';
h += '<div class="sbr-head"><div>';
if (student.name) {
h += `<div class="sbr-name">${sbrEsc(student.name)}`;
if (student.english) h += `<small>${sbrEsc(student.english)}</small>`;
h += '</div>';
}
h += `<span class="sbr-pill">${meta.medal} ${sbrEsc(meta.label)}`;
if (badge) h += ` <span class="sbr-badge">${sbrEsc(badge)}</span>`;
if (opts.isNew) h += ' <span class="sbr-new">NEW</span>';
h += '</span>';
const metaParts = [];
if (String(r.teacher_name?? '').trim()) metaParts.push(`授课老师：${String(r.teacher_name).trim()}`);
if (date) metaParts.push(`评估日期：${date}`);
if (metaParts.length) {
h += `<div class="sbr-meta">${metaParts.map(sbrEsc).join(' · ')}</div>`;
}
if (r.from_level && r.to_level && r.from_level!== r.to_level) {
h += `<div class="sbr-level">🎓 级别进阶：${sbrEsc(r.from_level)} → ${sbrEsc(r.to_level)}，太棒啦！</div>`;
} else if (r.to_level) {
h += `<div class="sbr-level">🎓 当前级别：${sbrEsc(r.to_level)}</div>`;
}
h += '</div>';
if (opts.actionsHtml) h += `<div class="sbr-actions">${opts.actionsHtml}</div>`;
h += '</div>';

// 一句话夸夸（赞扬结论，不展开详细补充）
if (conclusion.lead) {
h += '<section class="sbr-conclusion"><h3>✨ 这一阶段的闪光点</h3>'
+ `<p class="sbr-lead">${sbrEsc(conclusion.lead)}</p></section>`;
}

h += sbrSection('sbr-growth', '🌟 看得见的进步', sbrListHtml(growth));

// 还在练习中：只正向轻描一句，不列弱项细节、不展开。
if (sbrList(r.improvements).length) {
h += sbrSection('sbr-soft', '🌱 慢慢来，稳稳进步',
'<p>还有一些小地方正在慢慢练熟，老师会陪着一步一步来，不用着急，稳稳进步就好。</p>');
}

// 鼓励寄语；署名诚实化：AI/兜底生成不冒充老师亲笔
const message = sbrShorten(sbrText(r.teacher_message).replace(/\n+/g, ' '), 200);
if (message) {
const title = (r.generation_source === 'ai' || r.generation_source === 'fallback')
? '💌 教研寄语': '💌 老师寄语';
h += sbrSection('sbr-teacher', title, `<p>${sbrEsc(message)}</p>`);
}

const recUrl = String(r.highlight_recording_url || '').trim();
if (/^https?:\/\//i.test(recUrl)) {
h += '<section class="sbr-sec sbr-rec"><span>📹 阶段高光实录回放</span>'
+ `<a href="${sbrEsc(recUrl)}" target="_blank" rel="noopener noreferrer">▶️ 点击观看</a></section>`;
}

h += '</article>';
return h;
}

// renderStageReportPosterHtml(report, opts) — 海报喜报版（Roger 定：
// 只做喜报版）。只含姓名/阶段/一句话夸夸/进步/品牌；不含五维、
// 弱项、家庭建议、录播链接、NEW 角标；姓名与日期取报告快照。
// opts: { logoSrc?: string, includeCss?: boolean（默认 true）}
export function renderStageReportPosterHtml(report, opts = {}) {
const r = report || {};
const meta = SBR_TYPE_META[r.report_type] || { medal: '📋', label: '阶段评估报告'};
const badge = sbrBadge(r);
const date = sbrDate(r);
const student = sbrStudentName(r);
const conclusion = sbrConclusion(r);
const growth = sbrGrowthItems(r, conclusion);

let h = opts.includeCss === false? '': `<style>${STAGE_REPORT_CSS}</style>`;
h += '<div class="sbp-poster">';
h += '<div class="sbp-brand">';
if (opts.logoSrc) h += `<img src="${sbrEsc(opts.logoSrc)}" alt="SunnyBridge">`;
h += '<div><div class="sbp-brand-name">阳光桥在线少儿英语</div>'
+ '<div class="sbp-brand-sub">SunnyBridge · 少儿英语进阶成长档案</div></div></div>';

h += '<div class="sbp-joy"><div class="sbp-kicker">🎉 成 长 喜 报 🎉</div>';
if (student.name) {
h += `<div class="sbp-student">${sbrEsc(student.name)}`
+ (student.english? ` <small style="font-size:15px;color:#718096">${sbrEsc(student.english)}</small>`: '')
+ '</div>';
}
h += `<div class="sbp-stage">${meta.medal} ${sbrEsc(meta.label.replace(' · 阶段评估报告', ''))}完成啦！</div>`;
if (badge) h += `<span class="sbp-badge">🏅 ${sbrEsc(badge)}</span>`;
h += '</div>';

if (conclusion.lead) {
h += `<div class="sbp-lead">✨ ${sbrEsc(conclusion.lead)}</div>`;
}
if (growth.length) {
h += '<section class="sbp-sec"><h3>🌟 看得见的进步</h3>'
+ `<ul>${growth.map((x) => `<li>${sbrEsc(x)}</li>`).join('')}</ul></section>`;
}

h += '<div class="sbp-foot"><div class="sbp-slogan">🌈 每一堂课，都在悄悄蜕变！</div>'
+ '<div class="sbp-site">SunnyBridge · www.sunnybridge.qzz.io</div>';
if (date) h += `<div class="sbp-date">评估日期：${sbrEsc(date)}</div>`;
h += '</div></div>';
return h;
}
