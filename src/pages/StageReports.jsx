/**
 * StageReports — 智能教研 · 阶段评估报告管理入口（2026-12-22，替代教师分享空壳页）。
 *
 * 口径（Roger 定版，不动后端）：
 * - 里程碑 8/30/60/100 节完课自动生成 scheduled 报告，24h 后 cron 自动发布；
 *   待发布（scheduled）可直接编辑修改，保存不重置自动发送时间，到点仍自动
 *   发送给家长，未手动发送也不丢；也可保存并立即发布。本页看状态、处理
 *   异常，并保留手动生成（ai-generate 预览 → 确认落库）。
 * - 临近里程碑 = 差 ≤3 节到下一里程碑（或正好达标但报告未生成）。
 * - fallback 回落模板红标需复核；scheduled 已过自动发布时间仍未发红标（cron 异常）。
 * - 已发布只可纠错（须填原因、留审计、不可撤回）；待发布可编辑/立即发布，
 *   编辑期间到点被自动发送的，保存时切到已发布视图、改走纠错；
 *   草稿可编辑/删除（删除仅草稿，前端先守卫，后端再守卫）。
 * - 不编数据：任一数据源失败显式报错，KPI 显示 —，不拿 0 冒充。
 *
 * 临近里程碑计数：students + classes(status=completed) 前端聚合，口径与后端
 * reportStats 一致（completed 且非体验课，is_trial 为空的旧课也算正式课，
 * 故不用服务端 is_trial=0 筛选以免漏掉空值旧课）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, CalendarClock, CheckCircle2, Eye, FileText, Loader2,
  Pencil, Plus, RefreshCw, Search, Send, Sparkles, Trash2, X,
} from 'lucide-react';
import PageShell, { PageHeader } from '../components/PageShell';
import ListState from '../components/ListState';
import AiSettingsModal from '../components/AiSettingsModal';
import Modal, { useDialogA11y } from '../components/Modal';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { showToast } from '../components/toast';
import { stageReportOps, studentOps, teacherOps, classOps, aiSettingsOps } from '../store/api';
import { renderStageReportHtml } from '../shared/stageReportRender.js';

const MILESTONES = [8, 30, 60, 100];
const NEAR_THRESHOLD = 3;

const REPORT_TYPE_META = {
  milestone_8: { label: '8 节', medal: '🥉' },
  milestone_30: { label: '30 节', medal: '🥈' },
  milestone_60: { label: '60 节', medal: '🥇' },
  milestone_100: { label: '100 节', medal: '💎' },
  level_up: { label: '升级报告', medal: '🎓' },
};

const STATUS_META = {
  published: { label: '已发布', variant: 'success' },
  scheduled: { label: '待发布', variant: 'warning' },
  draft: { label: '草稿', variant: 'default' },
};

const SOURCE_META = {
  ai: { label: 'AI 生成', variant: 'primary' },
  fallback: { label: '回落模板 · 需复核', variant: 'danger' },
  manual: { label: '手动生成', variant: 'default' },
};

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'scheduled', label: '待发布' },
  { key: 'published', label: '已发布' },
  { key: 'draft', label: '草稿' },
  { key: 'fallback', label: '回落需复核' },
  { key: 'near', label: '临近里程碑' },
];

const TEXT_FIELDS = [
  { key: 'summary', label: '阶段总结', rows: 4 },
  { key: 'strengths', label: '优势亮点', rows: 3 },
  { key: 'improvements', label: '小建议，慢慢练', rows: 3 },
  { key: 'recommendation', label: '在家可以这样陪', rows: 3 },
  { key: 'teacher_message', label: '老师寄语', rows: 3 },
  { key: 'stage_growth_insights', label: '看得见的进步', rows: 3 },
  { key: 'next_phase_strategy', label: '下一阶段目标', rows: 3 },
];

const SCORE_FIELDS = [
  { key: 'score_listening', label: '听力' },
  { key: 'score_speaking', label: '口语' },
  { key: 'score_interaction', label: '互动' },
  { key: 'score_pronunciation', label: '发音' },
];

const BODY_KEYS = ['summary', 'strengths', 'improvements', 'recommendation', 'teacher_message'];

// 后端时间两种形状：ISO（scheduled/published）与 SQLite datetime('now')
// 的 "YYYY-MM-DD HH:MM:SS"（UTC 无时区标记）。统一按 UTC 解析后转上海时间显示。
function parseTime(v) {
  if (!v) return null;
  const s = String(v).trim();
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtTime(v) {
  const d = parseTime(v);
  if (!d) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(d).replace(/\//g, '-');
}

function studentLabel(r) {
  const name = r.student_name || '';
  const en = r.student_english_name || '';
  if (name && en && name !== en) return `${name} (${en})`;
  return name || en || `学员 #${r.student_id}`;
}

// 自动发送时间：优先 scheduled_publish_at，缺失时按生成 +24h 兜底（与后端口径一致）
function scheduledDue(r) {
  const due = parseTime(r?.scheduled_publish_at);
  if (due) return due;
  const created = parseTime(r?.created_at);
  return created ? new Date(created.getTime() + 24 * 3600 * 1000) : null;
}

function isOverdue(r, now) {
  if (r.status !== 'scheduled') return false;
  const due = scheduledDue(r);
  return !!due && due.getTime() < now;
}

function overdueText(r, now) {
  const due = scheduledDue(r);
  if (!due) return '发布时间缺失 · 数据异常';
  const hours = Math.floor((now - due.getTime()) / 3600000);
  return hours >= 24 ? `超期 ${Math.floor(hours / 24)} 天未自动发布` : `已超期 ${Math.max(hours, 1)} 小时未自动发布`;
}

// 距自动发送还剩多久（打开抽屉时按 now 计算即可，不做秒级跳动）
function remainingText(r, now) {
  const due = scheduledDue(r);
  if (!due) return '';
  const mins = Math.ceil((due.getTime() - now) / 60000);
  if (mins <= 0) return '';
  if (mins < 60) return `剩约 ${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (hours < 24) return rest ? `剩约 ${hours} 小时 ${rest} 分钟` : `剩约 ${hours} 小时`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours ? `剩约 ${days} 天 ${restHours} 小时` : `剩约 ${days} 天`;
}

// 编辑期间到点被 cron 自动发布后，保存会撞「已发布纠错须填原因」类校验：
// 认后端错误码 ALREADY_PUBLISHED，以及 correction_reason 字段校验（details/文案）
function isAlreadyPublishedError(e) {
  if (!e) return false;
  if (e.code === 'ALREADY_PUBLISHED') return true;
  const details = Array.isArray(e.details) ? e.details : [];
  if (details.some((d) => d && (d.field === 'correction_reason'
    || String(d.message || '').includes('correction_reason')))) return true;
  const msg = String(e.message || e);
  return msg.includes('ALREADY_PUBLISHED') || msg.includes('correction_reason')
    || (msg.includes('已发布') && msg.includes('纠错'));
}

function bodyPresent(obj) {
  return BODY_KEYS.some((k) => String(obj?.[k] || '').trim().length > 0);
}

const inputCls = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-primary-500';
const labelCls = 'block text-xs font-medium text-gray-500 mb-1';

export default function StageReports() {
  const [reports, setReports] = useState(null); // null=未加载
  const [loadError, setLoadError] = useState('');
  const [nearInputs, setNearInputs] = useState(null); // {students, teachers, classes}
  const [nearError, setNearError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const [drawer, setDrawer] = useState(null); // {report, editing, form, reason, error, notice, saving, publishing}
  const [genOpen, setGenOpen] = useState(false);
  const [genPreset, setGenPreset] = useState(null); // {studentId, reportType, teacherId}
  const [busyId, setBusyId] = useState(null);
  const [aiStatus, setAiStatus] = useState(null); // 智能教研独立配置 {configured, model, source} | null 未知
  const [aiStatusError, setAiStatusError] = useState('');
  const [showAiSettings, setShowAiSettings] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [repRes, stuRes, teaRes, clsRes, aiRes, settingsRes] = await Promise.allSettled([
      stageReportOps.listAll(),
      studentOps.getAll(),
      teacherOps.getAll(),
      classOps.getAll({ status: 'completed' }),
      stageReportOps.aiStatus(),
      aiSettingsOps.get('stage-reports'),
    ]);
    if (settingsRes.status === 'fulfilled' && settingsRes.value) {
      // 状态条以智能教研独立配置（scope=stage-reports）为准：configured/
      // model/source 都取本 scope，不借教材库的配置
      setAiStatus({
        configured: !!settingsRes.value.configured,
        model: settingsRes.value.model || '',
        source: settingsRes.value.source || 'none',
      });
      setAiStatusError('');
    } else if (aiRes.status === 'fulfilled') {
      // settings 拉取失败时回落 ai-status 显示（仍是阶段报告的配置状态）
      setAiStatus(aiRes.value || null);
      setAiStatusError('');
    } else {
      setAiStatus(null);
      setAiStatusError(settingsRes.reason?.message || aiRes.reason?.message || 'AI 配置状态加载失败');
    }
    if (repRes.status === 'fulfilled') {
      setReports(Array.isArray(repRes.value) ? repRes.value : []);
      setLoadError('');
    } else {
      setLoadError(repRes.reason?.message || '阶段报告加载失败');
    }
    if (stuRes.status === 'fulfilled' && teaRes.status === 'fulfilled' && clsRes.status === 'fulfilled') {
      setNearInputs({
        students: Array.isArray(stuRes.value) ? stuRes.value : [],
        teachers: Array.isArray(teaRes.value) ? teaRes.value : [],
        classes: Array.isArray(clsRes.value) ? clsRes.value : [],
      });
      setNearError('');
    } else {
      const bad = [stuRes, teaRes, clsRes].find((r) => r.status === 'rejected');
      setNearError(bad?.reason?.message || '临近里程碑数据加载失败');
    }
    setNow(Date.now());
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  // 智能教研 AI 设置保存/清除后只刷新本处状态条：先用弹窗回读的
  // stage-reports 配置即时更新（configured/model/source），再回读本
  // scope 对齐；回读失败不推翻弹窗已确认的生效状态。
  const handleAiSettingsChanged = useCallback(async (fresh) => {
    if (fresh) {
      setAiStatus({
        configured: !!fresh.configured,
        model: fresh.model || '',
        source: fresh.source || 'none',
      });
      setAiStatusError('');
    }
    try {
      const status = await aiSettingsOps.get('stage-reports');
      setAiStatus({
        configured: !!status?.configured,
        model: status?.model || '',
        source: status?.source || 'none',
      });
      setAiStatusError('');
    } catch (e) {
      // 弹窗已回读确认生效，回读拉取失败不推翻它；无回读值时才报错
      if (!fresh) setAiStatusError(e?.message || 'AI 配置状态加载失败');
    }
  }, []);

  // ---- 临近里程碑聚合 ----
  const nearList = useMemo(() => {
    if (!nearInputs || !reports) return null;
    const { students, teachers, classes } = nearInputs;
    const teacherName = new Map(teachers.map((t) => [String(t.id), t.name || t.english_name || '']));
    const completed = new Map(); // studentId -> count
    const lastTeacher = new Map(); // studentId -> {date, teacherId, teacherName}
    for (const c of classes) {
      if (c.is_trial === 1 || c.is_trial === true || c.is_trial === '1') continue;
      const sid = String(c.student_id);
      completed.set(sid, (completed.get(sid) || 0) + 1);
      const prev = lastTeacher.get(sid);
      const dateKey = `${c.date || ''} ${c.start_time || ''}`;
      if (!prev || dateKey > prev.dateKey) {
        lastTeacher.set(sid, {
          dateKey,
          teacherId: c.teacher_id ?? null,
          teacherName: (c.teacher_id != null && teacherName.get(String(c.teacher_id))) || c.teacher || '',
        });
      }
    }
    const reportKeys = new Set(reports.map((r) => `${r.student_id}:${r.report_type}`));
    const out = [];
    for (const s of students) {
      if (s.status === 'graduated') continue;
      const count = completed.get(String(s.id)) || 0;
      let milestone = null;
      let diff = null;
      if (MILESTONES.includes(count) && !reportKeys.has(`${s.id}:milestone_${count}`)) {
        milestone = count; diff = 0; // 已达标但报告未生成（自动生成可能漏掉）
      } else {
        const next = MILESTONES.find((m) => m > count);
        if (next && next - count <= NEAR_THRESHOLD
          && !reportKeys.has(`${s.id}:milestone_${next}`)) {
          milestone = next; diff = next - count;
        }
      }
      if (milestone == null) continue;
      const lt = lastTeacher.get(String(s.id));
      out.push({
        studentId: s.id,
        name: s.name || '',
        englishName: s.english_name || '',
        status: s.status || '',
        completed: count,
        milestone,
        diff,
        teacherId: lt?.teacherId ?? null,
        teacherName: lt?.teacherName || '',
      });
    }
    return out.sort((a, b) => a.diff - b.diff || b.completed - a.completed);
  }, [nearInputs, reports]);

  const kpis = useMemo(() => {
    if (!reports) return null;
    const published = reports.filter((r) => r.status === 'published');
    return {
      published: published.length,
      publishedStudents: new Set(published.map((r) => r.student_id)).size,
      scheduled: reports.filter((r) => r.status === 'scheduled').length,
      overdue: reports.filter((r) => isOverdue(r, now)).length,
      fallback: reports.filter((r) => r.generation_source === 'fallback').length,
      near: nearList ? nearList.length : null,
    };
  }, [reports, nearList, now]);

  const visibleReports = useMemo(() => {
    if (!reports) return [];
    const q = query.trim().toLowerCase();
    const priority = (r) => (isOverdue(r, now) ? 0 : r.status === 'scheduled' ? 1 : r.status === 'draft' ? 2 : 3);
    return reports
      .filter((r) => {
        if (filter === 'scheduled' || filter === 'published' || filter === 'draft') {
          if (r.status !== filter) return false;
        } else if (filter === 'fallback') {
          if (r.generation_source !== 'fallback') return false;
        }
        if (!q) return true;
        return [r.student_name, r.student_english_name, r.teacher_name]
          .some((v) => String(v || '').toLowerCase().includes(q));
      })
      .slice()
      .sort((a, b) => priority(a) - priority(b)
        || String(b.created_at || '').localeCompare(String(a.created_at || ''))
        || b.id - a.id);
  }, [reports, filter, query, now]);

  const visibleNear = useMemo(() => {
    if (!nearList) return [];
    const q = query.trim().toLowerCase();
    if (!q) return nearList;
    return nearList.filter((n) => [n.name, n.englishName, n.teacherName]
      .some((v) => String(v || '').toLowerCase().includes(q)));
  }, [nearList, query]);

  // ---- 操作 ----
  const openDrawer = async (row, editing) => {
    setNow(Date.now()); // 抽屉倒计时按打开时刻算
    setDrawer({
      report: row, editing, form: { ...row }, reason: '', error: '', notice: '',
      saving: false, publishing: false, loadingDetail: true,
      regenBusy: false, regenPreview: null, regenReason: '',
    });
    try {
      const detail = await stageReportOps.get(row.id);
      setDrawer((d) => (d && d.report.id === row.id
        ? { ...d, report: detail, form: { ...detail }, loadingDetail: false } : d));
    } catch (e) {
      setDrawer((d) => (d && d.report.id === row.id
        ? { ...d, loadingDetail: false, error: `详情刷新失败（显示列表数据）：${e.message || e}` } : d));
    }
  };

  const publishNow = async (r) => {
    if (!bodyPresent(r)) {
      showToast('报告正文为空，不可发布，请先编辑填写正文', 'error');
      return;
    }
    if (!window.confirm(`立即发布 ${studentLabel(r)} 的${REPORT_TYPE_META[r.report_type]?.label || ''}阶段报告？发布后家长可见、不可撤回。`)) return;
    setBusyId(r.id);
    try {
      await stageReportOps.publishNow(r.id);
      showToast('已发布，家长可见', 'success');
      setDrawer(null);
      await load();
    } catch (e) {
      showToast(`发布失败：${e.message || e}`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const deleteDraft = async (r) => {
    if (r.status !== 'draft') {
      showToast('只有草稿可删除', 'error');
      return;
    }
    if (!window.confirm(`删除 ${studentLabel(r)} 的草稿报告？此操作不可恢复。`)) return;
    setBusyId(r.id);
    try {
      await stageReportOps.remove(r.id);
      showToast('草稿已删除', 'success');
      setDrawer(null);
      await load();
    } catch (e) {
      showToast(`删除失败：${e.message || e}`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  // 保存失败且报告已被自动发送：刷新详情切到已发布视图，明示改走纠错，
  // 不把后端原始校验错误直接抛给用户。刷新后仍非已发布则返回 false 走原报错。
  const switchToPublishedAfterAutoSend = async (reportId, savedAlready = false) => {
    try {
      const detail = await stageReportOps.get(reportId);
      if (detail?.status !== 'published') return false;
      setDrawer((d) => (d && d.report.id === reportId ? {
        ...d,
        report: detail,
        form: { ...detail },
        editing: false,
        reason: '',
        error: '',
        notice: savedAlready
          ? '报告已到时间自动发送给家长（本次修改已保存并随报告发出）。如需再修改请走纠错（须填原因、留审计）。'
          : '报告已到时间自动发送给家长，本次修改未保存。如需修改请走纠错（须填原因、留审计）。',
        saving: false,
        publishing: false,
        loadingDetail: false,
      } : d));
      await load();
      return true;
    } catch {
      return false;
    }
  };

  // thenPublish=true 为「保存并立即发布」：先 PATCH 保存、再 publish-now，
  // 任一步失败都显式报错，不假成功（保存成功发布失败会明说已保存未发布）。
  const saveDrawer = async (thenPublish = false) => {
    if (!drawer || drawer.saving) return;
    const { report, form, reason } = drawer;
    if (thenPublish && report.status === 'published') return;
    if (report.status === 'published' && !reason.trim()) {
      setDrawer((d) => ({ ...d, error: '已发布报告纠错须填写纠错原因（留审计）' }));
      return;
    }
    if (thenPublish && !bodyPresent(form)) {
      setDrawer((d) => ({ ...d, error: '报告正文为空，不可发布，请先填写正文' }));
      return;
    }
    if (thenPublish && !window.confirm(
      `保存并立即发布 ${studentLabel(report)} 的${REPORT_TYPE_META[report.report_type]?.label || ''}阶段报告？发布后家长可见、不可撤回。`,
    )) return;
    const patch = { version: report.version ?? 1 };
    for (const f of TEXT_FIELDS) patch[f.key] = String(form[f.key] || '').trim() || null;
    for (const f of SCORE_FIELDS) {
      const v = form[f.key];
      patch[f.key] = v === '' || v == null ? null : Number(v);
    }
    patch.from_level = String(form.from_level || '').trim() || null;
    patch.to_level = String(form.to_level || '').trim() || null;
    patch.badge_name = String(form.badge_name || '').trim() || null;
    patch.highlight_recording_url = String(form.highlight_recording_url || '').trim() || null;
    if (report.status === 'published') patch.correction_reason = reason.trim();
    setDrawer((d) => ({ ...d, saving: true, publishing: thenPublish, error: '', notice: '' }));
    try {
      await stageReportOps.update(report.id, patch);
    } catch (e) {
      if (report.status !== 'published' && isAlreadyPublishedError(e)
        && await switchToPublishedAfterAutoSend(report.id)) return;
      setDrawer((d) => (d ? {
        ...d, saving: false, publishing: false, error: `保存失败：${e.message || e}`,
      } : d));
      return;
    }
    if (!thenPublish) {
      const due = scheduledDue(report);
      showToast(
        report.status === 'published'
          ? '纠错已保存（已留审计）'
          : report.status === 'scheduled'
            ? `已保存，将于 ${due ? fmtTime(due.toISOString()) : '计划时间'} 自动发送`
            : '已保存',
        'success',
      );
      setDrawer(null);
      await load();
      return;
    }
    try {
      await stageReportOps.publishNow(report.id);
    } catch (e) {
      if (isAlreadyPublishedError(e) && await switchToPublishedAfterAutoSend(report.id, true)) return;
      // 已保存、未发布：刷新详情同步版本/状态，留在编辑态可重试，不假成功
      let synced = null;
      try { synced = await stageReportOps.get(report.id); } catch { synced = null; }
      setDrawer((d) => (d ? {
        ...d,
        ...(synced ? { report: synced, form: { ...synced } } : {}),
        editing: !!synced,
        saving: false,
        publishing: false,
        error: synced
          ? `已保存，但立即发布失败：${e.message || e}。报告尚未发布，可重试发布${report.status === 'scheduled' ? '或等自动发送' : ''}。`
          : `已保存，但立即发布失败：${e.message || e}。详情刷新也失败，请关闭后重新打开再确认状态。`,
      } : d));
      await load();
      return;
    }
    showToast('已保存并发布，家长可见', 'success');
    setDrawer(null);
    await load();
  };

  // 手动调整生成：先预览（不落库）→ 确认覆盖。AI 未配置/失败明示，不假成功。
  const regenPreviewRun = async () => {
    if (!drawer || drawer.regenBusy) return;
    const { report } = drawer;
    setDrawer((d) => ({ ...d, regenBusy: true, error: '', notice: '', regenPreview: null }));
    try {
      const res = await stageReportOps.regenerate(report.id, {});
      setDrawer((d) => (d && d.report.id === report.id
        ? { ...d, regenBusy: false, regenPreview: res.preview } : d));
    } catch (e) {
      setDrawer((d) => (d ? {
        ...d, regenBusy: false,
        error: e.code === 'NOT_CONFIGURED'
          ? 'AI 未配置：自动生成只能回落事实模板。点页顶「智能教研 AI 设置」配置后即可重新生成；也可先点「纠错/编辑」手动补充正文。'
          : `AI 重新生成失败：${e.message || e}。原报告未改动。`,
      } : d));
    }
  };

  const regenApply = async () => {
    if (!drawer || drawer.regenBusy) return;
    const { report, regenReason } = drawer;
    if (report.status === 'published' && !regenReason.trim()) {
      setDrawer((d) => ({ ...d, error: '已发布报告重新生成覆盖须填写纠错原因（留审计）' }));
      return;
    }
    if (!window.confirm(report.status === 'published'
      ? `用 AI 新内容覆盖 ${studentLabel(report)} 已发布的阶段报告？家长将看到新内容（留审计、不可撤回）。`
      : `用 AI 新内容覆盖 ${studentLabel(report)} 的阶段报告？${report.status === 'scheduled' ? '自动发送时间不变，到点仍自动发送。' : ''}`)) return;
    setDrawer((d) => ({ ...d, regenBusy: true, error: '' }));
    try {
      await stageReportOps.regenerate(report.id, {
        confirm: true,
        ...(report.status === 'published' ? { correction_reason: regenReason.trim() } : {}),
      });
      showToast('已用 AI 重新生成并覆盖（生成方式已标 AI 生成）', 'success');
      setDrawer(null);
      await load();
    } catch (e) {
      setDrawer((d) => (d ? {
        ...d, regenBusy: false,
        error: e.code === 'NOT_CONFIGURED'
          ? 'AI 未配置：点页顶「智能教研 AI 设置」配置后可重新生成。原报告未改动。'
          : `覆盖失败：${e.message || e}。原报告未改动，请刷新后重试。`,
      } : d));
    }
  };

  const openGenerate = (preset) => {
    setGenPreset(preset || null);
    setGenOpen(true);
  };

  const kpiCards = [
    {
      key: 'published', value: kpis?.published, filter: 'published',
      label: kpis ? `已发布报告 · ${kpis.publishedStudents} 名学员` : '已发布报告',
      valueCls: 'text-gray-900',
    },
    {
      key: 'scheduled', value: kpis?.scheduled, filter: 'scheduled',
      label: kpis && kpis.overdue > 0 ? `待发布 · ${kpis.overdue} 份超期未发` : '待发布（24h 内自动发）',
      valueCls: kpis && kpis.overdue > 0 ? 'text-danger-600' : 'text-warning-600',
    },
    {
      key: 'near', value: kpis?.near, filter: 'near',
      label: `临近里程碑（差 ≤${NEAR_THRESHOLD} 节）`,
      valueCls: 'text-gray-900',
    },
    {
      key: 'fallback', value: kpis?.fallback, filter: 'fallback',
      label: '回落模板生成 · 需复核',
      valueCls: kpis && kpis.fallback > 0 ? 'text-danger-600' : 'text-success-600',
    },
  ];

  const aiSourceLabel = aiStatus?.source === 'database'
    ? ' · 服务端保存'
    : aiStatus?.source === 'environment' ? ' · 环境变量' : '';

  return (
    <PageShell>
      <PageHeader
        title="智能教研 · 阶段评估报告"
        subtitle="里程碑 8 / 30 / 60 / 100 节自动生成，24 小时后自动发布给家长；待发布可直接修改，保存后仍按原时间自动发送。"
        icon={Sparkles}
        actions={(
          <>
            <Button variant="outline" onClick={load} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'animate-spin mr-1.5' : 'mr-1.5'} aria-hidden="true" />
              刷新
            </Button>
            <Button onClick={() => openGenerate(null)}>
              <Plus size={15} className="mr-1.5" aria-hidden="true" />
              手动生成
            </Button>
          </>
        )}
      />

      {/* 智能教研 AI 配置状态（scope=stage-reports 独立配置，只影响阶段
          报告生成、不影响教材库）：未配置时自动生成回落事实模板，明示而非静默 */}
      {aiStatus && !aiStatus.configured && (
        <div className="flex flex-wrap items-center gap-3 bg-danger-50 border border-danger-100 text-danger-700 text-sm rounded-xl px-4 py-3" role="alert">
          <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
          <span className="flex-1 min-w-[220px]">
            智能教研 AI 未配置：里程碑自动生成只能回落事实统计模板（红标「回落模板」）。
            点「智能教研 AI 设置」填入接口、模型与密钥保存后即可生效（只影响智能教研，不影响教材库）；配置前也可手动编辑补充正文。
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAiSettings(true)}
            className="bg-white shrink-0 whitespace-nowrap"
          >
            <Sparkles size={14} className="mr-1.5" aria-hidden="true" />
            智能教研 AI 设置
          </Button>
        </div>
      )}
      {aiStatus?.configured && (
        <div className="flex flex-wrap items-center gap-3 text-[13px] text-gray-500">
          <span className="flex items-center gap-1.5 flex-1 min-w-[220px]">
            <Sparkles size={14} className="text-primary-600 shrink-0" aria-hidden="true" />
            <span>
              智能教研 AI 已配置{aiStatus.model ? `（${aiStatus.model}${aiSourceLabel}）` : ''}：自动生成走 AI，只影响智能教研、不影响教材库；回落报告点开详情可「AI 重新生成」。
            </span>
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAiSettings(true)}
            className="bg-white shrink-0 whitespace-nowrap"
          >
            <Sparkles size={14} className="mr-1.5" aria-hidden="true" />
            智能教研 AI 设置
          </Button>
        </div>
      )}
      {aiStatusError && (
        <div className="flex flex-wrap items-center gap-3 bg-warning-50 border border-warning-100 text-warning-700 text-sm rounded-xl px-4 py-3" role="alert">
          <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
          <span className="flex-1 min-w-[220px]">智能教研 AI 配置状态加载失败（报告列表不受影响）：{aiStatusError}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAiSettings(true)}
            className="bg-white shrink-0 whitespace-nowrap"
          >
            <Sparkles size={14} className="mr-1.5" aria-hidden="true" />
            智能教研 AI 设置
          </Button>
        </div>
      )}
      {!aiStatus && !aiStatusError && (
        <div className="flex flex-wrap items-center gap-3 text-[13px] text-gray-400">
          <span className="flex-1 min-w-[220px]">智能教研 AI 配置状态加载中…</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAiSettings(true)}
            className="bg-white shrink-0 whitespace-nowrap"
          >
            <Sparkles size={14} className="mr-1.5" aria-hidden="true" />
            智能教研 AI 设置
          </Button>
        </div>
      )}

      {/* KPI 带 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        {kpiCards.map((k) => (
          <button
            key={k.key}
            type="button"
            onClick={() => setFilter(k.filter)}
            className={`text-left bg-white border rounded-2xl px-4 py-4 shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${filter === k.filter ? 'border-primary-400 ring-1 ring-primary-200' : 'border-gray-100 hover:border-primary-200'}`}
          >
            <div className={`text-3xl font-bold leading-none ${k.valueCls}`}>
              {k.value == null ? '—' : k.value}
            </div>
            <div className="text-[13px] text-gray-500 mt-2">{k.label}</div>
          </button>
        ))}
      </div>

      {nearError && (
        <div className="flex items-start gap-2 bg-danger-50 border border-danger-100 text-danger-700 text-sm rounded-xl px-4 py-3" role="alert">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>临近里程碑数据加载失败，KPI 与临近组暂不可用（报告列表不受影响）：{nearError}</span>
        </div>
      )}

      {/* 筛选 + 搜索 */}
      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm p-3 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`px-4 py-2 rounded-full text-sm border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${filter === f.key ? 'bg-primary-600 border-primary-600 text-white font-semibold' : 'bg-white border-gray-200 text-gray-600 hover:border-primary-300 hover:text-primary-700'}`}
          >
            {f.label}
            {f.key === 'near' && nearList ? ` ${nearList.length}` : ''}
            {f.key === 'fallback' && kpis && kpis.fallback > 0 ? ` ${kpis.fallback}` : ''}
          </button>
        ))}
        <div className="relative flex-1 min-w-[180px]">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索学员 / 教师…"
            aria-label="搜索学员或教师"
            className="w-full pl-10 pr-4 py-2 text-sm border border-gray-200 rounded-full focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
      </div>

      {/* 主体 */}
      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
        {filter === 'near' ? (
          <ListState
            loading={loading && !nearList}
            error={nearError && !nearList ? nearError : ''}
            empty={!loading && visibleNear.length === 0}
            emptyText={query ? '没有匹配的临近里程碑学员' : '暂无临近里程碑学员'}
            emptyHint={`差 ≤${NEAR_THRESHOLD} 节到下一里程碑（或已达标未生成）的学员会出现在这里`}
            onRetry={load}
          >
            <NearTable rows={visibleNear} onGenerate={(n) => openGenerate({
              studentId: n.studentId, reportType: `milestone_${n.milestone}`, teacherId: n.teacherId,
            })}
            />
          </ListState>
        ) : (
          <ListState
            loading={loading && !reports}
            error={loadError && !reports ? loadError : ''}
            empty={!loading && visibleReports.length === 0}
            emptyText={query || filter !== 'all' ? '没有符合条件的报告' : '暂无阶段报告'}
            emptyHint="学员完课达里程碑后会自动生成，也可点右上角手动生成"
            onRetry={load}
          >
            <ReportTable
              rows={visibleReports}
              now={now}
              busyId={busyId}
              onOpen={openDrawer}
              onPublish={publishNow}
              onDelete={deleteDraft}
            />
          </ListState>
        )}
      </div>

      {filter === 'all' && nearList && nearList.length > 0 && (
        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 md:px-5 py-3.5 border-b border-gray-50 flex items-center gap-2">
            <CalendarClock size={16} className="text-primary-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-gray-800">临近里程碑（差 ≤{NEAR_THRESHOLD} 节）</h2>
            <span className="text-xs text-gray-400">达标后自动生成，也可提前手动生成</span>
          </div>
          <NearTable rows={visibleNear} onGenerate={(n) => openGenerate({
            studentId: n.studentId, reportType: `milestone_${n.milestone}`, teacherId: n.teacherId,
          })}
          />
        </div>
      )}

      <p className="text-[13px] text-gray-400 leading-relaxed">
        点报告进详情先看家长端完整报告预览（与家长看到的一模一样），下方可编辑各字段；
        管理员可纠错（须填原因、留审计），已发布不可撤回。家长只见已发布，机构同口径。
      </p>

      {drawer && (
        <DetailDrawer
          drawer={drawer}
          setDrawer={setDrawer}
          now={now}
          busy={busyId === drawer.report.id}
          onSave={() => saveDrawer(false)}
          onSaveAndPublish={() => saveDrawer(true)}
          onPublish={() => publishNow(drawer.report)}
          onDelete={() => deleteDraft(drawer.report)}
          aiConfigured={aiStatus?.configured}
          onRegenPreview={regenPreviewRun}
          onRegenApply={regenApply}
        />
      )}

      {genOpen && (
        <GenerateDialog
          preset={genPreset}
          students={nearInputs?.students || []}
          teachers={nearInputs?.teachers || []}
          inputsError={nearError}
          onClose={() => setGenOpen(false)}
          onDone={async () => { setGenOpen(false); await load(); }}
        />
      )}
      {showAiSettings && (
        <AiSettingsModal
          scope="stage-reports"
          onClose={() => setShowAiSettings(false)}
          onChanged={handleAiSettingsChanged}
        />
      )}
    </PageShell>
  );
}

function ReportTable({ rows, now, busyId, onOpen, onPublish, onDelete }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px] sm:text-sm sm:min-w-[640px]">
        <thead>
          <tr className="text-left text-gray-500 bg-gray-50/70 border-b border-gray-100">
            <th className="font-medium px-3 md:px-5 py-3">学员</th>
            <th className="font-medium px-3 py-3">里程碑</th>
            <th className="font-medium px-3 py-3 hidden md:table-cell">教师</th>
            <th className="font-medium px-3 py-3">状态</th>
            <th className="font-medium px-3 py-3 hidden sm:table-cell">生成方式</th>
            <th className="font-medium px-3 py-3 hidden lg:table-cell">时间</th>
            <th className="font-medium px-2 md:px-5 py-3 text-right">操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const type = REPORT_TYPE_META[r.report_type] || { label: r.report_type || '—', medal: '' };
            const status = STATUS_META[r.status] || { label: r.status || '—', variant: 'default' };
            const source = SOURCE_META[r.generation_source]
              || { label: r.generation_source || '历史记录', variant: 'default' };
            const overdue = isOverdue(r, now);
            const fallback = r.generation_source === 'fallback';
            return (
              <tr key={r.id} className={`border-b border-gray-50 last:border-0 ${overdue || fallback ? 'bg-danger-50/50' : ''}`}>
                <td className="px-3 md:px-5 py-3.5">
                  <button
                    type="button"
                    onClick={() => onOpen(r, false)}
                    className="font-semibold text-gray-900 hover:text-primary-700 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded"
                  >
                    {studentLabel(r)}
                  </button>
                  <div className="text-xs text-gray-400 mt-0.5">
                    已完课 {r.total_lessons_completed ?? '—'} 节
                    {r.badge_name && <span className="hidden sm:inline"> · {r.badge_name}</span>}
                  </div>
                </td>
                <td className="px-3 py-3.5 font-semibold text-gray-800 whitespace-nowrap">
                  {type.medal} {type.label}
                </td>
                <td className="px-3 py-3.5 text-gray-600 hidden md:table-cell">
                  {r.teacher_name || <span className="text-gray-400">未指定</span>}
                </td>
                <td className="px-3 py-3.5">
                  <Badge variant={overdue ? 'danger' : status.variant}>{status.label}</Badge>
                  {r.status === 'scheduled' && !overdue && (
                    <div className="text-xs text-gray-400 mt-1 whitespace-nowrap">
                      {fmtTime(r.scheduled_publish_at)} 自动发
                    </div>
                  )}
                  {overdue && (
                    <div className="text-xs font-medium text-danger-600 mt-1 flex items-center gap-1">
                      <AlertTriangle size={12} aria-hidden="true" />
                      {overdueText(r, now)}
                    </div>
                  )}
                  <div className="sm:hidden mt-1">
                    <Badge variant={source.variant}>{source.label}</Badge>
                  </div>
                </td>
                <td className="px-3 py-3.5 hidden sm:table-cell">
                  <Badge variant={source.variant}>{source.label}</Badge>
                </td>
                <td className="px-3 py-3.5 text-gray-500 whitespace-nowrap hidden lg:table-cell">
                  {fmtTime(r.published_at || r.created_at)}
                </td>
                <td className="px-3 md:px-5 py-3.5">
                  <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                    {r.status === 'published' && (
                      <>
                        <RowAction icon={Eye} label="查看" onClick={() => onOpen(r, false)} />
                        <RowAction icon={Pencil} label="纠错" onClick={() => onOpen(r, true)} />
                      </>
                    )}
                    {r.status === 'scheduled' && (
                      <>
                        <RowAction icon={Eye} label="预览" onClick={() => onOpen(r, false)} />
                        <RowAction icon={Pencil} label="编辑" onClick={() => onOpen(r, true)} />
                        <RowAction
                          icon={Send} label="立即发布" primary
                          disabled={busyId === r.id}
                          onClick={() => onPublish(r)}
                        />
                      </>
                    )}
                    {r.status === 'draft' && (
                      <>
                        <RowAction icon={Pencil} label="编辑" onClick={() => onOpen(r, true)} />
                        <RowAction
                          icon={Trash2} label="删除" danger
                          disabled={busyId === r.id}
                          onClick={() => onDelete(r)}
                        />
                      </>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RowAction({ icon, label, onClick, primary = false, danger = false, disabled = false }) {
  const Icon = icon;
  const cls = danger
    ? 'text-danger-600 hover:bg-danger-50 focus-visible:ring-danger-500'
    : primary
      ? 'text-primary-700 font-semibold hover:bg-primary-50 focus-visible:ring-primary-500'
      : 'text-primary-600 hover:bg-primary-50 focus-visible:ring-primary-500';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`inline-flex items-center gap-1 px-1.5 sm:px-2 py-1.5 rounded-lg text-[13px] transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 ${cls}`}
    >
      <Icon size={15} aria-hidden="true" />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function NearTable({ rows, onGenerate }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm sm:min-w-[560px]">
        <thead>
          <tr className="text-left text-gray-500 bg-gray-50/70 border-b border-gray-100">
            <th className="font-medium px-3 md:px-5 py-3">学员</th>
            <th className="font-medium px-3 py-3">下一里程碑</th>
            <th className="font-medium px-3 py-3 hidden md:table-cell">最近教师</th>
            <th className="font-medium px-3 py-3 hidden sm:table-cell">状态</th>
            <th className="font-medium px-2 md:px-5 py-3 text-right">操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((n) => {
            const type = REPORT_TYPE_META[`milestone_${n.milestone}`];
            const pct = Math.min(100, Math.round((n.completed / n.milestone) * 100));
            const name = n.name && n.englishName && n.name !== n.englishName
              ? `${n.name} (${n.englishName})` : (n.name || n.englishName || `学员 #${n.studentId}`);
            return (
              <tr key={n.studentId} className="border-b border-gray-50 last:border-0">
                <td className="px-3 md:px-5 py-3.5">
                  <div className="font-semibold text-gray-900">
                    {name}
                    {n.status === 'inactive' && <Badge variant="default" className="ml-2">已暂停</Badge>}
                  </div>
                  <div className="text-xs text-gray-400 mt-0.5">
                    已完课 {n.completed} 节{n.diff > 0 ? ` · 差 ${n.diff} 节到 ${n.milestone}` : ' · 已达标，报告未生成'}
                  </div>
                  <div className="h-1.5 w-28 bg-gray-100 rounded-full mt-1.5 overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-sky-400 to-primary-600 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </td>
                <td className="px-3 py-3.5 font-semibold text-gray-800 whitespace-nowrap">
                  {type.medal} {type.label}
                </td>
                <td className="px-3 py-3.5 text-gray-600 hidden md:table-cell">
                  {n.teacherName || <span className="text-gray-400">—</span>}
                </td>
                <td className="px-3 py-3.5 hidden sm:table-cell">
                  {n.diff === 0
                    ? <Badge variant="danger">已达标未生成</Badge>
                    : <Badge variant="default">未生成</Badge>}
                  <div className="text-xs text-gray-400 mt-1">达标自动生成</div>
                </td>
                <td className="px-2 md:px-5 py-3.5 text-right">
                  <RowAction icon={Sparkles} label="提前生成" primary onClick={() => onGenerate(n)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// 家长端报告预览：与家长端共用同一渲染源（src/shared/stageReportRender.js，
// 家长端由 scripts/sync-stage-report-render.mjs 内联同一文件），保证
// 智能教研里看到的与家长看到的一模一样（按钮区除外）。
function ParentReportPreview({ report, isNew = false }) {
  return (
    <div>
      <p className="text-xs font-medium text-gray-500 mb-1.5">
        家长端预览（与家长看到的一模一样）
      </p>
      <div dangerouslySetInnerHTML={{ __html: renderStageReportHtml(report, { isNew }) }} />
    </div>
  );
}

function DetailDrawer({ drawer, setDrawer, now, busy, onSave, onSaveAndPublish, onPublish, onDelete, aiConfigured, onRegenPreview, onRegenApply }) {
  const panelRef = useRef(null);
  const close = useCallback(() => setDrawer(null), [setDrawer]);
  useDialogA11y(true, close, panelRef);
  const { report: r, editing, form, reason, error, notice, saving, publishing, loadingDetail, regenBusy, regenPreview, regenReason } = drawer;
  const type = REPORT_TYPE_META[r.report_type] || { label: r.report_type || '—', medal: '' };
  const status = STATUS_META[r.status] || { label: r.status || '—', variant: 'default' };
  const source = SOURCE_META[r.generation_source]
    || { label: r.generation_source || '历史记录', variant: 'default' };
  const setField = (k, v) => setDrawer((d) => ({ ...d, form: { ...d.form, [k]: v } }));
  const due = r.status === 'scheduled' ? scheduledDue(r) : null;
  const overdue = r.status === 'scheduled' && isOverdue(r, now);
  const remaining = r.status === 'scheduled' && !overdue ? remainingText(r, now) : '';
  const canSaveAndPublish = editing && r.status !== 'published' && bodyPresent(form);

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-gray-900/50" onClick={close} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="阶段报告详情"
        tabIndex={-1}
        className="absolute inset-y-0 right-0 w-full sm:w-[640px] bg-white shadow-2xl flex flex-col outline-none"
      >
        <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-gray-900 truncate">
              {studentLabel(r)} · {type.medal} {type.label}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              <Badge variant={status.variant}>{status.label}</Badge>
              <Badge variant={source.variant}>{source.label}</Badge>
              <span className="text-xs text-gray-400">
                {r.teacher_name || '未指定教师'} · 已完课 {r.total_lessons_completed ?? '—'} 节 · 词汇 {r.vocabulary_count ?? '—'}
              </span>
            </div>
            <div className="text-xs text-gray-400 mt-1">
              生成 {fmtTime(r.created_at)}
              {r.scheduled_publish_at ? ` · 计划发布 ${fmtTime(r.scheduled_publish_at)}` : ''}
              {r.published_at ? ` · 已发布 ${fmtTime(r.published_at)}` : ''}
            </div>
          </div>
          <button
            type="button" onClick={close} aria-label="关闭详情"
            className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {r.status === 'scheduled' && (
            <div
              className={`flex items-start gap-2 border text-sm rounded-xl px-3.5 py-3 ${overdue || !due
                ? 'bg-danger-50 border-danger-100 text-danger-700'
                : 'bg-primary-50 border-primary-100 text-primary-700'}`}
              role={overdue || !due ? 'alert' : undefined}
            >
              {overdue || !due
                ? <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                : <CalendarClock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />}
              <span>
                {!due && '待发布 · 自动发送时间缺失（数据异常），仍可直接修改或立即发布，请联系管理员核查。'}
                {due && overdue && (
                  <>待发布已超期 · 原定 {fmtTime(due.toISOString())} 自动发送给家长，尚未发出；
                    仍可直接修改，保存后将在下次自动发送时发出，也可立即发布。</>
                )}
                {due && !overdue && (
                  <>待发布 · 将于 {fmtTime(due.toISOString())} 自动发送给家长
                    {remaining ? `（${remaining}）` : ''}；
                    可直接修改，保存后仍按原时间自动发送；也可立即发布。</>
                )}
              </span>
            </div>
          )}
          {notice && (
            <div className="flex items-start gap-2 bg-warning-50 border border-warning-100 text-warning-700 text-sm rounded-xl px-3.5 py-3" role="alert">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span className="break-words">{notice}</span>
            </div>
          )}
          {loadingDetail && (
            <p className="text-sm text-gray-400 flex items-center gap-2">
              <Loader2 size={15} className="animate-spin" aria-hidden="true" /> 刷新详情中…
            </p>
          )}
          {error && (
            <div className="flex items-start gap-2 bg-danger-50 border border-danger-100 text-danger-700 text-sm rounded-xl px-3.5 py-3" role="alert">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span className="break-words">{error}</span>
            </div>
          )}
          {r.generation_source === 'fallback' && (
            <div className="bg-danger-50 border border-danger-100 text-danger-700 text-sm rounded-xl px-3.5 py-3 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  此报告由回落模板生成（AI 未配置或生成失败），内容只有事实统计。
                  {aiConfigured === false
                    ? 'AI 尚未配置，点页顶「智能教研 AI 设置」配置后可在此「AI 重新生成」覆盖；也可先手动编辑补充正文。'
                    : '可点下方「AI 重新生成」预览新内容，确认后覆盖本报告；也可手动编辑补充。'}
                </span>
              </div>
              {!editing && !regenPreview && (
                <Button variant="outline" onClick={onRegenPreview} disabled={regenBusy}>
                  {regenBusy
                    ? <Loader2 size={15} className="animate-spin mr-1.5" aria-hidden="true" />
                    : <Sparkles size={15} className="mr-1.5" aria-hidden="true" />}
                  AI 重新生成
                </Button>
              )}
            </div>
          )}
          {regenPreview && (
            <div className="border border-primary-100 bg-primary-50/60 rounded-xl px-3.5 py-3 space-y-3">
              <p className="text-sm font-semibold text-primary-700 flex items-center gap-1.5">
                <Sparkles size={15} aria-hidden="true" /> AI 重新生成预览（尚未保存）
                {r.status === 'scheduled' ? '；覆盖后自动发送时间不变。' : ''}
              </p>
              <ParentReportPreview report={{ ...r, ...regenPreview }} />
              {r.status === 'published' && (
                <div>
                  <span className={labelCls}>纠错原因（必填，留审计）</span>
                  <textarea
                    rows={2}
                    value={regenReason}
                    onChange={(e) => setDrawer((d) => ({ ...d, regenReason: e.target.value }))}
                    placeholder="例如：回落模板内容单薄，AI 重新生成补充"
                    className={inputCls}
                  />
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button onClick={onRegenApply} disabled={regenBusy}>
                  {regenBusy
                    ? <Loader2 size={15} className="animate-spin mr-1.5" aria-hidden="true" />
                    : <CheckCircle2 size={15} className="mr-1.5" aria-hidden="true" />}
                  确认覆盖{r.status === 'published' ? '已发布报告' : '本报告'}
                </Button>
                <Button
                  variant="outline" disabled={regenBusy}
                  onClick={() => setDrawer((d) => ({ ...d, regenPreview: null, regenReason: '' }))}
                >
                  放弃预览
                </Button>
              </div>
            </div>
          )}
          {!bodyPresent(r) && r.status !== 'published' && (
            <div className="flex items-start gap-2 bg-warning-50 border border-warning-100 text-warning-700 text-sm rounded-xl px-3.5 py-3">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>报告正文为空，不可发布；请先编辑填写正文。</span>
            </div>
          )}

          {/* 家长端完整报告预览（待发布/已发布同源；编辑时随表单实时更新） */}
          {!regenPreview && (
            <ParentReportPreview report={editing ? { ...r, ...form } : r} />
          )}

          {/* 四维评分（内部编辑字段；家长报告五维为服务端阶段均分，与此处分开） */}
          <div className="grid grid-cols-4 gap-2">
            {SCORE_FIELDS.map((f) => (
              <div key={f.key} className="bg-gray-50 rounded-xl px-2 py-3 text-center">
                <div className="text-xs text-gray-500">{f.label}</div>
                {editing ? (
                  <select
                    aria-label={`${f.label}评分`}
                    value={form[f.key] ?? ''}
                    onChange={(e) => setField(f.key, e.target.value)}
                    className="mt-1 w-full text-center text-sm border border-gray-200 rounded-lg py-1 bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
                  >
                    <option value="">—</option>
                    {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                ) : (
                  <div className="text-xl font-bold text-gray-900 mt-0.5">
                    {r[f.key] ?? '—'}
                    {r[f.key] != null && <span className="text-xs font-normal text-gray-400"> / 5</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
          {TEXT_FIELDS.map((f) => (
            <div key={f.key}>
              <span className={labelCls}>{f.label}</span>
              {editing ? (
                <textarea
                  aria-label={f.label}
                  rows={f.rows}
                  value={form[f.key] || ''}
                  onChange={(e) => setField(f.key, e.target.value)}
                  className={inputCls}
                />
              ) : (
                <p className="text-sm text-gray-800 leading-relaxed whitespace-pre-wrap bg-gray-50/70 rounded-xl px-3.5 py-3">
                  {String(r[f.key] || '').trim() || <span className="text-gray-400">（未填写）</span>}
                </p>
              )}
            </div>
          ))}

          {editing && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className={labelCls}>起始级别 from_level</span>
                <input value={form.from_level || ''} onChange={(e) => setField('from_level', e.target.value)} className={inputCls} />
              </div>
              <div>
                <span className={labelCls}>目标级别 to_level</span>
                <input value={form.to_level || ''} onChange={(e) => setField('to_level', e.target.value)} className={inputCls} />
              </div>
              <div>
                <span className={labelCls}>徽章 badge_name</span>
                <input value={form.badge_name || ''} onChange={(e) => setField('badge_name', e.target.value)} className={inputCls} />
              </div>
              <div>
                <span className={labelCls}>亮点录音链接</span>
                <input value={form.highlight_recording_url || ''} onChange={(e) => setField('highlight_recording_url', e.target.value)} className={inputCls} placeholder="https://…" />
              </div>
            </div>
          )}
          {!editing && r.highlight_recording_url && (
            <p className="text-sm">
              <span className="text-gray-500">亮点录音：</span>
              <a href={r.highlight_recording_url} target="_blank" rel="noreferrer" className="text-primary-600 hover:underline break-all">
                {r.highlight_recording_url}
              </a>
            </p>
          )}

          {editing && r.status === 'published' && (
            <div>
              <span className={labelCls}>纠错原因（必填，留审计）</span>
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setDrawer((d) => ({ ...d, reason: e.target.value }))}
                placeholder="例如：教师寄语有错别字，家长反馈后修正"
                className={inputCls}
              />
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-gray-100 flex flex-wrap items-center gap-2 shrink-0">
          {editing ? (
            <>
              <Button variant={canSaveAndPublish ? 'outline' : 'primary'} onClick={onSave} disabled={saving}>
                {saving && !publishing
                  ? <Loader2 size={15} className="animate-spin mr-1.5" aria-hidden="true" />
                  : <CheckCircle2 size={15} className="mr-1.5" aria-hidden="true" />}
                {r.status === 'published' ? '保存纠错' : '保存'}
              </Button>
              {canSaveAndPublish && (
                <Button onClick={onSaveAndPublish} disabled={saving}>
                  {saving && publishing
                    ? <Loader2 size={15} className="animate-spin mr-1.5" aria-hidden="true" />
                    : <Send size={15} className="mr-1.5" aria-hidden="true" />}
                  保存并立即发布
                </Button>
              )}
              <Button
                variant="outline" disabled={saving}
                onClick={() => setDrawer((d) => ({ ...d, editing: false, form: { ...d.report }, error: '' }))}
              >
                取消编辑
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setDrawer((d) => ({ ...d, editing: true }))}>
                <Pencil size={15} className="mr-1.5" aria-hidden="true" />
                {r.status === 'published' ? '纠错' : '编辑'}
              </Button>
              {r.generation_source !== 'fallback' && !regenPreview && (
                <Button variant="outline" onClick={onRegenPreview} disabled={regenBusy}>
                  {regenBusy
                    ? <Loader2 size={15} className="animate-spin mr-1.5" aria-hidden="true" />
                    : <Sparkles size={15} className="mr-1.5" aria-hidden="true" />}
                  AI 重新生成
                </Button>
              )}
              {r.status !== 'published' && (
                <Button onClick={onPublish} disabled={busy || !bodyPresent(r)}>
                  <Send size={15} className="mr-1.5" aria-hidden="true" />
                  立即发布
                </Button>
              )}
              {r.status === 'draft' && (
                <Button variant="danger" onClick={onDelete} disabled={busy}>
                  <Trash2 size={15} className="mr-1.5" aria-hidden="true" />
                  删除草稿
                </Button>
              )}
            </>
          )}
          <span className="text-xs text-gray-400 ml-auto">家长只见已发布 · 已发布不可撤回</span>
        </div>
      </div>
    </div>
  );
}

function GenerateDialog({ preset, students, teachers, inputsError, onClose, onDone }) {
  const [studentId, setStudentId] = useState(preset?.studentId ? String(preset.studentId) : '');
  const [reportType, setReportType] = useState(preset?.reportType || 'milestone_8');
  const [teacherId, setTeacherId] = useState(preset?.teacherId ? String(preset.teacherId) : '');
  const [step, setStep] = useState('pick'); // pick | preview
  const [draft, setDraft] = useState(null); // ai-generate 结果或手动空稿
  const [saveStatus, setSaveStatus] = useState('scheduled');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [stats, setStats] = useState(null);
  const [statsError, setStatsError] = useState('');

  const activeStudents = useMemo(
    () => students.filter((s) => s.status !== 'graduated')
      .slice()
      .sort((a, b) => String(a.name || a.english_name || '').localeCompare(String(b.name || b.english_name || ''), 'zh-CN')),
    [students],
  );

  // 选中学员后拉 stats：完课数 + 已生成里程碑，防手动重复生成同一里程碑
  useEffect(() => {
    if (!studentId) { setStats(null); setStatsError(''); return undefined; }
    let alive = true;
    stageReportOps.stats(Number(studentId))
      .then((d) => { if (alive) { setStats(d); setStatsError(''); } })
      .catch((e) => { if (alive) { setStats(null); setStatsError(e.message || '学员统计加载失败'); } });
    return () => { alive = false; };
  }, [studentId]);

  const duplicate = stats?.reports_map?.[reportType];

  const runAiGenerate = async () => {
    if (!studentId) { setError('请先选择学员'); return; }
    setBusy('ai'); setError('');
    try {
      const data = await stageReportOps.aiGenerate({
        student_id: Number(studentId),
        milestone_type: reportType,
        ...(teacherId ? { teacher_id: Number(teacherId) } : {}),
      });
      setDraft({ ...data });
      setStep('preview');
    } catch (e) {
      setError(e.code === 'NOT_CONFIGURED'
        ? 'AI 未配置，无法自动生成。点页顶「智能教研 AI 设置」配置，或改用下方「手动填写草稿」。'
        : `AI 生成失败：${e.message || e}。可重试，或改用手动填写草稿。`);
    } finally {
      setBusy('');
    }
  };

  const startManual = () => {
    if (!studentId) { setError('请先选择学员'); return; }
    setError('');
    setDraft({
      summary: '', strengths: '', improvements: '', recommendation: '',
      teacher_message: '', stage_growth_insights: '', next_phase_strategy: '',
      generation_source: 'manual',
      total_lessons_completed: stats?.completed_count ?? null,
      vocabulary_count: stats?.vocabulary_count ?? null,
    });
    setSaveStatus('draft');
    setStep('preview');
  };

  const save = async () => {
    if (!draft) return;
    if (saveStatus !== 'draft' && !bodyPresent(draft)) {
      setError('报告正文为空：待发布报告须先填写正文，或改存草稿。');
      return;
    }
    setBusy('save'); setError('');
    try {
      const body = {
        student_id: Number(studentId),
        report_type: reportType,
        status: saveStatus,
        generation_source: draft.generation_source || 'manual',
        ...(teacherId ? { teacher_id: Number(teacherId) } : {}),
      };
      for (const f of TEXT_FIELDS) body[f.key] = String(draft[f.key] || '').trim() || null;
      for (const f of SCORE_FIELDS) {
        const v = draft[f.key];
        body[f.key] = v === '' || v == null ? null : Number(v);
      }
      for (const k of ['from_level', 'to_level', 'badge_name', 'highlight_recording_url',
        'radar_scores', 'total_lessons_completed', 'vocabulary_count', 'class_id']) {
        if (draft[k] !== undefined && draft[k] !== null && draft[k] !== '') body[k] = draft[k];
      }
      const created = await stageReportOps.create(body);
      showToast(
        saveStatus === 'scheduled'
          ? `报告已生成（#${created?.id ?? ''}），24 小时后自动发布给家长`
          : `草稿已保存（#${created?.id ?? ''}）`,
        'success',
      );
      await onDone();
    } catch (e) {
      setError(`保存失败：${e.message || e}`);
    } finally {
      setBusy('');
    }
  };

  const setDraftField = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const sourceMeta = draft ? (SOURCE_META[draft.generation_source] || { label: draft.generation_source || '手动', variant: 'default' }) : null;

  return (
    <Modal open onClose={onClose} title="手动生成阶段报告" maxWidth="max-w-2xl">
      <div className="space-y-4">
        {inputsError && (
          <div className="flex items-start gap-2 bg-danger-50 border border-danger-100 text-danger-700 text-sm rounded-xl px-3.5 py-3" role="alert">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>学员/教师列表加载失败，无法选择：{inputsError}</span>
          </div>
        )}
        {error && (
          <div className="flex items-start gap-2 bg-danger-50 border border-danger-100 text-danger-700 text-sm rounded-xl px-3.5 py-3" role="alert">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="break-words">{error}</span>
          </div>
        )}

        {step === 'pick' && (
          <>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <span className={labelCls}>学员</span>
                <select aria-label="学员" value={studentId} onChange={(e) => setStudentId(e.target.value)} className={inputCls}>
                  <option value="">请选择学员</option>
                  {activeStudents.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name || s.english_name || `#${s.id}`}
                      {s.english_name && s.name && s.english_name !== s.name ? ` (${s.english_name})` : ''}
                      {s.status === 'inactive' ? ' · 已暂停' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <span className={labelCls}>里程碑</span>
                <select aria-label="里程碑" value={reportType} onChange={(e) => setReportType(e.target.value)} className={inputCls}>
                  {Object.entries(REPORT_TYPE_META).map(([k, v]) => (
                    <option key={k} value={k}>{v.medal} {v.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <span className={labelCls}>教师（可选）</span>
                <select aria-label="教师" value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className={inputCls}>
                  <option value="">未指定</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>{t.name || t.english_name || `#${t.id}`}</option>
                  ))}
                </select>
              </div>
            </div>

            {studentId && stats && (
              <p className="text-sm text-gray-600 bg-gray-50 rounded-xl px-3.5 py-3">
                已完课 <b>{stats.completed_count}</b> 节 · 词汇 <b>{stats.vocabulary_count}</b>
                {Object.keys(stats.reports_map || {}).length > 0 && (
                  <> · 已生成：{Object.keys(stats.reports_map)
                    .map((k) => REPORT_TYPE_META[k]?.label || k).join(' / ')}</>
                )}
              </p>
            )}
            {studentId && statsError && (
              <p className="text-sm text-warning-700 bg-warning-50 border border-warning-100 rounded-xl px-3.5 py-3">
                学员统计加载失败（不影响生成）：{statsError}
              </p>
            )}
            {duplicate && (
              <p className="text-sm text-warning-700 bg-warning-50 border border-warning-100 rounded-xl px-3.5 py-3 flex items-start gap-2">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>该学员的{REPORT_TYPE_META[reportType]?.label}报告已存在（#{duplicate.id}），手动再生成会多出一份，请确认确有必要。</span>
              </p>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <Button onClick={runAiGenerate} disabled={busy === 'ai' || !studentId}>
                {busy === 'ai'
                  ? <Loader2 size={15} className="animate-spin mr-1.5" aria-hidden="true" />
                  : <Sparkles size={15} className="mr-1.5" aria-hidden="true" />}
                {busy === 'ai' ? 'AI 生成中…' : 'AI 生成预览'}
              </Button>
              <Button variant="outline" onClick={startManual} disabled={!studentId}>
                <FileText size={15} className="mr-1.5" aria-hidden="true" />
                手动填写草稿
              </Button>
              <Button variant="ghost" onClick={onClose}>取消</Button>
            </div>
            <p className="text-xs text-gray-400">AI 生成只出预览、不落库；确认保存后才建报告。待发布报告 24 小时后自动发给家长。</p>
          </>
        )}

        {step === 'preview' && draft && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
              <Badge variant={sourceMeta.variant}>{sourceMeta.label}</Badge>
              <span>
                {activeStudents.find((s) => String(s.id) === studentId)?.name
                  || activeStudents.find((s) => String(s.id) === studentId)?.english_name
                  || `学员 #${studentId}`}
                {' · '}{REPORT_TYPE_META[reportType]?.medal} {REPORT_TYPE_META[reportType]?.label}
                {draft.total_lessons_completed != null ? ` · 已完课 ${draft.total_lessons_completed} 节` : ''}
                {draft.vocabulary_count != null ? ` · 词汇 ${draft.vocabulary_count}` : ''}
              </span>
            </div>
            {draft.generation_source === 'fallback' && (
              <p className="text-sm text-danger-700 bg-danger-50 border border-danger-100 rounded-xl px-3.5 py-3 flex items-start gap-2">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>AI 生成失败，已回落事实统计模板（无评分编造）。请补全正文后再保存为待发布，或先存草稿。</span>
              </p>
            )}

            <ParentReportPreview
              report={{
                ...draft,
                report_type: reportType,
                teacher_name: teachers.find((t) => String(t.id) === teacherId)?.name
                  || teachers.find((t) => String(t.id) === teacherId)?.english_name || null,
              }}
            />

            <div className="grid grid-cols-4 gap-2">
              {SCORE_FIELDS.map((f) => (
                <div key={f.key}>
                  <span className={labelCls}>{f.label}（1-5）</span>
                  <select
                    aria-label={`${f.label}评分`}
                    value={draft[f.key] ?? ''}
                    onChange={(e) => setDraftField(f.key, e.target.value)}
                    className={inputCls}
                  >
                    <option value="">—</option>
                    {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              ))}
            </div>

            {TEXT_FIELDS.map((f) => (
              <div key={f.key}>
                <span className={labelCls}>{f.label}</span>
                <textarea
                  aria-label={f.label}
                  rows={f.rows}
                  value={draft[f.key] || ''}
                  onChange={(e) => setDraftField(f.key, e.target.value)}
                  className={inputCls}
                />
              </div>
            ))}

            <div className="flex flex-wrap items-center gap-4 bg-gray-50 rounded-xl px-3.5 py-3">
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input
                  type="radio" name="save-status" value="scheduled"
                  checked={saveStatus === 'scheduled'}
                  onChange={() => setSaveStatus('scheduled')}
                  className="accent-primary-600"
                />
                待发布（24 小时后自动发家长）
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input
                  type="radio" name="save-status" value="draft"
                  checked={saveStatus === 'draft'}
                  onChange={() => setSaveStatus('draft')}
                  className="accent-primary-600"
                />
                存草稿（不发布）
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button onClick={save} disabled={busy === 'save'}>
                {busy === 'save'
                  ? <Loader2 size={15} className="animate-spin mr-1.5" aria-hidden="true" />
                  : <CheckCircle2 size={15} className="mr-1.5" aria-hidden="true" />}
                确认保存
              </Button>
              <Button variant="outline" onClick={() => { setStep('pick'); setError(''); }}>返回重选</Button>
              <Button variant="ghost" onClick={onClose}>取消</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
