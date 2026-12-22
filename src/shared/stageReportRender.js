// stageReportRender — 阶段评估报告共享渲染源（2026-12-22，Roger 定：
// 智能教研预览与家长端显示一模一样）。
//
// 一份纯 JS 渲染函数 + CSS 字符串，同时供两端使用，禁止在任一端另写
// 一套报告 HTML：
// - 管理端（React）：import { renderStageReportHtml, STAGE_REPORT_CSS }
//   后用 dangerouslySetInnerHTML 注入。
// - 家长端（parent-portal/index.html 单文件）：由
//   scripts/sync-stage-report-render.mjs 把本文件内联进生成区
//   （STAGE-REPORT-RENDER:BEGIN/END 标记之间），改本文件后必须重跑
//   同步脚本；脚本 --check 可校验两处未漂移。
//
// 口径（新中文方案）：全中文标题；五维为老师每节课五维评分的阶段平均
// （5 分制一位小数，服务端重算，AI 不参与，不是考试分数）；存量百分制
// 雷达（>5 的旧 AI 编造值）一律不展示；next_phase_strategy 纯文本渲染
// （兼容旧 JSON 数组存量）；徽章英文映射中文；手机单列。
// 本文件无任何 import，可在浏览器与 Node 直接运行。

export const STAGE_REPORT_CSS = `
.sbr-card{box-sizing:border-box;background:#fff;border:1px solid #f2c078;border-radius:18px;padding:20px;box-shadow:0 8px 28px rgba(28,36,75,.07);color:#17233b;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;text-align:left}
.sbr-card *{box-sizing:border-box}
.sbr-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start}
.sbr-pill{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap;background:#e9f9f1;color:#07865a;font-weight:700;font-size:14px;padding:6px 12px;border-radius:999px}
.sbr-badge{background:#fff1d6;color:#92580a;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:700}
.sbr-new{background:linear-gradient(135deg,#ef4444,#f97316);color:#fff;padding:3px 8px;border-radius:999px;font-size:12px;font-weight:800}
.sbr-meta{font-size:12.5px;color:#718096;margin-top:9px;line-height:1.7}
.sbr-level{font-size:12.5px;color:#6d28d9;font-weight:600;margin-top:2px}
.sbr-actions{display:flex;gap:7px;align-items:center;flex-wrap:wrap}
.sbr-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:16px 0 4px}
.sbr-stat{background:#f7fafc;border:1px solid #e6edf3;border-radius:12px;padding:11px 13px;min-width:0}
.sbr-stat span{display:block;font-size:12px;color:#718096;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sbr-stat b{font-size:17px;color:#0f172a}
.sbr-sec{border-radius:14px;padding:15px 16px;margin-top:12px}
.sbr-sec h3{margin:0 0 8px;font-size:14px;line-height:1.4}
.sbr-sec p,.sbr-sec li{font-size:13.5px;line-height:1.75}
.sbr-sec p{margin:0;white-space:pre-wrap;word-break:break-word}
.sbr-sec ul{margin:0;padding-left:18px}
.sbr-summary{background:#f7fafc}
.sbr-growth{background:linear-gradient(135deg,#eef2ff,#faf5ff);border:1px solid #ddd6fe}
.sbr-growth h3{color:#4338ca}
.sbr-radar{background:#faf5ff;border:1px solid #e9d5ff}
.sbr-radar h3{color:#6d28d9}
.sbr-radar-flex{display:flex;gap:18px;align-items:center}
.sbr-radar-svg{flex:0 0 240px;max-width:100%;height:auto}
.sbr-dims{flex:1;display:grid;grid-template-columns:1fr 1fr;gap:9px;min-width:0}
.sbr-dim{background:#fff;border:1px solid #ede9fe;border-radius:10px;padding:9px 11px;font-size:12.5px;min-width:0}
.sbr-dim-row{display:flex;justify-content:space-between;gap:8px;margin-bottom:5px}
.sbr-bar{height:5px;background:#f1f5f9;border-radius:99px;overflow:hidden}
.sbr-bar i{display:block;height:100%;border-radius:99px}
.sbr-src{font-size:11.5px;color:#8b7aa8;margin-top:9px;line-height:1.6}
.sbr-two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.sbr-two .sbr-sec{margin-top:12px}
.sbr-good{background:#ecfdf5;border:1px solid #bbf7d0}
.sbr-good h3{color:#047857}
.sbr-improve{background:#fff7ed;border:1px solid #fed7aa}
.sbr-improve h3{color:#c2410c}
.sbr-next{background:#f0fdf4;border:1px solid #bbf7d0}
.sbr-next h3{color:#166534}
.sbr-home{background:#eff6ff}
.sbr-home h3{color:#1d4ed8}
.sbr-teacher{background:linear-gradient(135deg,#eef7ff,#fff7e8);border-left:4px solid #f59e0b}
.sbr-teacher h3{color:#d97706}
.sbr-rec{background:#eff6ff;border:1px solid #bfdbfe;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.sbr-rec a{padding:4px 12px;background:#2563eb;color:#fff;border-radius:6px;font-size:12px;text-decoration:none;font-weight:600}
@media(max-width:640px){
.sbr-card{padding:15px}
.sbr-stats{gap:7px}
.sbr-stat{padding:9px}
.sbr-stat span{white-space:normal;font-size:11px;line-height:1.35}
.sbr-stat b{font-size:15px}
.sbr-radar-flex{flex-direction:column}
.sbr-radar-svg{flex-basis:auto;width:230px}
.sbr-dims{width:100%}
.sbr-two{grid-template-columns:1fr}
.sbr-actions{margin-left:auto}
}
@media print{
.sbr-card{box-shadow:none;border-color:#e6edf3}
.sbr-actions{display:none}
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

// 文本字段 → 条目数组：兼容数组、JSON 数组字符串、• / - 分行文本、
// 单段纯文本。空内容返回 []（该区块不渲染）。
function sbrList(v) {
  const parsed = sbrParseJson(v);
  const arr = Array.isArray(parsed) ? parsed
    : Array.isArray(v) ? v : null;
  if (arr) return arr.map((x) => String(x ?? '').trim()).filter(Boolean);
  const t = String(v ?? '').trim();
  if (!t) return [];
  return t.split('\n').map((s) => s.replace(/^\s*[•·\-*]\s*/, '').trim()).filter(Boolean);
}

function sbrText(v) {
  const items = sbrList(v);
  return items.join('\n');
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
  if (/[\u4e00-\u9fff]/.test(raw)) return raw;
  const plain = raw.replace(/^[^\p{L}]+/u, '').trim().toLowerCase();
  return SBR_BADGE_MAP[plain] || meta.badge || raw;
}

// 阶段范围：优先后端下发 period，其次扁平字段，最后按里程碑语义推导
// （存量报告在后端未升级时也能显示本阶段节次）。
function sbrPeriod(report) {
  const p = (report.period && typeof report.period === 'object') ? report.period : {};
  const meta = SBR_TYPE_META[report.report_type] || {};
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const to = num(p.to_lesson) ?? num(report.period_to_lesson)
    ?? num(report.total_lessons_completed) ?? meta.to ?? null;
  const from = num(p.from_lesson) ?? num(report.period_from_lesson)
    ?? (to != null && num(p.lesson_count) ? to - num(p.lesson_count) + 1 : null)
    ?? meta.from ?? (to != null ? 1 : null);
  const count = num(p.lesson_count) ?? num(report.stage_lesson_count)
    ?? (from != null && to != null && to >= from ? to - from + 1 : null);
  return { from, to, count };
}

// 五维分：只认 0–5 的服务端阶段均分；存量百分制（>5）是旧 AI 编造值，
// 一律丢弃不展示。radar 缺失时回落四维 score_*（词汇无对应字段显 —）。
function sbrDims(report) {
  const radar = sbrParseJson(report.radar_scores)
    || (report.radar_scores && typeof report.radar_scores === 'object' ? report.radar_scores : null);
  return SBR_DIMS.map((d) => {
    let val = null;
    if (radar) {
      for (const k of [d.key, ...d.legacy]) {
        const n = Number(radar[k]);
        if (radar[k] != null && Number.isFinite(n) && n > 0 && n <= 5) { val = n; break; }
      }
    }
    if (val == null && d.scoreField) {
      const n = Number(report[d.scoreField]);
      if (report[d.scoreField] != null && Number.isFinite(n) && n > 0 && n <= 5) val = n;
    }
    return { ...d, val };
  });
}

function sbrRadarSvg(dims) {
  const cx = 130; const cy = 112; const radius = 76;
  const pt = (i, frac) => {
    const angle = (-90 + i * 72) * Math.PI / 180;
    return [cx + radius * frac * Math.cos(angle), cy + radius * frac * Math.sin(angle)];
  };
  const poly = (frac) => dims.map((_, i) => pt(i, frac).map((n) => n.toFixed(1)).join(',')).join(' ');
  const dataPoly = dims.map((d, i) => pt(i, (d.val ?? 0) / 5).map((n) => n.toFixed(1)).join(',')).join(' ');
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
    const [x, y] = pt(i, (d.val ?? 0) / 5);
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

// renderStageReportHtml(report, opts)
// opts: { isNew?: boolean, actionsHtml?: string（按钮区，两端唯一允许
//         不同之处，由调用方注入）, includeCss?: boolean（默认 true） }
export function renderStageReportHtml(report, opts = {}) {
  const r = report || {};
  const meta = SBR_TYPE_META[r.report_type] || { medal: '📋', label: '阶段评估报告' };
  const period = sbrPeriod(r);
  const badge = sbrBadge(r);
  const date = String(r.created_at || r.published_at || '').substring(0, 10);
  const newVocab = r.new_vocabulary_count ?? r.period?.new_vocabulary_count ?? null;
  const cumulative = r.vocabulary_count ?? null;
  const dims = sbrDims(r);
  const hasDims = dims.some((d) => d.val != null);

  let h = opts.includeCss === false ? '' : `<style>${STAGE_REPORT_CSS}</style>`;
  h += '<article class="sbr-card">';
  h += '<div class="sbr-head"><div>';
  h += `<span class="sbr-pill">${meta.medal} ${sbrEsc(meta.label)}`;
  if (badge) h += ` <span class="sbr-badge">${sbrEsc(badge)}</span>`;
  if (opts.isNew) h += ' <span class="sbr-new">NEW</span>';
  h += '</span>';
  h += '<div class="sbr-meta">';
  if (period.from != null && period.to != null) {
    h += `本阶段：第 ${period.from}–${period.to} 节正式课 · `;
  }
  h += `授课老师：${sbrEsc(r.teacher_name || '—')}`;
  if (date) h += ` · 评估日期：${sbrEsc(date)}`;
  h += '<br>根据老师每节课的反馈整理</div>';
  if (r.from_level || r.to_level) {
    h += `<div class="sbr-level">🎓 级别：${sbrEsc(r.from_level || '入学')} → ${sbrEsc(r.to_level || '')}</div>`;
  }
  h += '</div>';
  if (opts.actionsHtml) h += `<div class="sbr-actions">${opts.actionsHtml}</div>`;
  h += '</div>';

  h += '<div class="sbr-stats">';
  h += `<div class="sbr-stat"><span>📚 本阶段完成</span><b>${period.count != null ? `${period.count} 节` : '—'}</b></div>`;
  h += `<div class="sbr-stat"><span>🔤 本阶段新增词汇</span><b>${newVocab != null ? `${sbrEsc(newVocab)} 个` : '—'}</b></div>`;
  h += `<div class="sbr-stat"><span>📈 累计积累词汇</span><b>${cumulative != null ? `${sbrEsc(cumulative)} 个` : '—'}</b></div>`;
  h += '</div>';

  h += sbrSection('sbr-summary', '📋 阶段总结',
    sbrText(r.summary) ? `<p>${sbrEsc(sbrText(r.summary))}</p>` : '');
  h += sbrSection('sbr-growth', '🌟 看得见的进步', sbrListHtml(sbrList(r.stage_growth_insights)));

  if (hasDims) {
    let inner = '<div class="sbr-radar-flex">' + sbrRadarSvg(dims) + '<div class="sbr-dims">';
    dims.forEach((d) => {
      const pct = d.val != null ? Math.min(100, Math.max(0, d.val / 5 * 100)) : 0;
      inner += '<div class="sbr-dim"><div class="sbr-dim-row">'
        + `<span>${d.icon} ${sbrEsc(d.label)}</span>`
        + `<b style="color:${d.color}">${d.val != null ? d.val.toFixed(1) : '—'}</b></div>`
        + `<div class="sbr-bar"><i style="width:${pct}%;background:${d.color}"></i></div></div>`;
    });
    inner += '</div></div>';
    inner += '<div class="sbr-src">老师每节课五维评分的阶段平均，不是考试分数。</div>';
    h += sbrSection('sbr-radar', '📊 五维评分（5 分制）', inner);
  }

  const strengths = sbrListHtml(sbrList(r.strengths));
  const improvements = sbrListHtml(sbrList(r.improvements));
  if (strengths || improvements) {
    h += '<div class="sbr-two">'
      + sbrSection('sbr-good', '💪 亮点优势', strengths)
      + sbrSection('sbr-improve', '📈 还在练习中', improvements)
      + '</div>';
  }

  const strategy = sbrStrategyText(r.next_phase_strategy);
  h += sbrSection('sbr-next', '🎯 下一阶段目标', strategy ? `<p>${sbrEsc(strategy)}</p>` : '');
  h += sbrSection('sbr-home', '🏠 在家可以这样陪',
    sbrText(r.recommendation) ? `<p>${sbrEsc(sbrText(r.recommendation))}</p>` : '');
  h += sbrSection('sbr-teacher', '💌 老师寄语',
    sbrText(r.teacher_message) ? `<p>${sbrEsc(sbrText(r.teacher_message))}</p>` : '');

  const recUrl = String(r.highlight_recording_url || '').trim();
  if (/^https?:\/\//i.test(recUrl)) {
    h += '<section class="sbr-sec sbr-rec"><span>📹 阶段高光实录回放</span>'
      + `<a href="${sbrEsc(recUrl)}" target="_blank" rel="noopener noreferrer">▶️ 点击观看</a></section>`;
  }

  h += '</article>';
  return h;
}
