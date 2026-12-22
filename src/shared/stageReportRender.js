// stageReportRender — 阶段评估报告共享渲染源（2026-12-22，Roger 定：
// 智能教研预览与家长端显示一模一样；同日 C 包呈现重排 + 海报喜报版；
// 同日晚曾瘦身为赞扬版，20:28 Roger 改定「全面版」：根据历史反馈
// 全面评估，评语偏夸奖鼓励，做得不好也用建议方式提出）。
//
// 一份纯 JS 渲染函数 + CSS 字符串，同时供两端使用，禁止在任一端另写
// 一套报告 HTML：
// - 管理端（React）：import { renderStageReportHtml,
//   renderStageReportPosterHtml } 后用 dangerouslySetInnerHTML 注入。
// - 家长端（parent-portal/index.html 单文件）：由
//   scripts/sync-stage-report-render.mjs 把本文件内联进生成区
//   （STAGE-REPORT-RENDER:BEGIN/END 标记之间），改本文件后必须重跑
//   同步脚本；脚本 --check 可校验两处未漂移。
//
// 全面版口径（2026-12-22 20:28 Roger 定，恢复 d8690f6 全面呈现）：
// - 顺序：姓名阶段 → 阶段总结全文（首句作闪光点结论、余文展开）→
//   数据格 → 看得见的进步 → 优势亮点 → 五维雷达+维度条 →
//   小建议慢慢练（improvements 条目照常显示，建议式标题+正向引导，
//   不列成批评）→ 下一阶段 + 在家可以这样陪 → 鼓励寄语 → 录播。
// - 缺失五维不画 0 分：不完整不画雷达，只展有分维度并明示缺失；
//   旧四维 score_* 回落标「历史参考」，不冒充阶段均分。
// - 空数据格整格隐藏；新增与累计词汇相同只显一格（不重复报数）。
// - 海报保持喜报版不变：姓名/阶段/一句话夸夸/进步/品牌，不含五维、
//   弱项、家庭建议、录播链接与 NEW 角标，姓名日期取报告快照。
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
.sbr-conclusion .sbr-lead{margin:0;font-size:16px;font-weight:700;line-height:1.65;color:#17233b;word-break:break-word}
.sbr-conclusion .sbr-rest{margin:7px 0 0;font-size:13.5px;line-height:1.75;color:#475569;white-space:pre-wrap;word-break:break-word}
.sbr-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin:12px 0 2px}
.sbr-stat{background:#f7fafc;border:1px solid #e6edf3;border-radius:12px;padding:11px 13px;min-width:0}
.sbr-stat span{display:block;font-size:12px;color:#718096;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sbr-stat b{font-size:17px;color:#0f172a}
.sbr-sec{border-radius:14px;padding:15px 16px;margin-top:12px}
.sbr-sec h3{margin:0 0 8px;font-size:14px;line-height:1.4}
.sbr-sec p,.sbr-sec li{font-size:13.5px;line-height:1.75}
.sbr-sec p{margin:0;white-space:pre-wrap;word-break:break-word}
.sbr-sec ul{margin:0;padding-left:18px}
.sbr-growth{background:linear-gradient(135deg,#eef2ff,#faf5ff);border:1px solid #ddd6fe}
.sbr-growth h3{color:#4338ca}
.sbr-radar{background:#faf5ff;border:1px solid #e9d5ff}
.sbr-radar h3{color:#6d28d9}
.sbr-radar-flex{display:flex;gap:18px;align-items:center}
.sbr-radar-svg{flex:0 0 240px;max-width:100%;height:auto}
.sbr-dims{flex:1;display:grid;grid-template-columns:1fr 1fr;gap:9px;min-width:0}
.sbr-dims-full{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.sbr-dim{background:#fff;border:1px solid #ede9fe;border-radius:10px;padding:9px 11px;font-size:12.5px;min-width:0}
.sbr-dim-row{display:flex;justify-content:space-between;gap:8px;margin-bottom:5px}
.sbr-bar{height:5px;background:#f1f5f9;border-radius:99px;overflow:hidden}
.sbr-bar i{display:block;height:100%;border-radius:99px}
.sbr-src{font-size:11.5px;color:#8b7aa8;margin-top:9px;line-height:1.6}
.sbr-strengths{background:linear-gradient(135deg,#fff7e8,#fffbeb);border:1px solid #fde68a}
.sbr-strengths h3{color:#b45309}
.sbr-soft{background:#f0fdf4;border:1px solid #bbf7d0}
.sbr-soft h3{color:#166534}
.sbr-soft .sbr-soft-intro{color:#475569;margin-bottom:8px}
.sbr-next{background:#f0fdf4;border:1px solid #bbf7d0}
.sbr-next h3{color:#166534}
.sbr-next-sub{margin-top:10px}
.sbr-next-sub:first-of-type{margin-top:0}
.sbr-next-sub b{display:block;font-size:12.5px;color:#166534;margin-bottom:3px}
.sbr-next-sub.home b{color:#1d4ed8}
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
.sbp-joy .sbp-kicker{font-size:13px;font-weight:800;letter-spacing:4px;color:#e26b31}
.sbp-joy .sbp-student{font-size:26px;font-weight:900;color:#0f172a;line-height:1.3;margin-top:6px;word-break:break-word}
.sbp-joy .sbp-stage{font-size:14px;font-weight:700;color:#07865a;margin-top:6px}
.sbp-joy .sbp-badge{display:inline-block;margin-top:8px;background:#fff1d6;color:#92580a;padding:4px 12px;border-radius:999px;font-size:12.5px;font-weight:800}
.sbp-sec{background:rgba(255,255,255,.92);border:1px solid #e6edf3;border-radius:14px;padding:14px 16px;margin-top:14px}
.sbp-sec h3{margin:0 0 8px;font-size:14px;color:#4338ca}
.sbp-sec ul{margin:0;padding-left:18px}
.sbp-sec li{font-size:13.5px;line-height:1.75}
.sbp-lead{margin-top:14px;background:linear-gradient(135deg,#fff7e8,#eef7ff);border:1px solid #f2c078;border-radius:14px;padding:13px 15px;font-size:15px;font-weight:700;line-height:1.65;color:#17233b;word-break:break-word}
.sbp-foot{margin-top:16px;padding-top:12px;border-top:1px dashed #e6edf3;text-align:center}
.sbp-foot .sbp-slogan{font-size:13px;font-weight:800;color:#1c244b}
.sbp-foot .sbp-site{font-size:12px;color:#4b9fe0;font-weight:700;margin-top:4px}
.sbp-foot .sbp-date{font-size:12px;color:#94a3b8;margin-top:4px}
@media(max-width:640px){
.sbr-card{padding:15px}
.sbr-name{font-size:18px}
.sbr-stats{gap:7px}
.sbr-stat{padding:9px}
.sbr-stat span{white-space:normal;font-size:11px;line-height:1.35}
.sbr-stat b{font-size:15px}
.sbr-radar-flex{flex-direction:column}
.sbr-radar-svg{flex-basis:auto;width:230px}
.sbr-dims{width:100%}
.sbr-actions{margin-left:auto}
}
@media print{
@page{size:A4;margin:14mm}
.sbr-card{box-shadow:none;border-color:#e6edf3;break-inside:auto}
.sbr-actions,.sbr-new,.sbr-rec{display:none !important}
.sbr-head,.sbr-conclusion,.sbr-stats,.sbr-sec{break-inside:avoid;page-break-inside:avoid}
.sbr-sec h3{break-after:avoid;page-break-after:avoid}
}
`;

const SBR_TYPE_META = {
  milestone_8: { medal: '🥉', label: '第 8 节 · 阶段评估报告', badge: '新星学员', from: 1, to: 8 },
  milestone_30: { medal: '🥈', label: '第 30 节 · 阶段评估报告', badge: '稳步跃升', from: 9, to: 30 },
  milestone_60: { medal: '🥇', label: '第 60 节 · 阶段评估报告', badge: '学期先锋', from: 31, to: 60 },
  milestone_100: { medal: '💎', label: '第 100 节 · 阶段评估报告', badge: '百节里程碑', from: 61, to: 100 },
  level_up: { medal: '🎓', label: '能力进阶 · 阶段评估报告', badge: '级别提升' },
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

// 五维命名与老师反馈五维一致：拼读/词汇/口语/听力/参与
// （fb_score_phonics / fb_score_vocab / fb_score_speaking /
//  fb_score_listening / fb_score_engagement）。
const SBR_DIMS = [
  { key: 'phonics', label: '拼读', icon: '🔤', color: '#8b5cf6', legacy: ['pronunciation'], scoreField: 'score_pronunciation' },
  { key: 'vocab', label: '词汇', icon: '📚', color: '#3b82f6', legacy: ['vocabulary', 'vocabulary_retention'], scoreField: null },
  { key: 'speaking', label: '口语', icon: '🗣️', color: '#10b981', legacy: ['spontaneous_speaking'], scoreField: 'score_speaking' },
  { key: 'listening', label: '听力', icon: '🎧', color: '#f59e0b', legacy: ['listening_comprehension'], scoreField: 'score_listening' },
  { key: 'engagement', label: '参与', icon: '🌟', color: '#ec4899', legacy: ['classroom_engagement', 'interaction'], scoreField: 'score_interaction' },
];

function sbrEsc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function sbrParseJson(v) {
  if (v == null) return null;
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return null;
  try { return JSON.parse(t); } catch { return null; }
}

// 条目归一：对象条目取可读字段，取不到就丢弃，绝不渲染
// [object Object]。
function sbrItemText(x) {
  if (x == null) return '';
  if (typeof x === 'object') {
    for (const k of ['text', 'title', 'content', 'description', 'goal', 'name']) {
      if (x[k] != null && String(x[k]).trim()) return String(x[k]).trim();
    }
    return '';
  }
  return String(x).trim();
}

// 文本字段 → 条目数组：兼容数组、JSON 数组字符串、• / - 分行文本、
// 单段纯文本。空内容返回 []（该区块不渲染）。
function sbrList(v) {
  const parsed = sbrParseJson(v);
  const arr = Array.isArray(parsed) ? parsed
    : Array.isArray(v) ? v : null;
  if (arr) return arr.map(sbrItemText).filter(Boolean);
  const t = sbrItemText(v);
  if (!t) return [];
  return t.split('\n').map((s) => s.replace(/^\s*[•·\-*]\s*/, '').trim()).filter(Boolean);
}

function sbrText(v) {
  return sbrList(v).join('\n');
}

// 去重：归一化后完全相同、互为包含或二元组相似度过高视为同一句，
// summary / insights / strengths 复述时只留一处。
function sbrNorm(s) {
  return String(s ?? '').toLowerCase().replace(/[\s，。；：、,.!?！？;:""''“”‘’（）()【】[]·•—…-]/g, '');
}

function sbrSimilar(a, b) {
  const x = sbrNorm(a); const y = sbrNorm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const short = x.length <= y.length ? x : y;
  const long = x.length <= y.length ? y : x;
  if (short.length >= 8 && long.includes(short)) return true;
  if (x.length < 6 || y.length < 6) return false;
  const grams = (s) => {
    const set = new Set();
    for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
    return set;
  };
  const gx = grams(x); const gy = grams(y);
  let hit = 0;
  gx.forEach((g) => { if (gy.has(g)) hit += 1; });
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

// 一句话结论：summary 首句作结论，长 summary 的其余部分作补充段，
// 不再与下方进步条目整段复述。
function sbrConclusion(report) {
  const summary = sbrText(report.summary);
  if (summary) {
    const flat = summary.replace(/\n+/g, ' ');
    const m = flat.match(/^(.+?[。！？!?])\s*(.*)$/);
    if (m && m[1].length >= 8 && m[2]) return { lead: m[1], rest: m[2], source: summary };
    return { lead: flat, rest: '', source: summary };
  }
  const growth = sbrList(report.stage_growth_insights);
  if (growth.length) return { lead: growth[0], rest: '', source: growth[0] };
  return { lead: '', rest: '', source: '' };
}

// 轻量截短：只用于海报喜报版（一句话夸夸/进步条目），卡片全文不截。
function sbrShorten(text, max) {
  const t = String(text ?? '').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max).replace(/[，。；：、,.!?！？;:\s]+$/, '')}…`;
}

// 看得见的进步（卡片）：insights 与结论去重后全显（后端上限 3 条）。
function sbrGrowthItems(report, conclusion) {
  return sbrDedupe(sbrList(report.stage_growth_insights),
    conclusion.source ? [conclusion.source] : []).slice(0, 3);
}

// 优势亮点（卡片）：strengths 与结论/进步去重后全显，夸奖鼓励向单列。
function sbrStrengthItems(report, conclusion, growth) {
  const against = [...(conclusion.source ? [conclusion.source] : []), ...growth];
  return sbrDedupe(sbrList(report.strengths), against).slice(0, 3);
}

// 海报进步：insights + strengths 合并去重取 ≤3 条并截短（喜报版不变）。
function sbrPosterGrowthItems(report, conclusion) {
  const merged = [...sbrList(report.stage_growth_insights), ...sbrList(report.strengths)];
  return sbrDedupe(merged, conclusion.source ? [conclusion.source] : [])
    .slice(0, 3).map((x) => sbrShorten(x, 70));
}

// next_phase_strategy 新口径纯文本；存量旧 JSON 数组
// [{goal, rationale, action_plan}] 转成可读文本，不再整块消失。
function sbrStrategyText(v) {
  const parsed = sbrParseJson(v);
  if (Array.isArray(parsed)) {
    return parsed.map((st) => {
      if (st == null) return '';
      if (typeof st !== 'object') return String(st).trim();
      const parts = [];
      if (st.goal) parts.push(`目标：${st.goal}`);
      if (st.rationale) parts.push(`依据：${st.rationale}`);
      if (st.action_plan) parts.push(`做法：${st.action_plan}`);
      return parts.join('；');
    }).filter(Boolean).join('\n');
  }
  if (parsed && typeof parsed === 'object') return sbrStrategyText([parsed]);
  return String(v ?? '').trim();
}

function sbrBadge(report) {
  const meta = SBR_TYPE_META[report.report_type] || {};
  const raw = String(report.badge_name ?? '').trim();
  if (!raw) return meta.badge || '';
  if (/[一-鿿]/.test(raw)) return raw;
  const plain = raw.replace(/^[^\p{L}]+/u, '').trim().toLowerCase();
  return SBR_BADGE_MAP[plain] || meta.badge || raw;
}

// 学员姓名取报告快照字段，不取页面当前学员（多孩/截图/PDF/海报
// 都能自证是谁的报告）。
function sbrStudentName(report) {
  const name = String(report.student_name ?? '').trim();
  const english = String(report.student_english_name ?? '').trim();
  return { name, english: english && english !== name ? english : '' };
}

function sbrDate(report) {
  return String(report.evaluated_at || report.assessed_at
    || report.published_at || report.created_at || '').substring(0, 10);
}

// 阶段范围：只认后端下发 period / 扁平字段，不按里程碑类型推导
// （提前生成的报告推导会报假节次；无数据就整格隐藏，pill 已标阶段）。
function sbrPeriod(report) {
  const p = (report.period && typeof report.period === 'object') ? report.period : {};
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const to = num(p.to_lesson) ?? num(report.period_to_lesson) ?? null;
  const from = num(p.from_lesson) ?? num(report.period_from_lesson)
    ?? (to != null && num(p.lesson_count) ? to - num(p.lesson_count) + 1 : null);
  const count = num(p.lesson_count) ?? num(report.stage_lesson_count)
    ?? (from != null && to != null && to >= from ? to - from + 1 : null);
  const sample = num(report.scored_lesson_count) ?? num(report.feedback_sample_count)
    ?? num(report.radar_sample_count) ?? num(p.scored_lesson_count)
    ?? num(p.feedback_count) ?? null;
  return { from, to, count, sample };
}

// 五维分：只认 0–5 的服务端阶段均分；存量百分制（>5）是旧 AI 编造值，
// 一律丢弃不展示。radar 完全缺失时才回落旧四维 score_*，并标
// 「历史参考」，不冒充阶段均分。缺失维度 val=null，渲染层不画 0 分。
function sbrDims(report) {
  const radar = sbrParseJson(report.radar_scores)
    || (report.radar_scores && typeof report.radar_scores === 'object' ? report.radar_scores : null);
  const fromRadar = SBR_DIMS.map((d) => {
    let val = null;
    if (radar) {
      for (const k of [d.key, ...d.legacy]) {
        const n = Number(radar[k]);
        if (radar[k] != null && Number.isFinite(n) && n > 0 && n <= 5) { val = n; break; }
      }
    }
    return { ...d, val };
  });
  if (fromRadar.some((d) => d.val != null)) return { dims: fromRadar, source: 'radar' };
  const fromLegacy = SBR_DIMS.map((d) => {
    let val = null;
    if (d.scoreField) {
      const n = Number(report[d.scoreField]);
      if (report[d.scoreField] != null && Number.isFinite(n) && n > 0 && n <= 5) val = n;
    }
    return { ...d, val };
  });
  if (fromLegacy.some((d) => d.val != null)) return { dims: fromLegacy, source: 'legacy' };
  return { dims: fromRadar, source: null };
}

// 雷达只在五维齐全时画；缺任一维都不画，避免缺失点塌到中心被读成 0 分。
function sbrRadarSvg(dims) {
  const cx = 130; const cy = 112; const radius = 76;
  const pt = (i, frac) => {
    const angle = (-90 + i * 72) * Math.PI / 180;
    return [cx + radius * frac * Math.cos(angle), cy + radius * frac * Math.sin(angle)];
  };
  const poly = (frac) => dims.map((_, i) => pt(i, frac).map((n) => n.toFixed(1)).join(',')).join(' ');
  const dataPoly = dims.map((d, i) => pt(i, d.val / 5).map((n) => n.toFixed(1)).join(',')).join(' ');
  let svg = '<svg class="sbr-radar-svg" viewBox="0 0 260 230" role="img" aria-label="五维评分雷达图">';
  for (let ring = 5; ring >= 1; ring -= 1) {
    svg += `<polygon points="${poly(ring / 5)}" fill="none" stroke="${ring === 5 ? '#ddd6fe' : '#ede9fe'}"/>`;
  }
  dims.forEach((d, i) => {
    const [x, y] = pt(i, 1);
    svg += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#ede9fe"/>`;
  });
  svg += `<polygon points="${dataPoly}" fill="rgba(139,92,246,.28)" stroke="#8b5cf6" stroke-width="2"/>`;
  dims.forEach((d, i) => {
    const [x, y] = pt(i, d.val / 5);
    svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="#8b5cf6" stroke="#fff" stroke-width="1.5"/>`;
  });
  dims.forEach((d, i) => {
    const [x, y] = pt(i, 1.24);
    const anchor = x < cx - 12 ? 'end' : x > cx + 12 ? 'start' : 'middle';
    svg += `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${anchor}" font-size="12" fill="#475569" font-weight="600">${sbrEsc(d.label)}</text>`;
  });
  svg += '</svg>';
  return svg;
}

function sbrSection(cls, title, inner) {
  if (!inner) return '';
  return `<section class="sbr-sec ${cls}"><h3>${title}</h3>${inner}</section>`;
}

function sbrListHtml(items) {
  if (!items.length) return '';
  return `<ul>${items.map((x) => `<li>${sbrEsc(x)}</li>`).join('')}</ul>`;
}

function sbrDimHtml(d, prefix) {
  const pct = Math.min(100, Math.max(0, d.val / 5 * 100));
  return `<div class="${prefix}-dim"><div class="${prefix}-dim-row">`
    + `<span>${d.icon} ${sbrEsc(d.label)}</span>`
    + `<b style="color:${d.color}">${d.val.toFixed(1)}</b></div>`
    + `<div class="${prefix}-bar"><i style="width:${pct}%;background:${d.color}"></i></div></div>`;
}

// 五维说明：样本节数有据才报；缺失维度明示暂无评分，不画 0 分。
function sbrDimsNote(dimInfo, period) {
  const missing = dimInfo.dims.filter((d) => d.val == null).map((d) => d.label);
  let note = dimInfo.source === 'legacy'
    ? '历史参考分（旧报告四维），不是本阶段平均。'
    : '老师每节课五维评分的阶段平均，不是考试分数。';
  if (dimInfo.source === 'radar' && period.sample != null) {
    note += `基于 ${period.sample} 节有评分的反馈。`;
  }
  if (missing.length) note += `${missing.join('、')}暂无评分，未展示。`;
  return note;
}

// renderStageReportHtml(report, opts)
// opts: { isNew?: boolean, actionsHtml?: string（按钮区，两端唯一允许
//         不同之处，由调用方注入）, includeCss?: boolean（默认 true） }
export function renderStageReportHtml(report, opts = {}) {
  const r = report || {};
  const meta = SBR_TYPE_META[r.report_type] || { medal: '📋', label: '阶段评估报告' };
  const period = sbrPeriod(r);
  const badge = sbrBadge(r);
  const date = sbrDate(r);
  const student = sbrStudentName(r);
  const conclusion = sbrConclusion(r);
  const growth = sbrGrowthItems(r, conclusion);
  const strengths = sbrStrengthItems(r, conclusion, growth);
  const dimInfo = sbrDims(r);
  const presentDims = dimInfo.dims.filter((d) => d.val != null);
  const completeDims = presentDims.length === SBR_DIMS.length;

  let h = opts.includeCss === false ? '' : `<style>${STAGE_REPORT_CSS}</style>`;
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
  if (period.from != null && period.to != null) metaParts.push(`本阶段：第 ${period.from}–${period.to} 节正式课`);
  if (String(r.teacher_name ?? '').trim()) metaParts.push(`授课老师：${String(r.teacher_name).trim()}`);
  if (date) metaParts.push(`评估日期：${date}`);
  if (metaParts.length) {
    h += `<div class="sbr-meta">${metaParts.map(sbrEsc).join(' · ')}<br>根据老师每节课的反馈整理</div>`;
  }
  if (r.from_level && r.to_level && r.from_level !== r.to_level) {
    h += `<div class="sbr-level">🎓 级别进阶：${sbrEsc(r.from_level)} → ${sbrEsc(r.to_level)}，太棒啦！</div>`;
  } else if (r.to_level) {
    h += `<div class="sbr-level">🎓 当前级别：${sbrEsc(r.to_level)}</div>`;
  } else if (r.from_level) {
    h += `<div class="sbr-level">🎓 入学级别：${sbrEsc(r.from_level)}</div>`;
  }
  h += '</div>';
  if (opts.actionsHtml) h += `<div class="sbr-actions">${opts.actionsHtml}</div>`;
  h += '</div>';

  // 阶段总结全文：首句作闪光点结论，余文展开，不只留首句
  if (conclusion.lead) {
    h += '<section class="sbr-conclusion"><h3>✨ 这一阶段的闪光点</h3>'
      + `<p class="sbr-lead">${sbrEsc(conclusion.lead)}</p>`;
    if (conclusion.rest) h += `<p class="sbr-rest">${sbrEsc(conclusion.rest)}</p>`;
    h += '</section>';
  }

  // 数据格：空值整格隐藏；新增=累计（首阶段）只显一格，不重复报数
  const newVocab = r.new_vocabulary_count ?? r.period?.new_vocabulary_count ?? null;
  const cumulative = r.vocabulary_count ?? null;
  const stats = [];
  if (period.count != null) stats.push(['📚 本阶段完成', `${period.count} 节`]);
  if (newVocab != null && Number(newVocab) > 0) stats.push(['🔤 本阶段新增词汇', `${newVocab} 个`]);
  if (cumulative != null && Number(cumulative) > 0
    && String(cumulative) !== String(newVocab)) {
    stats.push(['📈 累计积累词汇', `${cumulative} 个`]);
  }
  if (stats.length) {
    h += '<div class="sbr-stats">'
      + stats.map(([label, value]) => `<div class="sbr-stat"><span>${sbrEsc(label)}</span><b>${sbrEsc(value)}</b></div>`).join('')
      + '</div>';
  }

  h += sbrSection('sbr-growth', '🌟 看得见的进步', sbrListHtml(growth));
  h += sbrSection('sbr-strengths', '💪 优势亮点', sbrListHtml(strengths));

  if (presentDims.length) {
    let inner;
    if (completeDims) {
      inner = '<div class="sbr-radar-flex">' + sbrRadarSvg(dimInfo.dims)
        + '<div class="sbr-dims">' + presentDims.map((d) => sbrDimHtml(d, 'sbr')).join('') + '</div></div>';
    } else {
      inner = '<div class="sbr-dims sbr-dims-full">'
        + presentDims.map((d) => sbrDimHtml(d, 'sbr')).join('') + '</div>';
    }
    inner += `<div class="sbr-src">${sbrEsc(sbrDimsNote(dimInfo, period))}</div>`;
    h += sbrSection('sbr-radar', '📊 五维评分（5 分制）', inner);
  }

  // 小建议：条目照常全面显示，但建议式呈现——先正向引导，不列成批评
  const improvements = sbrDedupe(sbrList(r.improvements)).slice(0, 3);
  if (improvements.length) {
    h += sbrSection('sbr-soft', '💡 小建议，慢慢练',
      '<p class="sbr-soft-intro">这些小地方不用着急，老师会陪着在课堂上慢慢练熟，家长在家多鼓励就好。</p>'
      + sbrListHtml(improvements));
  }

  // 行动闭环：下一阶段课堂目标 + 在家可以这样陪同区呈现，家长看完
  // 就知道接下来做什么；留言入口在家长端按钮区（actionsHtml）。
  const strategy = sbrStrategyText(r.next_phase_strategy);
  const home = sbrText(r.recommendation);
  if (strategy || home) {
    let inner = '';
    if (strategy) {
      inner += `<div class="sbr-next-sub"><b>🎯 课堂目标</b><p>${sbrEsc(strategy)}</p></div>`;
    }
    if (home) {
      inner += `<div class="sbr-next-sub home"><b>🏠 在家可以这样陪</b><p>${sbrEsc(home)}</p></div>`;
    }
    h += sbrSection('sbr-next', '🚀 下一阶段', inner);
  }

  // 寄语署名诚实化：AI/兜底生成不冒充老师亲笔
  const message = sbrText(r.teacher_message);
  if (message) {
    const title = (r.generation_source === 'ai' || r.generation_source === 'fallback')
      ? '💌 教研寄语' : '💌 老师寄语';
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
const growth = sbrPosterGrowthItems(r, conclusion);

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
h += `<div class="sbp-lead">✨ ${sbrEsc(sbrShorten(conclusion.lead, 90))}</div>`;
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
