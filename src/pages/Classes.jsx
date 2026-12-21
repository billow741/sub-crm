import { useState, useEffect, useMemo, useCallback } from 'react';
import { Plus, Trash2, Search, CheckCircle, X, XCircle, MessageSquare, FileText, ChevronLeft, ChevronRight, UserX, AlertTriangle } from 'lucide-react';
import { classOps, studentOps, packageOps, teacherOps } from '../store';
import { useSearchParams } from 'react-router-dom';
import { organizationOps, API_BASE_URL } from '../store/api';
import OrgFilter from '../components/OrgFilter';
import { setSelectedOrg } from '../store/api';
import { escapeHtml as esc, newIdempotencyKey } from '../utils/escapeHtml';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import ListState from '../components/ListState';
import { fetchAllPages } from '../store/api';
import { showToast } from '../components/toast';
import { hasFeedback, hasFeedbackBody, hasAnyScore, scoreList, feedbackState } from '../utils/feedback';

// 查找高亮：命中片段用 <mark> 标出（纯文本切分，不拼 HTML）
function Highlight({ text, kw }) {
  const t = String(text ?? '');
  const k = String(kw || '').trim();
  if (!k) return t;
  const i = t.toLowerCase().indexOf(k.toLowerCase());
  if (i < 0) return t;
  return <>{t.slice(0, i)}<mark className="bg-yellow-200 text-inherit rounded-sm px-0.5">{t.slice(i, i + k.length)}</mark>{t.slice(i + k.length)}</>;
}
import { ALLOWED_DURATIONS, isActionableStatus, localDateKey, validateScheduleWindow, endTimeOf, extractConflictError, extractWarning, classActionErrorMessage } from '../utils/schedule';
import { loadAlertIgnores } from '../utils/alertIgnores';

function Classes({ forceOrgId } = {}) {
  // 机构端：机构不可改选，高危按钮（补录完课/完课/删除/force）隐藏
  const isOrg = !!forceOrgId;
  const [classes, setClasses] = useState([]);
  const [students, setStudents] = useState([]);
  const [packages, setPackages] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedOrg, setSelectedOrgState] = useState(forceOrgId ? String(forceOrgId) : '');
  const [searchParams] = useSearchParams();
  const [quickFilter, setQuickFilter] = useState({ teacher: '', status: '', dateRange: '',
    feedback: searchParams.get('feedback') === 'missing' ? 'missing' : '' });
  const [showAddModal, setShowAddModal] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(null);
  const [videoModal, setVideoModal] = useState(null); // { url, title }
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadWarnings, setLoadWarnings] = useState([]); // 非致命加载失败显式提示，不静默伪装无数据
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [serverTotal, setServerTotal] = useState(null); // 后端分页 total（默认浏览模式）
  const [serverMissingCount, setServerMissingCount] = useState(null);
  const [serverStatusCounts, setServerStatusCounts] = useState({ completed: null, in_progress: null });
  const [sortBy, setSortBy] = useState('date_desc');
  const [knownTeachers, setKnownTeachers] = useState([]);
  const [deleteTarget, setDeleteTarget] = useState(null); // 删课预检弹窗
  const [deleteAck, setDeleteAck] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const pageSize = 20;
  const [newClass, setNewClass] = useState({
    studentId: '',
    packageId: '',
    date: localDateKey(),
    startTime: '10:00',
    duration: 50,
    teacherId: '',
    teacher: '',
    notes: ''
  });
  const [teachers, setTeachers] = useState([]);
  const [addingClass, setAddingClass] = useState(false);
  const [addError, setAddError] = useState('');
  const [addConflicts, setAddConflicts] = useState(null);
  const [addForce, setAddForce] = useState(false);
  const [addForceReason, setAddForceReason] = useState('');
  const [actionBusyId, setActionBusyId] = useState(null);
  const [addClassKey, setAddClassKey] = useState('');
  useEffect(() => { teacherOps.getAll().then((l) => setTeachers(Array.isArray(l) ? l : [])).catch((e) => setLoadWarnings((w) => [...w, `教师列表加载失败，补录选老师可能不全：${e.message || '未知错误'}`])); }, []);
  useEffect(() => { const t = setTimeout(() => { setDebouncedSearch(searchTerm.trim()); setCurrentPage(1); }, 300); return () => clearTimeout(t); }, [searchTerm]);
  useEffect(() => {
    if (forceOrgId) { setSelectedOrgState(String(forceOrgId)); setSelectedOrg(String(forceOrgId)); }
  }, [forceOrgId]);
  const [orgs, setOrgs] = useState([]);
  const [assessments, setAssessments] = useState([]);
  const [ignoredFeedbackIds, setIgnoredFeedbackIds] = useState(new Set());

  const hasQuickFilter = !!(quickFilter.teacher || quickFilter.status || quickFilter.dateRange || quickFilter.feedback);
  // 数据流（C 分页/搜索接后端）：默认浏览走后端分页 page/pageSize/search；
  // 搜索或快捷筛选时把 search 交后端并拉全命中集再本地筛选/分页——
  // 旧后端若忽略 search，本地再过滤一遍，不产生假阴性；后端实现后命中集自动变小。
  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError('');
      const warnings = [];
      const classParams = {};
      if (selectedOrg) classParams.org_id = selectedOrg;
      if (debouncedSearch) classParams.search = debouncedSearch;
      const fullSet = hasQuickFilter || !!debouncedSearch;
      let classesData;
      let total = null;
      const [studentsData, packagesData, ignores] = await Promise.all([
        studentOps.getAll(),
        packageOps.getAll(),
        loadAlertIgnores()
      ]);
      setIgnoredFeedbackIds(ignores.overdueFeedback);
      if (fullSet) {
        classesData = await classOps.getAll(classParams);
      } else {
        const res = await classOps.getPage(currentPage, pageSize, { ...classParams, sort: sortBy });
        classesData = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
        total = res?.pagination?.total ?? null;
        // KPI/欠反馈计数走后端筛选 total；后端未支持时不编数，显 — / 不显数字
        const orgParam = selectedOrg ? { org_id: selectedOrg } : {};
        const countOf = async (params) => {
          try { const r = await classOps.getPage(1, 1, { ...orgParam, ...params }); return r?.pagination?.total ?? null; }
          catch { return null; }
        };
        // 欠反馈 KPI：后端参数是 feedback_status（旧写法 feedback=missing 被忽略、
        // 返回全量 total，2026-12-21 误显 516）。口径同仪表盘：已完课+昨日及更早
        // +反馈未完整（五维+正文），再扣已忽略报错的课。
        const yday = new Date(); yday.setDate(yday.getDate() - 1);
        const countMissing = async () => {
          try {
            const r = await classOps.getPage(1, 10000, { ...orgParam,
              status: 'completed', date_to: localDateKey(yday), feedback_status: 'missing' });
            const rows = Array.isArray(r?.data) ? r.data : [];
            return rows.filter((c) => !ignores.overdueFeedback.has(Number(c.id))).length;
          } catch { return null; }
        };
        const [missCount, completedCount, inProgressCount] = await Promise.all([
          countMissing(), countOf({ status: 'completed' }), countOf({ status: 'in_progress' }),
        ]);
        setServerMissingCount(missCount);
        setServerStatusCounts({ completed: completedCount, in_progress: inProgressCount });
      }
      if (!fullSet && Array.isArray(classesData) && classesData.length === 0 && currentPage > 1 && total > 0) { setCurrentPage(currentPage - 1); return; }
      setServerTotal(total);

      try {
        const { rows: aData } = await fetchAllPages('/assessments', { page_size: 1000 });
        setAssessments(Array.isArray(aData) ? aData : []);
      } catch(e) { warnings.push(`评估报告加载失败，欠反馈/报告口径可能不准：${e.message || '未知错误'}`); }

      const normalizedClasses = (Array.isArray(classesData) ? classesData : []).map(cls => ({
        ...cls,
        studentId: cls.student_id ?? cls.studentId,
        packageId: cls.package_id ?? cls.packageId,
        teacherId: cls.teacher_id ?? cls.teacherId,
        studentName: cls.student_name,
        studentEnglishName: cls.student_english_name,
        teacherName: cls.teacher_name,
        packageName: cls.package_name,
        startTime: cls.start_time,
        endTime: cls.end_time,
      }));
      const sorters = {
        date_desc: (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.startTime || '').localeCompare(String(a.startTime || '')),
        date_asc: (a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.startTime || '').localeCompare(String(b.startTime || '')),
        teacher: (a, b) => String(a.teacherName || a.teacher || '').localeCompare(String(b.teacherName || b.teacher || ''), 'zh') || String(b.date || '').localeCompare(String(a.date || '')),
        student: (a, b) => String(a.studentName || '').localeCompare(String(b.studentName || ''), 'zh') || String(b.date || '').localeCompare(String(a.date || '')),
      };
      normalizedClasses.sort(sorters[sortBy] || sorters.date_desc);

      const normalizedStudents = (Array.isArray(studentsData) ? studentsData : []).map(st => ({
        ...st,
        teacherId: st.teacher_id ?? st.teacherId,
      }));

      setClasses(normalizedClasses);
      setKnownTeachers((prev) => [...new Set([...prev, ...normalizedClasses.map(c => (c.teacherName || c.teacher || '').trim()).filter(Boolean)])].sort());
      setStudents(normalizedStudents);
      setPackages(Array.isArray(packagesData) ? packagesData : []);

      try {
        const orgsData = await organizationOps.getAll();
        setOrgs(Array.isArray(orgsData) ? orgsData : []);
      } catch (e) {
        warnings.push(`机构列表加载失败，所属机构可能显示为未知：${e.message || '未知错误'}`);
      }
      setLoadWarnings(warnings);
    } catch (err) {
      console.error('Load error:', err);
      setClasses([]);
      setStudents([]);
      setPackages([]);
      setLoadError(err.message || '加载上课记录失败');
    } finally {
      setLoading(false);
    }
  }, [selectedOrg, debouncedSearch, currentPage, hasQuickFilter, sortBy]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // orgId → orgName 映射
  const getOrgName = (orgId) => {
    if (!orgId) return '总部';
    const org = orgs.find(o => String(o.id) === String(orgId));
    return org ? org.name : `未知机构（#${orgId}）`; // 查不到不伪装总部
  };

  // 去重老师列表（不区分大小写，全大写保留，其他首字母大写）
  const uniqueTeachers = knownTeachers;

  // 快捷日期范围
  const getDateRange = (range) => {
    const now = new Date();
    const today = localDateKey(now); // 本地时区，禁用 UTC 凌晨偏一天
    switch (range) {
      case 'today': return { start: today, end: today };
      case 'thisWeek': {
        const day = now.getDay();
        const monday = new Date(now);
        monday.setDate(now.getDate() - (day === 0 ? 6 : day - 1));
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);
        return { start: localDateKey(monday), end: localDateKey(sunday) };
      }
      case 'lastWeek': {
        const day = now.getDay();
        const lastMonday = new Date(now);
        lastMonday.setDate(now.getDate() - (day === 0 ? 6 : day - 1) - 7);
        const lastSunday = new Date(lastMonday);
        lastSunday.setDate(lastMonday.getDate() + 6);
        return { start: localDateKey(lastMonday), end: localDateKey(lastSunday) };
      }
      case 'thisMonth': {
        const first = new Date(now.getFullYear(), now.getMonth(), 1);
        const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
        return { start: localDateKey(first), end: localDateKey(last) };
      }
      default: return null;
    }
  };

  const handleQuickFilter = (key, value) => {
    setQuickFilter(prev => ({
      ...prev,
      [key]: prev[key] === value ? '' : value
    }));
    setCurrentPage(1);
  };

  const clearFilters = () => {
    setSearchTerm('');
    setQuickFilter({ teacher: '', status: '', dateRange: '', feedback: '' });
    setCurrentPage(1);
  };

  const hasActiveFilter = searchTerm || quickFilter.teacher || quickFilter.status || quickFilter.dateRange || quickFilter.feedback;

  const assessmentClassIds = useMemo(
    () => new Set(assessments.map(a => String(a.class_id))), [assessments]);
  const assessmentByClass = useMemo(
    () => new Map(assessments.map(a => [String(a.class_id), a])), [assessments]);
  // 欠反馈统一口径（与 Schedule 圆点共用 feedbackState）：已完成+日期<今天(本地)+无反馈/评估
  const fbStateOf = (cls) => feedbackState(cls, {
    assessment: assessmentByClass.get(String(cls.id)) ?? null,
    ignored: ignoredFeedbackIds.has(Number(cls.id)),
  });
  const isMissingFeedbackRaw = (cls) => ['missing', 'ignored'].includes(fbStateOf(cls));
  const isMissingFeedback = (cls) => fbStateOf(cls) === 'missing';

  const filteredClasses = classes.filter(cls => {
    const student = students.find(s => s.id === cls.studentId);
    // 文本搜索
    const matchesSearch = !searchTerm ||
      student?.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      cls.studentName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      cls.studentEnglishName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      cls.teacherName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      cls.teacher?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      cls.date?.includes(searchTerm);
    // 教师筛选
    const matchesTeacher = !quickFilter.teacher ||
      (cls.teacherName || '').toLowerCase() === quickFilter.teacher.toLowerCase() ||
      (cls.teacher || '').toLowerCase() === quickFilter.teacher.toLowerCase();
    // 状态筛选
    const matchesStatus = !quickFilter.status || cls.status === quickFilter.status;
    // 日期范围
    let matchesDate = true;
    if (quickFilter.dateRange) {
      const range = getDateRange(quickFilter.dateRange);
      if (range) {
        matchesDate = cls.date >= range.start && cls.date <= range.end;
      }
    }
    const matchesFeedback = !quickFilter.feedback || isMissingFeedback(cls);
    return matchesSearch && matchesTeacher && matchesStatus && matchesDate && matchesFeedback;
  });
  const missingFeedbackCount = (hasQuickFilter || debouncedSearch) ? classes.filter(isMissingFeedback).length : serverMissingCount;

  // 包A：原「添加上课记录」建幽灵课（无教师/时间、不扣时）。改为补录已完课：
  // 必选真教师+开始时间，complete_now 建课即完课原子扣时；in-flight+幂等键防重复提交。
  const handleAddClass = async () => {
    if (!newClass.studentId || !newClass.teacherId || !newClass.startTime || addingClass) return;
    if (isOrg) return; // 补录完课为高危动作，机构端隐藏且不执行
    setAddError('');
    const windowError = validateScheduleWindow({ date: newClass.date, time: newClass.startTime, duration: newClass.duration });
    if (windowError) { setAddError(windowError); return; }
    const useForce = addConflicts && addForce && addForceReason.trim();
    if (addConflicts && !useForce) { setAddError('时间冲突：勾选强制补录并填写原因后重试'); return; }
    setAddingClass(true);
    try {
      const result = await classOps.add(newClass.studentId, {
        date: newClass.date,
        start_time: newClass.startTime,
        end_time: endTimeOf(newClass.startTime, newClass.duration),
        duration: Number(newClass.duration),
        hours: Number(newClass.duration) === 25 ? 0.66 : 1,
        teacher_id: Number(newClass.teacherId),
        teacher: teachers.find((t) => String(t.id) === String(newClass.teacherId))?.name || newClass.teacher,
        notes: newClass.notes,
        complete_now: true,
        idempotency_key: addClassKey || newIdempotencyKey('class-record'),
        // force 契约：force:true + force_reason（非 reason），仅管理员，原因记审计
        ...(useForce ? { force: true, force_reason: addForceReason.trim() } : {}),
      });
      const warning = extractWarning(result);
      showToast(warning ? `已补录 ${newClass.date} ${newClass.startTime}\n⚠️ ${warning}` : `已补录 ${newClass.date} ${newClass.startTime}`, warning ? 'info' : 'success');
      loadData(); // 保留筛选/搜索/页码上下文
      setShowAddModal(false);
      setAddConflicts(null); setAddForce(false); setAddForceReason('');
      setNewClass({
        studentId: '', packageId: '', date: localDateKey(),
        startTime: '10:00', duration: 50, teacherId: '', teacher: '', notes: ''
      });
    } catch (e) {
      // 失败保留弹窗与输入；409 展示冲突课 + force 填原因
      const conflict = extractConflictError(e);
      if (conflict) {
        setAddConflicts(conflict);
        setAddError('后端检测到时间冲突，请查看下方冲突课程，确认强制补录并填原因后重试');
      } else {
        setAddError('补录失败：' + e.message);
        showToast('补录失败：' + e.message, 'error');
      }
    } finally {
      setAddingClass(false);
    }
  };

  // 删课预检：先展示影响面（状态/课时/反馈/报告/录播），高影响须勾选确认才删
  const handleDelete = (cls) => {
    if (isOrg) return;
    setDeleteAck(false);
    setDeleteTarget(cls);
  };
  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await classOps.delete(deleteTarget.id);
      showToast('已删除上课记录', 'success');
      setDeleteTarget(null);
      loadData();
    } catch (e) {
      showToast('删除失败：' + e.message, 'error');
    } finally { setDeleting(false); }
  };

  // 状态快捷动作：取消 / 缺课（不扣时）/ 完课（扣时，仅管理员）；终态无动作
  const handleQuickAction = async (cls, action) => {
    if (!isActionableStatus(cls.status) || actionBusyId) return;
    if (action === 'completed' && isOrg) return;
    const label = { cancelled: '取消这节课', absent: '标记缺课（不扣课时）', completed: '标记完课（将扣课时）' }[action];
    if (!confirm(`确定${label}吗？`)) return;
    setActionBusyId(cls.id);
    try {
      // 完课走 POST /classes/:id/complete（PATCH 直写 completed 返回 400）；
      // 取消/缺课仍 PATCH status（机构端保留可操作，absent 不扣时）
      const result = action === 'completed'
        ? await classOps.complete(cls.id)
        : await classOps.update(cls.id, { status: action });
      const warning = extractWarning(result);
      const doneLabel = { cancelled: '已取消', absent: '已缺课', completed: '已完课' }[action];
      showToast(warning ? `${doneLabel}。⚠️ ${warning}` : doneLabel, warning ? 'info' : 'success');
      loadData(); // 保留筛选/搜索上下文
    } catch (e) {
      // 未来课/反馈门槛 409 按 code 明示，筛选/搜索上下文保留
      showToast('操作失败：' + classActionErrorMessage(e), 'error');
    } finally {
      setActionBusyId(null);
    }
  };

  // 分页计算
  const fullSetMode = hasQuickFilter || !!debouncedSearch;
  const totalCount = fullSetMode ? filteredClasses.length : (serverTotal ?? filteredClasses.length);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = startIndex + pageSize;
  const paginatedClasses = fullSetMode ? filteredClasses.slice(startIndex, endIndex) : filteredClasses;

  const getStudentPackages = (studentId) => {
    return packages.filter(p => (p.student_id ?? p.studentId) === studentId);
  };

  const STATUS_LABELS = {
    completed: '已完成',
    scheduled: '待上课',
    cancelled: '已取消',
    absent: '缺课',
    pending: '待确认',
    in_progress: '上课中'
  };

  const STATUS_VARIANTS = {
    completed: 'success',
    scheduled: 'primary',
    cancelled: 'default',
    absent: 'danger',
    pending: 'warning',
    in_progress: 'primary'
  };

  // ── 效果图施工（2026-12-21）：KPI 带 + 一行工具条 + 按日期分组 + 状态彩点 + 五维小柱 ──
  const STATUS_DOTS = {
    completed: 'bg-emerald-600', in_progress: 'bg-sky-600', scheduled: 'bg-primary-500',
    pending: 'bg-amber-500', absent: 'bg-slate-300', cancelled: 'bg-rose-400',
  };
  const STATUS_TEXT = {
    completed: 'text-emerald-700', in_progress: 'text-sky-700', scheduled: 'text-primary-700',
    pending: 'text-amber-700', absent: 'text-slate-400', cancelled: 'text-rose-500',
  };
  const AVATAR_GRADS = [
    'from-sky-200 to-teal-200 text-sky-700', 'from-amber-200 to-rose-200 text-amber-800',
    'from-violet-200 to-pink-200 text-violet-700', 'from-emerald-200 to-sky-200 text-emerald-700',
    'from-orange-200 to-amber-200 text-orange-700',
  ];
  const avatarCls = (name) => AVATAR_GRADS[[...String(name || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_GRADS.length];
  const dayLabel = (dateStr) => {
    const d = String(dateStr || '');
    const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const md = m ? `${Number(m[2])}月${Number(m[3])}日` : d;
    const today = localDateKey();
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (d === today) return `今天 · ${md}`;
    if (d === localDateKey(y)) return `昨天 · ${md}`;
    return md;
  };
  const durationLabel = (cls) => {
    const dur = Number(cls.duration);
    if (Number.isFinite(dur) && dur > 0) return `${dur} 分钟`;
    const toMin = (t) => { const p = String(t || '').match(/^(\d{1,2}):(\d{2})/); return p ? Number(p[1]) * 60 + Number(p[2]) : null; };
    const s = toMin(cls.startTime); const e = toMin(cls.endTime);
    if (s != null && e != null && e > s) return `${e - s} 分钟`;
    return cls.endTime ? `至 ${cls.endTime}` : '';
  };
  // KPI：浏览模式用后端 total；筛选/搜索模式用已拉全的命中集计数（同欠反馈既有口径）
  const kpiCompleted = fullSetMode ? classes.filter((c) => c.status === 'completed').length : serverStatusCounts.completed;
  const kpiInProgress = fullSetMode ? classes.filter((c) => c.status === 'in_progress').length : serverStatusCounts.in_progress;
  const chipCls = (on, warn) => `px-3.5 py-2 min-h-[40px] text-[13px] rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${on ? (warn ? 'bg-amber-100 border-amber-300 text-amber-800 font-semibold' : 'bg-sky-100 border-sky-300 text-sky-800 font-semibold') : 'bg-white text-slate-600 border-slate-200 hover:border-sky-300 hover:text-sky-700'}`;
  const pillSelectCls = 'px-3 py-2 min-h-[40px] text-[13px] rounded-full border border-slate-200 bg-white text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';
  // 五维小柱：真实评分定高，未评维灰柱占位不编数；整组可点开反馈弹窗
  const renderDims = (cls) => {
    const dims = scoreList(cls);
    const title = dims.map((d) => `${d.label} ${d.value == null ? '未评级' : d.value + ' 星'}`).join(' · ');
    return (
      <button type="button" onClick={() => setShowFeedbackModal(cls)} title={title} aria-label={`查看反馈：${title}`}
        className="inline-flex items-end gap-[3px] h-[22px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
        {dims.map((d) => (
          <span key={d.key} aria-hidden="true" className={`w-[5px] rounded-sm ${d.value == null ? 'bg-slate-200' : 'bg-sky-400'}`}
            style={{ height: d.value == null ? 4 : Math.round(6 + (d.value / 5) * 14) }} />
        ))}
      </button>
    );
  };
  // 反馈格（桌面列与手机 meta 共用）：五维柱 / 查看反馈 / 查看报告 / 欠反馈琥珀字 / 已忽略 / —
  const renderFeedback = (cls) => {
    const hasAssess = assessmentClassIds.has(String(cls.id));
    if (hasAnyScore(cls)) return renderDims(cls);
    if (hasFeedback(cls, hasAssess) && hasFeedbackBody(cls)) return (
      <button type="button" onClick={() => setShowFeedbackModal(cls)}
        className="inline-flex items-center gap-1 text-primary-600 hover:text-primary-700 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded p-1 -ml-1">
        <MessageSquare size={16} aria-hidden="true" /><span>查看反馈</span>
      </button>
    );
    if (hasAssess) return (
      <button type="button" onClick={() => setShowFeedbackModal(cls)}
        className="inline-flex items-center gap-1 text-primary-600 hover:text-primary-700 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded p-1 -ml-1">
        <FileText size={16} aria-hidden="true" /><span>查看报告</span>
      </button>
    );
    if (isMissingFeedback(cls)) return <span className="text-amber-600 text-[13px] font-bold" title="昨日及更早已完课未填反馈">欠反馈</span>;
    if (isMissingFeedbackRaw(cls)) return <span className="text-gray-400 text-[13px]" title="已忽略欠反馈报错">已忽略欠反馈</span>;
    return <span className="text-gray-400 text-sm">-</span>;
  };
  // 按日期分组（仅日期排序时；按老师/学生排序保持平铺，行内显日期）
  const groupByDate = sortBy === 'date_desc' || sortBy === 'date_asc';
  const groupedClasses = [];
  for (const cls of paginatedClasses) {
    const last = groupedClasses[groupedClasses.length - 1];
    if (groupByDate && last && last.date === cls.date) last.items.push(cls);
    else groupedClasses.push({ date: cls.date, items: [cls] });
  }

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">上课记录</h1>
          <p className="text-[13px] text-slate-500 mt-0.5">共 {totalCount} 条</p>
        </div>
        {!isOrg && (
          <Button onClick={() => { setAddClassKey(newIdempotencyKey('class-record')); setAddError(''); setAddConflicts(null); setAddForce(false); setAddForceReason(''); setShowAddModal(true); }}
            className="shrink-0 bg-gradient-to-br from-sky-600 to-teal-500 hover:from-sky-700 hover:to-teal-600 rounded-xl">
            <Plus size={18} className="mr-1.5" aria-hidden="true" />
            添加记录
          </Button>
        )}
      </div>

{loadWarnings.length > 0 && (
        <div role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 flex items-start justify-between gap-3">
          <span>{loadWarnings.join('；')}</span>
          <button type="button" onClick={loadData} className="shrink-0 font-medium underline min-h-[32px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded px-1">重试</button>
        </div>
      )}

      {/* KPI 带：手机四格行卡不横滑；欠反馈琥珀可点筛选 */}
      <div className="grid grid-cols-4 bg-white border border-slate-200/80 rounded-2xl px-3 py-3 sm:px-5 sm:py-4 mb-3 shadow-[0_2px_10px_rgba(20,60,100,0.05)]">
        {[
          { key: 'all', label: '全部记录', value: totalCount, cls: 'text-slate-800', on: !quickFilter.status && !quickFilter.feedback,
            act: () => { setQuickFilter((p) => ({ ...p, status: '', feedback: '' })); setCurrentPage(1); } },
          { key: 'missing', label: '欠反馈', value: missingFeedbackCount, cls: 'text-amber-600', on: quickFilter.feedback === 'missing',
            act: () => handleQuickFilter('feedback', 'missing') },
          { key: 'completed', label: '已完成', value: kpiCompleted, cls: 'text-emerald-600', on: quickFilter.status === 'completed',
            act: () => handleQuickFilter('status', 'completed') },
          { key: 'in_progress', label: '上课中', value: kpiInProgress, cls: 'text-sky-600', on: quickFilter.status === 'in_progress',
            act: () => handleQuickFilter('status', 'in_progress') },
        ].map((k, i) => (
          <button key={k.key} type="button" onClick={k.act} aria-pressed={k.on} title={`按「${k.label}」筛选`}
            className={`text-left rounded-lg px-1.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${i > 0 ? 'border-l border-slate-100 pl-3 sm:pl-5' : ''} ${k.on ? 'bg-sky-50' : ''}`}>
            <span className={`block text-xl sm:text-[26px] leading-tight font-bold ${k.cls}`}>{k.value == null ? '—' : k.value}</span>
            <span className="block text-xs text-slate-500 mt-0.5">{k.label}</span>
          </button>
        ))}
      </div>

      {/* 一行工具条：搜索 + 状态胶囊 + 老师/日期/排序下拉胶囊（机构筛选 admin 可见） */}
      <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200/80 rounded-2xl p-2.5 mb-3 shadow-[0_2px_10px_rgba(20,60,100,0.05)]">
        <div className="relative flex-1 min-w-[150px]">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={17} aria-hidden="true" />
          <input
            type="search"
            placeholder="搜索学生、老师或日期" aria-label="搜索上课记录"
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
            className="w-full pl-10 pr-4 py-2.5 min-h-[40px] bg-slate-50 border border-transparent rounded-[10px] text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:bg-white transition"
          />
        </div>
        <button type="button" aria-pressed={!quickFilter.status && !quickFilter.feedback}
          onClick={() => { setQuickFilter((p) => ({ ...p, status: '', feedback: '' })); setCurrentPage(1); }}
          className={chipCls(!quickFilter.status && !quickFilter.feedback)}>全部</button>
        <button type="button" aria-pressed={quickFilter.feedback === 'missing'} title="昨日及更早已完课未填反馈（口径同仪表盘待办）"
          onClick={() => handleQuickFilter('feedback', 'missing')}
          className={chipCls(quickFilter.feedback === 'missing', true)}>欠反馈{missingFeedbackCount == null ? '' : ` ${missingFeedbackCount}`}</button>
        {['completed', 'in_progress', 'absent'].map((s) => (
          <button key={s} type="button" aria-pressed={quickFilter.status === s}
            onClick={() => handleQuickFilter('status', s)} className={chipCls(quickFilter.status === s)}>{STATUS_LABELS[s]}</button>
        ))}
        {/* 其余在册状态（待上课/已取消/待确认等）不删筛选入口，有数据才显 */}
        {[...new Set(classes.map((c) => c.status).filter(Boolean))]
          .filter((s) => !['completed', 'in_progress', 'absent'].includes(s)).sort().map((s) => (
          <button key={s} type="button" aria-pressed={quickFilter.status === s}
            onClick={() => handleQuickFilter('status', s)} className={chipCls(quickFilter.status === s)}>{STATUS_LABELS[s] || s}</button>
        ))}
        {uniqueTeachers.length > 0 && (
          <select aria-label="按老师筛选" value={quickFilter.teacher}
            onChange={(e) => { setQuickFilter((p) => ({ ...p, teacher: e.target.value })); setCurrentPage(1); }}
            className={pillSelectCls}>
            <option value="">老师 ▾</option>
            {uniqueTeachers.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        <select aria-label="按日期筛选" value={quickFilter.dateRange}
          onChange={(e) => { setQuickFilter((p) => ({ ...p, dateRange: e.target.value })); setCurrentPage(1); }}
          className={pillSelectCls}>
          <option value="">日期 ▾</option>
          <option value="today">今天</option>
          <option value="thisWeek">本周</option>
          <option value="lastWeek">上周</option>
          <option value="thisMonth">本月</option>
        </select>
        <select aria-label="排序方式" value={sortBy} onChange={(e) => { setSortBy(e.target.value); setCurrentPage(1); }}
          className={pillSelectCls}>
          <option value="date_desc">日期新→旧</option>
          <option value="date_asc">日期旧→新</option>
          <option value="teacher">按老师排序</option>
          <option value="student">按学生排序</option>
        </select>
        {!isOrg && (
          <OrgFilter
            selectedOrg={selectedOrg}
            onChange={(orgId) => { setSelectedOrgState(orgId); setSelectedOrg(orgId); }}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          />
        )}
        <span aria-live="polite" className="text-xs text-slate-400">{debouncedSearch ? `「${debouncedSearch}」命中 ${filteredClasses.length} 条` : ''}</span>
        {hasActiveFilter && (
          <span className="flex items-center gap-2 text-[13px] text-slate-500">
            已筛选出 {filteredClasses.length} 条
            <button type="button" onClick={clearFilters}
              className="text-primary-600 hover:text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded px-1">清除全部</button>
          </span>
        )}
      </div>

      {/* 记录列表：按日期分组，状态彩点+文字，五维小柱 */}
      <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-[0_2px_10px_rgba(20,60,100,0.05)]">
        <ListState loading={loading} error={loadError} empty={filteredClasses.length === 0}
          emptyText={searchTerm ? '没有找到匹配的记录' : '暂无上课记录'} onRetry={loadData}
          skeleton={(
          <div className="p-8 space-y-4">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="animate-pulse flex items-center space-x-4">
                <div className="rounded-full bg-gray-200 h-10 w-10"></div>
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-gray-200 rounded w-1/4"></div>
                  <div className="h-3 bg-gray-200 rounded w-1/3"></div>
                </div>
              </div>
            ))}
          </div>
          )}>
          <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">上课记录列表</caption>
                <thead className="sr-only">
                  <tr>
                    <th scope="col">日期时间</th><th scope="col">学生</th><th scope="col">课时</th>
                    <th scope="col">老师</th><th scope="col">所属机构</th><th scope="col">状态</th>
                    <th scope="col">反馈</th><th scope="col">操作</th>
                  </tr>
                </thead>
                {groupedClasses.map((group) => (
                <tbody key={`${group.date}-${group.items[0]?.id}`} className="divide-y divide-slate-100">
                  {groupByDate && (
                    <tr><th scope="colgroup" colSpan={8} title={group.date}
                      className="px-4 sm:px-5 py-2.5 bg-slate-50/80 text-left text-xs font-bold tracking-wide text-slate-500 border-b border-slate-100">
                      <Highlight text={dayLabel(group.date)} kw={debouncedSearch} />
                    </th></tr>
                  )}
                  {group.items.map(cls => {
                    const student = students.find(s => s.id === cls.studentId);
                    const englishName = student?.english_name || cls.studentEnglishName || cls.student_english_name;
                    let displayName = '未知';
                    if (cls.studentName && englishName) {
                      displayName = `${cls.studentName} (${englishName})`;
                    } else if (cls.studentName) {
                      displayName = cls.studentName;
                    } else if (student) {
                      displayName = student.english_name ? `${student.name} (${student.english_name})` : student.name;
                    }
                    const status = cls.status || 'pending';
                    const teacherName = cls.teacherName || cls.teacher || '-';
                    const orgName = getOrgName(cls.organization_id);

                    return (
                      <tr key={cls.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-3 sm:px-5 py-3 whitespace-nowrap align-middle">
                          <div className="font-bold text-slate-800">{cls.startTime || '无时间'}</div>
                          <div className="text-xs text-slate-400">
                            {groupByDate ? durationLabel(cls) : <><Highlight text={cls.date} kw={debouncedSearch} />{durationLabel(cls) ? ` · ${durationLabel(cls)}` : ''}</>}
                          </div>
                        </td>
                        <td className="px-2 sm:px-3 py-3 align-middle">
                          <div className="flex items-center gap-2.5">
                            <div aria-hidden="true" className={`w-[34px] h-[34px] rounded-full bg-gradient-to-br ${avatarCls(displayName)} hidden min-[420px]:grid place-items-center shrink-0 font-bold text-sm`}>
                              {displayName.charAt(0) || '学'}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 whitespace-nowrap"><Highlight text={displayName} kw={debouncedSearch} /></div>
                              {/* 手机 meta：老师·机构·课时·反馈（桌面列隐藏时不丢字段与入口） */}
                              <div className="sm:hidden text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                                <span><Highlight text={teacherName} kw={debouncedSearch} /> · {orgName} · {cls.hours} 节</span>
                                {renderFeedback(cls)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-slate-600 whitespace-nowrap hidden md:table-cell align-middle">{cls.hours} 节</td>
                        <td className="px-3 py-3 text-slate-600 whitespace-nowrap hidden sm:table-cell align-middle">
                          <Highlight text={teacherName} kw={debouncedSearch} />
                        </td>
                        <td className="px-3 py-3 hidden lg:table-cell align-middle">
                          <span className="bg-slate-100 text-slate-500 rounded-full px-2.5 py-0.5 text-xs whitespace-nowrap">{orgName}</span>
                        </td>
                        <td className="px-2 sm:px-3 py-3 whitespace-nowrap align-middle">
                          <span className={`inline-flex items-center gap-1.5 text-[13px] font-semibold ${STATUS_TEXT[status] || 'text-slate-600'}`}>
                            <span aria-hidden="true" className={`w-2 h-2 rounded-full shrink-0 ${STATUS_DOTS[status] || 'bg-slate-300'}`} />
                            {STATUS_LABELS[status] || status}
                          </span>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap hidden sm:table-cell align-middle">
                          {renderFeedback(cls)}
                        </td>
                        <td className="px-2 sm:px-4 py-3 text-right whitespace-nowrap align-middle">
                          <div className="inline-flex flex-wrap justify-end w-[72px] sm:w-auto sm:flex-nowrap">
                            {isActionableStatus(cls.status) && (
                              <>
                                {!isOrg && (
                                  <button type="button" disabled={actionBusyId === cls.id} onClick={() => handleQuickAction(cls, 'completed')}
                                    className="p-1.5 min-w-[34px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] inline-flex items-center justify-center text-emerald-600 hover:bg-emerald-50 rounded-lg disabled:opacity-50" title="完课（扣时）" aria-label="完课">
                                    <CheckCircle size={18} aria-hidden="true" />
                                  </button>
                                )}
                                <button type="button" disabled={actionBusyId === cls.id} onClick={() => handleQuickAction(cls, 'absent')}
                                  className="p-1.5 min-w-[34px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] inline-flex items-center justify-center text-violet-600 hover:bg-violet-50 rounded-lg disabled:opacity-50" title="缺课（不扣时）" aria-label="缺课">
                                  <UserX size={18} aria-hidden="true" />
                                </button>
                                <button type="button" disabled={actionBusyId === cls.id} onClick={() => handleQuickAction(cls, 'cancelled')}
                                  className="p-1.5 min-w-[34px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] inline-flex items-center justify-center text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-50" title="取消课程" aria-label="取消课程">
                                  <XCircle size={18} aria-hidden="true" />
                                </button>
                              </>
                            )}
                            {!isOrg && (
                              <button type="button"
                                onClick={() => handleDelete(cls)}
                                className="p-1.5 min-w-[34px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] inline-flex items-center justify-center text-slate-300 hover:text-danger-600 hover:bg-danger-50 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-500"
                                aria-label="删除记录" title="删除记录"
                              >
                                <Trash2 size={17} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                ))}
              </table>
          </div>
        </ListState>
        {/* 分页脚（卡内） */}
        {totalCount > 0 && !loading && !loadError && (
          <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-t border-slate-100 text-[13px] text-slate-500">
            <span>第 {currentPage} / {totalPages} 页<span className="hidden sm:inline"> · 显示 {startIndex + 1}-{Math.min(endIndex, totalCount)} 条，共 {totalCount} 条</span></span>
            <span className="flex items-center gap-1">
              <button type="button" onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1} aria-label="上一页"
                className="inline-flex items-center gap-0.5 px-2 py-1.5 min-h-[36px] rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
                <ChevronLeft size={16} aria-hidden="true" />上一页
              </button>
              <button type="button" onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages} aria-label="下一页"
                className="inline-flex items-center gap-0.5 px-2 py-1.5 min-h-[36px] rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
                下一页<ChevronRight size={16} aria-hidden="true" />
              </button>
            </span>
          </div>
        )}
      </div>

      {/* 添加记录弹窗 */}
      {showAddModal && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
              <h2 className="text-xl font-bold text-gray-800">补录已完课</h2>
              <button 
                onClick={() => setShowAddModal(false)}
                className="text-gray-400 hover:text-gray-600 p-2 rounded-lg hover:bg-gray-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-500"
              >
                关闭
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">学生 *</label>
                <select
                  value={newClass.studentId}
                  onChange={(e) => {
                    const studentId = Number(e.target.value);
                    setNewClass({ ...newClass, studentId, packageId: '' });
                  }}
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                >
                  <option value="">选择学生</option>
                  {students.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>

              {newClass.studentId && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">关联课时包（个人课包已退役，补录按学生总账扣时，此项不生效）</label>
                  <select
                    disabled
                    value={newClass.packageId}
                    onChange={(e) => setNewClass({ ...newClass, packageId: e.target.value })}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                  >
                    <option value="">不关联</option>
                    {getStudentPackages(newClass.studentId).map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name} (剩余 {p.remaining} 节)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">日期</label>
                  <input
                    type="date"
                    value={newClass.date}
                    onChange={(e) => setNewClass({ ...newClass, date: e.target.value })}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">开始时间 *</label>
                  <input
                    type="time"
                    value={newClass.startTime}
                    onChange={(e) => setNewClass({ ...newClass, startTime: e.target.value })}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">时长（分钟）</label>
                  <select
                    value={newClass.duration}
                    onChange={(e) => setNewClass({ ...newClass, duration: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                  >
                    {ALLOWED_DURATIONS.map(d => (
                      <option key={d} value={d}>{d}分钟{d === 25 ? ' (0.66课时)' : ' (1课时)'}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">老师 *</label>
                <select
                  value={newClass.teacherId}
                  onChange={(e) => setNewClass({ ...newClass, teacherId: e.target.value })}
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                >
                  <option value="">选择授课老师</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>

              {addError && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-sm text-red-700" role="alert">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {addError}
                </div>
              )}
              {addConflicts && (
                <div className="border-2 border-red-400 bg-red-50 rounded-lg p-3 space-y-2" role="alert">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-red-700"><AlertTriangle className="w-4 h-4" /> 时间冲突</div>
                  <ul className="text-sm text-red-700 space-y-1">
                    {(addConflicts.all.length ? addConflicts.all : []).map(c => (
                      <li key={c.id}>冲突课：{c.date} {c.start_time}-{c.end_time} {c.student_name || ''}（{c.teacher_name || c.teacher || ''}）</li>
                    ))}
                    {addConflicts.all.length === 0 && <li>{addConflicts.message}</li>}
                  </ul>
                  <label className="flex items-center gap-2 text-sm font-medium text-red-800 cursor-pointer">
                    <input type="checkbox" checked={addForce} onChange={(e) => setAddForce(e.target.checked)}
                      className="w-4 h-4 text-red-600 rounded border-red-300 focus:ring-red-500" />
                    强制补录（force）
                  </label>
                  {addForce && (
                    <input type="text" value={addForceReason} onChange={(e) => setAddForceReason(e.target.value)}
                      placeholder="必填：强制补录原因（记入审计）"
                      className="w-full px-3 py-2 border border-red-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 bg-white text-sm" />
                  )}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">备注</label>
                <textarea
                  value={newClass.notes}
                  onChange={(e) => setNewClass({ ...newClass, notes: e.target.value })}
                  placeholder="课后反馈或备注"
                  rows={3}
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 resize-none"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3 shrink-0">
              <Button
                variant="outline"
                onClick={() => setShowAddModal(false)}
                className="flex-1 bg-white"
              >
                取消
              </Button>
              <Button
                onClick={handleAddClass}
                disabled={!newClass.studentId || !newClass.teacherId || !newClass.startTime || addingClass || (addConflicts && (!addForce || !addForceReason.trim()))}
                className="flex-1"
              >
                {addingClass ? '提交中…' : '补录并扣时'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 反馈详情弹窗 / 评估报告弹窗 */}
      {showFeedbackModal && (() => {
        const isTrialReport = assessments.some(a => parseInt(a.class_id) === parseInt(showFeedbackModal.id));
        const a = isTrialReport ? assessments.find(item => parseInt(item.class_id) === parseInt(showFeedbackModal.id)) : null;
        return (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl flex flex-col overflow-hidden max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
              <h2 className="text-xl font-bold text-gray-800">{isTrialReport ? '📝 体验课评估报告' : '上课反馈详情'}</h2>
              <div className="flex items-center gap-3">
                {isTrialReport && <span className="text-sm text-primary-600 font-medium bg-primary-50 px-2 py-1 rounded">🎁 体验课</span>}
                <button 
                  onClick={() => setShowFeedbackModal(null)}
                  className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-500"
                >
                  关闭
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto">
              <div className="bg-gray-50 rounded-lg p-4 mb-4">
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div><span className="text-gray-500">学生：</span><span className="font-medium text-gray-800">{showFeedbackModal.studentName || showFeedbackModal.student_name || '未知'}</span></div>
                  <div><span className="text-gray-500">日期：</span><span className="font-medium text-gray-800">{showFeedbackModal.date}</span></div>
                  <div><span className="text-gray-500">老师：</span><span className="font-medium text-gray-800">{showFeedbackModal.teacherName || showFeedbackModal.teacher_name || showFeedbackModal.teacher || '-'}</span></div>
                  <div className="flex items-center gap-2"><span className="text-gray-500">状态：</span><Badge variant={STATUS_VARIANTS[showFeedbackModal.status] || 'default'}>{STATUS_LABELS[showFeedbackModal.status] || showFeedbackModal.status}</Badge></div>
                </div>
              </div>

            {isTrialReport && a ? (() => {
              const dims = [
                {title:'🗣️ 口语表现',items:[['speaking_pronunciation','发音清晰度'],['speaking_communication','开口主动性']]},
                {title:'🎧 理解能力',items:[['listening_conversation','理解与反应']]},
                {title:'🌟 课堂表现',items:[['classroom_interaction','参与度与互动']]},
              ];
              return (
                <div className="space-y-3">
                  {dims.map(dim => (
                    <div key={dim.title} className="border border-gray-200 rounded-lg p-3">
                      <div className="font-medium text-gray-700 text-sm mb-2">{dim.title}</div>
                      {dim.items.map(item => (
                        <div key={item[0]} className="flex items-center justify-between py-1">
                          <span className="text-sm text-gray-600">{item[1]}</span>
                          <span className="text-lg tracking-tight">
                            {a[item[0]] ? [1,2,3,4,5].map(i => <span key={i} className={i <= a[item[0]] ? 'text-amber-400' : 'text-gray-300'}>★</span>) : <span className="text-sm text-gray-400">未评级</span>}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                  <div className="border border-gray-200 rounded-lg p-3 bg-primary-50">
                    <div className="font-medium text-gray-700 text-sm mb-2">📋 综合评估</div>
                    {a.recommended_level && <div className="mb-2"><span className="text-sm font-medium text-gray-700">🎓 建议级别</span><span className="ml-2 text-sm bg-blue-50 text-blue-700 px-2 py-0.5 rounded">{a.recommended_level}</span></div>}
                    {a.strengths && <div className="mb-2"><span className="text-sm font-medium text-gray-700">💪 孩子的亮点</span><div className="text-sm text-gray-600 whitespace-pre-wrap mt-1">{a.strengths}</div></div>}
                    {a.improvements && <div className="mb-2"><span className="text-sm font-medium text-gray-700">📈 建议重点提升</span><div className="text-sm text-gray-600 whitespace-pre-wrap mt-1">{a.improvements}</div></div>}
                    {a.teacher_message && <div className="mt-3 p-3 bg-blue-50 rounded-lg"><span className="text-sm font-medium text-gray-700">💌 老师寄语</span><div className="text-sm text-gray-600 whitespace-pre-wrap mt-1">{a.teacher_message}</div></div>}
                  </div>

                  {/* 📹 体验课录播视频 */}
                  {(() => {
                    const recR2Key = a.fb_recording_r2_key || showFeedbackModal.fb_recording_r2_key;
                    const recStatus = a.fb_recording_status || showFeedbackModal.fb_recording_status;
                    const recText = a.fb_recording || showFeedbackModal.fb_recording;
                    if (!recR2Key && !recText && recStatus !== 'ready') return null;
                    return (
                      <div className="border border-blue-200 rounded-lg p-3 bg-blue-50/60">
                        <div className="flex items-center justify-between mb-2">
                          <div className="font-medium text-blue-900 text-sm flex items-center gap-1.5">
                            <span>📹 体验课录播回放</span>
                            {(recR2Key || recStatus === 'ready') && (
                              <span className="text-[11px] px-2 py-0.5 bg-green-100 text-green-700 font-semibold rounded-full">✅ 已归档云端</span>
                            )}
                          </div>
                        </div>
                        {(recR2Key || recStatus === 'ready') && (
                          <div className="flex items-center gap-2 mb-2">
                            <button
                              type="button"
                              onClick={() => setVideoModal({
                                url: `${API_BASE_URL}/classes/video/${showFeedbackModal.id}`,
                                title: `Trial Lesson ${showFeedbackModal.date || ''} 录播回放`
                              })}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg shadow-sm transition-all cursor-pointer"
                            >
                              ▶️ 播放录播视频
                            </button>
                            <a
                              href={`${API_BASE_URL}/classes/video/${showFeedbackModal.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              download={`trial_lesson_${showFeedbackModal.id}.mp4`}
                              className="text-xs text-blue-600 hover:underline px-2 py-1"
                            >
                              ⬇️ 下载保存
                            </a>
                          </div>
                        )}
                        {recText && (
                          <div className="text-xs text-gray-600 whitespace-pre-wrap bg-white/80 p-2 rounded border border-blue-100 font-mono">
                            {recText}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })() : (
            <div className="space-y-3">
              {/* 📅 上课信息 */}
              {(showFeedbackModal.fb_lesson_level || showFeedbackModal.fb_unit || showFeedbackModal.fb_lesson) && (
                <div className="border rounded-lg p-3">
                  <div className="font-medium text-gray-700 text-sm mb-2">📅 上课信息</div>
                  <div className="text-sm text-gray-600">课程级别：{showFeedbackModal.fb_lesson_level || '-'} · 教材进度：Unit {showFeedbackModal.fb_unit || '-'} / Lesson {showFeedbackModal.fb_lesson || '-'}</div>
                </div>
              )}
              {/* 📚 今日学习内容 */}
              {(showFeedbackModal.fb_vocab || showFeedbackModal.fb_patterns || showFeedbackModal.fb_grammar) && (
                <div className="border rounded-lg p-3">
                  <div className="font-medium text-gray-700 text-sm mb-2">📚 今日学习内容</div>
                  {showFeedbackModal.fb_vocab && <div className="mb-1 text-sm text-gray-600"><b>词汇：</b>{showFeedbackModal.fb_vocab}</div>}
                  {showFeedbackModal.fb_patterns && <div className="mb-1 text-sm text-gray-600"><b>句型：</b>{showFeedbackModal.fb_patterns}</div>}
                  {showFeedbackModal.fb_grammar && <div className="mb-1 text-sm text-gray-600"><b>语法重点：</b>{showFeedbackModal.fb_grammar}</div>}
                </div>
              )}
              {/* 🗣️ 发音纠正 */}
              {(() => {
                let errors = [];
                try { errors = JSON.parse(showFeedbackModal.fb_pronunciation_errors || '[]'); } catch { /* 非 JSON 错误列表按空处理 */ }
                if (!errors.length) return null;
                return (
                  <div className="border rounded-lg p-3">
                    <div className="font-medium text-gray-700 text-sm mb-2">🗣️ 发音纠正</div>
                    {errors.map((e, i) => (
                      <div key={i} className="flex items-center gap-2 py-1 text-sm">
                        <span className="text-red-500">✗ {e.wrong}</span>
                        <span className="text-gray-400">→</span>
                        <span className="text-green-600">✓ {e.right}</span>
                      </div>
                    ))}
                  </div>
                );
              })()}
              {/* 📝 语法纠正 */}
              {(() => {
                let errors = [];
                try { errors = JSON.parse(showFeedbackModal.fb_grammar_errors || '[]'); } catch { /* 非 JSON 错误列表按空处理 */ }
                if (!errors.length) return null;
                return (
                  <div className="border rounded-lg p-3">
                    <div className="font-medium text-gray-700 text-sm mb-2">📝 语法纠正</div>
                    {errors.map((e, i) => (
                      <div key={i} className="py-1 text-sm">
                        <div className="text-red-500">✗ {e.wrong}</div>
                        <div className="text-green-600">✓ {e.right}</div>
                      </div>
                    ))}
                  </div>
                );
              })()}
              {/* 综合总结 */}
              {(showFeedbackModal.fb_teacher_message || showFeedbackModal.fb_homework || showFeedbackModal.fb_next_preview) && (
                <div className="border rounded-lg p-3 bg-purple-50">
                  <div className="font-medium text-gray-700 text-sm mb-2">📋 课后总结</div>
                  {showFeedbackModal.fb_teacher_message && <div className="mb-2 text-sm"><span className="font-medium text-gray-700">💌 老师反馈</span><div className="text-gray-600 whitespace-pre-wrap mt-1">{showFeedbackModal.fb_teacher_message}</div></div>}
                  {showFeedbackModal.fb_homework && <div className="mb-2 text-sm"><span className="font-medium text-gray-700">📝 课后作业</span><div className="text-gray-600 whitespace-pre-wrap mt-1">{showFeedbackModal.fb_homework}</div></div>}
                  {showFeedbackModal.fb_next_preview && <div className="mb-2 text-sm"><span className="font-medium text-gray-700">🎯 下节课预告</span><div className="text-gray-600 whitespace-pre-wrap mt-1">{showFeedbackModal.fb_next_preview}</div></div>}
                </div>
              )}
              {/* 📹 课堂录播回放 */}
              {showFeedbackModal.fb_recording_r2_key || showFeedbackModal.fb_recording_status === 'ready' ? (
                <div className="border border-blue-200 rounded-lg p-3 bg-blue-50/60 flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <div className="font-medium text-blue-900 text-sm flex items-center gap-1.5 mb-0.5">
                      <span className="flex items-center gap-1">📹 课堂录播回放 (私有高清)</span>
                      <span className="text-[11px] px-2 py-0.5 bg-green-100 text-green-700 font-semibold rounded-full">✅ 已归档</span>
                    </div>
                    <p className="text-xs text-gray-500">支持在新窗口播放、全屏与倍速控制</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVideoModal({
                        url: `${API_BASE_URL}/classes/video/${showFeedbackModal.id}`,
                        title: `Lesson ${showFeedbackModal.date || ''} 录播回放`
                      })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg shadow-sm transition-all cursor-pointer"
                    >
                      ▶️ 播放录播视频
                    </button>
                    <a
                      href={`${API_BASE_URL}/classes/video/${showFeedbackModal.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      download={`lesson_${showFeedbackModal.id}.mp4`}
                      className="text-xs text-blue-600 hover:underline px-2 py-1"
                    >
                      ⬇️ 下载保存
                    </a>
                  </div>
                </div>
              ) : showFeedbackModal.fb_recording ? (() => {
                const urlMatch = showFeedbackModal.fb_recording.match(/https?:\/\/[^\s"'<>]+/i);
                const url = urlMatch ? urlMatch[0] : null;
                return (
                  <div className="border border-blue-200 rounded-lg p-3 bg-blue-50/60">
                    <div className="font-medium text-blue-900 text-sm mb-2 flex items-center justify-between">
                      <span className="flex items-center gap-1">📹 课堂录播回放</span>
                      {showFeedbackModal.fb_recording_status === 'pending' && (
                        <span className="text-[11px] px-2 py-0.5 bg-yellow-100 text-yellow-800 font-medium rounded-full">⏳ 自动转存中</span>
                      )}
                      {url && (
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg shadow-sm transition-all"
                        >
                          ▶️ 点击观看回放
                        </a>
                      )}
                    </div>
                    <div className="text-xs text-gray-700 whitespace-pre-wrap bg-white p-2.5 rounded-lg border border-blue-100 leading-relaxed">
                      {showFeedbackModal.fb_recording}
                    </div>
                  </div>
                );
              })() : null}
              {/* 五维评分（未评显未评级，不编星） */}
              {hasAnyScore(showFeedbackModal) && (
                <div className="border rounded-lg p-3">
                  <div className="font-medium text-gray-700 text-sm mb-2">⭐ 五维评分</div>
                  {scoreList(showFeedbackModal).map((d) => (
                    <div key={d.key} className="flex items-center justify-between py-1 text-sm">
                      <span className="text-gray-600">{d.icon} {d.label}</span>
                      {d.value == null ? <span className="text-gray-400">未评级</span> : (
                        <span aria-label={`${d.label} ${d.value} 星`}>{[1,2,3,4,5].map(i => <span key={i} aria-hidden="true" className={i <= d.value ? 'text-amber-400' : 'text-gray-300'}>★</span>)}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {/* 旧格式兼容：content/homework/notes */}
              {(showFeedbackModal.content || showFeedbackModal.homework || showFeedbackModal.notes) && !showFeedbackModal.fb_teacher_message && !showFeedbackModal.fb_vocab && (
                <div className="border rounded-lg p-3">
                  <div className="font-medium text-gray-700 text-sm mb-2">📋 反馈内容</div>
                  {showFeedbackModal.content && <div className="mb-2 text-sm"><span className="font-medium text-gray-700">上课内容</span><div className="text-gray-600 whitespace-pre-wrap mt-1">{showFeedbackModal.content}</div></div>}
                  {showFeedbackModal.homework && <div className="mb-2 text-sm"><span className="font-medium text-gray-700">作业布置</span><div className="text-gray-600 whitespace-pre-wrap mt-1">{showFeedbackModal.homework}</div></div>}
                  {showFeedbackModal.notes && <div className="text-sm"><span className="font-medium text-gray-700">备注</span><div className="text-gray-600 whitespace-pre-wrap mt-1">{showFeedbackModal.notes}</div></div>}
                </div>
              )}
            </div>
            )}
            </div>

            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3 justify-end shrink-0 flex-wrap">
              <Button variant="outline" className="mr-auto min-h-[44px]" onClick={async () => {
                const text = `【反馈纠错申请】${showFeedbackModal.date || ''} ${showFeedbackModal.studentName || showFeedbackModal.student_name || ''} ${showFeedbackModal.teacherName || showFeedbackModal.teacher_name || showFeedbackModal.teacher || ''} 老师的课（记录#${showFeedbackModal.id}）反馈有误，请核对更正。`;
                try { await navigator.clipboard.writeText(text); showToast('纠错申请已复制，可粘贴到家校沟通发送', 'success'); }
                catch { showToast(text, 'info'); }
              }}>反馈有误？申请纠错</Button>
              {isTrialReport && a && (
                <Button
                  onClick={() => {
                    const dims = [
                      {icon:'🗣️',title:'口语表现 Speaking Performance',items:[['speaking_pronunciation','发音清晰度 Pronunciation Clarity'],['speaking_communication','开口意愿 Willingness to Speak']]},
                      {icon:'🎧',title:'理解能力 Comprehension',items:[['listening_conversation','理解与反应 Comprehension & Response']]},
                      {icon:'🌟',title:'课堂表现 Classroom Performance',items:[['classroom_interaction','参与度与互动 Engagement & Interaction']]},
                    ];
                    const stars = (n) => n ? [1,2,3,4,5].map(i => `<span class="star${i<=n?' active':''}">★</span>`).join('') : '<span>未评级</span>';
                    const win = window.open('', '_blank');
                    if (!win) { showToast('浏览器拦截了打印窗口，请允许本站弹窗后重试', 'error'); return; }
                    win.opener = null; // 打印窗与管理端隔离，防同源脚本回读 token
                    win.document.write(`<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><title>体验课评估报告</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600;700;800&display=swap');
* { margin:0; padding:0; box-sizing:border-box; }
body { font-family: "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif; background: #f0f4f8; padding: 24px; color: #1C244B; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.report-page { max-width: 760px; margin: 0 auto; background: #fff; border-radius: 20px; box-shadow: 0 8px 40px rgba(28,36,75,0.1); overflow: hidden; position: relative; }
.report-header { background: #fff; padding: 28px 48px 28px; color: #1C244B; position: relative; }
.report-header::after { content: ""; position: absolute; bottom: 0; left: 0; right: 0; height: 4px; background: linear-gradient(90deg, #F5A623, #E26B31); }
.header-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
.brand-logo { height: 44px; width: auto; }
.header-website { font-size: 12px; color: #6B7F8F; letter-spacing: 0.5px; }
.report-title { text-align: center; margin-top: 4px; }
.report-title h1 { font-size: 24px; font-weight: 700; color: #1C244B; margin-bottom: 4px; letter-spacing: 2px; }
.report-title .subtitle { font-size: 13px; color: #6B7F8F; letter-spacing: 2px; text-transform: uppercase; }
.info-section { display: grid; grid-template-columns: 1fr 1fr; gap: 16px 32px; padding: 24px 48px; background: #F7FAFC; border-bottom: 1px solid #E8EDF2; }
.info-item { display: flex; flex-direction: column; gap: 2px; }
.info-label { font-size: 11px; color: #6B7F8F; font-weight: 500; letter-spacing: 0.5px; }
.info-value { font-size: 15px; color: #1C244B; font-weight: 600; }
.dimensions { padding: 28px 48px; }
.dim-card { background: #fff; border: 1px solid #E8EDF2; border-radius: 14px; padding: 18px 22px; margin-bottom: 14px; page-break-inside: avoid; }
.dim-header { display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 600; color: #1C244B; margin-bottom: 12px; padding-bottom: 8px; border-bottom: 2px solid #F7FAFC; }
.dim-icon { font-size: 20px; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; background: #F7FAFC; border-radius: 8px; }
.dim-item { display: flex; align-items: center; justify-content: space-between; padding: 6px 0; }
.dim-label { font-size: 14px; color: #475569; }
.stars-readonly { display: inline-flex; gap: 3px; }
.stars-readonly .star { font-size: 18px; color: #d1d5db; }
.stars-readonly .star.active { color: #F5A623; }
.overall-section { margin: 0 48px 20px; padding: 22px 24px; background: linear-gradient(135deg, #F7FAFC, #FFFBF4); border-radius: 14px; border: 1px solid #E8EDF2; page-break-inside: avoid; }
.overall-title { font-size: 16px; font-weight: 600; color: #1C244B; margin-bottom: 14px; padding-bottom: 8px; border-bottom: 2px solid rgba(75,159,224,0.1); }
.overall-item { margin-bottom: 12px; }
.overall-item:last-child { margin-bottom: 0; }
.overall-label { display: inline-block; font-size: 14px; font-weight: 600; color: #1C244B; margin-bottom: 4px; }
.overall-text { font-size: 14px; color: #475569; line-height: 1.7; padding-left: 12px; white-space: pre-wrap; }
.message-section { margin: 0 48px 20px; padding: 22px 24px; background: linear-gradient(135deg, rgba(75,159,224,0.06), rgba(245,166,35,0.06)); border-radius: 14px; border: 1px solid rgba(75,159,224,0.15); page-break-inside: avoid; }
.message-header { font-size: 16px; font-weight: 600; color: #1C244B; margin-bottom: 10px; }
.message-text { font-size: 14px; color: #475569; line-height: 1.8; white-space: pre-wrap; }
.report-footer { text-align: center; padding: 24px 48px; border-top: 1px solid #E8EDF2; margin-top: 8px; }
.footer-brand { font-size: 13px; font-weight: 600; color: #1C244B; }
.footer-slogan { font-size: 11px; color: #6B7F8F; margin-top: 2px; letter-spacing: 1px; }
.footer-website { font-size: 12px; color: #4B9FE0; margin-top: 6px; font-weight: 500; }
.footer-date { font-size: 11px; color: #b0b8c4; margin-top: 8px; }
.print-btn-area { text-align: center; padding: 0 48px 32px; }
.print-btn { background: linear-gradient(135deg, #4B9FE0, #2E7AC4); color: #fff; border: none; padding: 12px 36px; border-radius: 10px; font-size: 15px; font-weight: 600; cursor: pointer; box-shadow: 0 4px 16px rgba(75,159,224,0.35); }
.print-btn:hover { transform: translateY(-1px); box-shadow: 0 6px 20px rgba(75,159,224,0.45); }
@media print {
  body { background: #fff; padding: 0; }
  .report-page { box-shadow: none; border-radius: 0; max-width: 100%; }
  .print-btn-area { display: none; }
  .report-header { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .dim-card { page-break-inside: avoid; }
  .overall-section { page-break-inside: avoid; }
  .message-section { page-break-inside: avoid; }
  @page { margin: 1.5cm; }
}
</style></head><body>
<div class="report-page">
  <div class="report-header">
    <div class="header-top">
      <div class="brand"><img src="/sunblogo.webp" class="brand-logo" alt="SunnyBridge"></div>
      <div class="header-website">www.sunnybridge.qzz.io</div>
    </div>
    <div class="report-title"><h1>体验课评估报告</h1><div class="subtitle">Trial Class Assessment Report</div></div>
  </div>
  <div class="info-section">
    <div class="info-item"><div class="info-label">学生姓名 / Student Name</div><div class="info-value">${esc(showFeedbackModal.studentName||'未知')}</div></div>
    <div class="info-item"><div class="info-label">授课教师 / Teacher</div><div class="info-value">${esc(showFeedbackModal.teacherName||showFeedbackModal.teacher||'-')}</div></div>
    <div class="info-item"><div class="info-label">上课日期 / Date</div><div class="info-value">${esc(showFeedbackModal.date||'-')}</div></div>
    <div class="info-item"><div class="info-label">课程科目 / Subject</div><div class="info-value">${esc(a.subject||'未填写')}</div></div>
  </div>
  <div class="dimensions">
  ${dims.map(dim => `
  <div class="dim-card">
    <div class="dim-header"><span class="dim-icon">${dim.icon}</span>${dim.title}</div>
    ${dim.items.map(item => `<div class="dim-item"><span class="dim-label">${item[1]}</span><span class="stars-readonly">${stars(a[item[0]])}</span></div>`).join('')}
  </div>`).join('')}
  </div>
  <div class="overall-section">
    <div class="overall-title">📋 综合评估 Overall Assessment</div>
    ${a.recommended_level ? `<div class="overall-item"><span class="overall-label">🎓 建议级别 Recommended Level</span><div class="overall-text">${esc(a.recommended_level)}</div></div>` : ''}
    ${a.strengths ? `<div class="overall-item"><span class="overall-label">💪 强项 Strengths</span><div class="overall-text">${esc(a.strengths)}</div></div>` : ''}
    ${a.improvements ? `<div class="overall-item"><span class="overall-label">📈 待提升 Areas to Improve</span><div class="overall-text">${esc(a.improvements)}</div></div>` : ''}
  </div>
  ${a.teacher_message ? `<div class="message-section"><div class="message-header">💌 教师寄语 Teacher's Message</div><div class="message-text">${esc(a.teacher_message)}</div></div>` : ''}
  <div class="report-footer">
    <div class="footer-brand">SunnyBridge 少儿英语</div>
    <div class="footer-slogan">Bridging Smiles, Building Futures</div>
    <div class="footer-website">www.sunnybridge.qzz.io</div>
    <div class="footer-date">${new Date().toLocaleDateString('zh-CN')}</div>
  </div>
  <div class="print-btn-area"><button class="print-btn" onclick="window.print()">🖨️ 导出 / 打印 PDF</button></div>
</div>
</body></html>`);
                    win.document.close();
                  }}
                >
                  🖨️ 导出 PDF
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => setShowFeedbackModal(null)}
                className="bg-white"
              >
                关闭
              </Button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* 📹 视频悬浮播放模态框 (Floating Video Lightbox) */}
{deleteTarget && (() => {
        const hasFb = hasFeedback(deleteTarget, assessmentClassIds.has(String(deleteTarget.id)));
        const hasReport = assessmentClassIds.has(String(deleteTarget.id));
        const hasRec = !!(deleteTarget.fb_recording_r2_key || deleteTarget.fb_recording);
        const highImpact = deleteTarget.status === 'completed' || hasFb || hasReport || hasRec;
        const rows = [
          ['日期', `${deleteTarget.date || '-'} ${deleteTarget.startTime || ''}`],
          ['学生', deleteTarget.studentName || deleteTarget.student_name || '-'],
          ['老师', deleteTarget.teacherName || deleteTarget.teacher || '-'],
          ['状态', STATUS_LABELS[deleteTarget.status] || deleteTarget.status || '-'],
          ['课时', `${deleteTarget.hours ?? '-'} 节${deleteTarget.status === 'completed' ? '（已完课，删除后须核对课时流水与余额是否回滚）' : ''}`],
          ['课堂反馈', hasFb ? '已录入，删除后一并消失' : '未录入'],
          ['评估报告', hasReport ? '有关联报告，删除后报告将成孤儿，请先确认处置' : '无'],
          ['录播', hasRec ? '有录播记录，删除后家长将无法回放' : '无'],
        ];
        return (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label="删除上课记录预检">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2"><AlertTriangle className="text-danger-500" size={20} aria-hidden="true" />删除前预检</h2>
            <dl className="mt-4 space-y-2 text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="flex gap-3"><dt className="w-20 shrink-0 text-gray-500">{k}</dt><dd className="text-gray-800">{v}</dd></div>
              ))}
            </dl>
            {highImpact && (
              <label className="mt-4 flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
                <input type="checkbox" checked={deleteAck} onChange={(e) => setDeleteAck(e.target.checked)} className="mt-1 w-5 h-5" />
                我已核对以上影响，确认删除且不可恢复
              </label>
            )}
            <div className="mt-6 flex gap-3 justify-end">
              <Button variant="outline" className="min-h-[44px]" onClick={() => setDeleteTarget(null)}>取消</Button>
              <Button variant="danger" className="min-h-[44px]" disabled={deleting || (highImpact && !deleteAck)} onClick={confirmDelete}>
                {deleting ? '删除中…' : '确认删除'}
              </Button>
            </div>
          </div>
        </div>
        );
      })()}

      {videoModal && (
        <div
          className="fixed inset-0 bg-black/90 backdrop-blur-md flex items-center justify-center z-[100] p-4 animate-in fade-in duration-200"
          onClick={() => setVideoModal(null)}
        >
          <div
            className="relative w-full max-w-4xl bg-slate-900 rounded-2xl shadow-2xl border border-white/10 overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 bg-slate-800/80 border-b border-white/10">
              <div className="text-sm font-bold text-white flex items-center gap-2">
                <span>📹</span> {videoModal.title || '课程录播回放'}
              </div>
              <button
                type="button"
                onClick={() => setVideoModal(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors text-sm font-bold cursor-pointer"
                title="关闭 (Esc)"
              >
                <X size={18} />
              </button>
            </div>
            <div className="relative w-full aspect-video bg-black flex items-center justify-center max-h-[75vh]">
              <video
                src={videoModal.url}
                className="w-full h-full max-h-[75vh]"
                controls
                autoPlay
                playsInline
              />
            </div>
            <div className="flex items-center justify-between px-4 py-2.5 bg-slate-800/90 text-xs text-slate-400 border-t border-white/10">
              <span>💡 支持空格键暂停/播放，全屏与倍速调节</span>
              <a
                href={videoModal.url}
                download={`${(videoModal.title || 'lesson_recording').replace(/[^\w\u4e00-\u9fa5-_]/g, '_')}.mp4`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-400 hover:text-blue-300 font-semibold flex items-center gap-1"
              >
                ⬇️ 下载原片
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Classes;
