import { useState, useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Trash2, CheckCircle, Clock, XCircle, Copy, Plus, Calendar as CalendarIcon, UserX, AlertTriangle, Lock } from 'lucide-react';
import { teacherOps, studentOps, classOps } from '../store';
import OrgFilter from '../components/OrgFilter';
import TeacherFilter from '../components/TeacherFilter';
import CopyWeekModal from '../components/CopyWeekModal';
import { setSelectedOrg, organizationOps } from '../store/api';
import { Card } from '../components/ui/Card';
import { newIdempotencyKey } from '../utils/escapeHtml';
import ListState from '../components/ListState';
import { Button } from '../components/ui/Button';
import { showToast } from '../components/toast';
import { ALLOWED_DURATIONS, isTerminalStatus, isActionableStatus, localDateKey, todayLocalKey, validateScheduleWindow, normalizeDuration, findConflicts, hasAnyConflict, conflictClassIds, isAnomalyClass, extractConflictError, extractWarning, endTimeOf, classActionErrorMessage } from '../utils/schedule';
import { feedbackState } from '../utils/feedback';
import { loadAlertIgnores } from '../utils/alertIgnores';

// 时长(分钟) → 后端根据系数自动计算课时，前端只传 duration
// 此函数仅用于前端显示和课时充足检查的预估
const COEFFICIENT = 0.66; // 默认系数，API会根据机构配置实际计算
function durationToHours(duration) {
  return Number(duration) === 25 ? COEFFICIENT : 1.0;
}
const STATUS_LABELS = { scheduled: '待上', pending: '待确认', completed: '已完', cancelled: '取消', absent: '缺课' };

const DAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const TIME_SLOTS = [
  '08:00', '09:00', '10:00', '11:00', '12:00',
  '13:00', '14:00', '15:00', '16:00', '17:00',
  '18:00', '19:00', '20:00', '21:00'
];

// 根据课程状态获取样式
const getStatusStyle = (status) => {
  switch (status) {
    case 'completed':
      return { 
        bg: 'bg-emerald-50 border-emerald-200 hover:bg-emerald-100/80', 
        text: 'text-emerald-800', 
        subtext: 'text-emerald-600',
        icon: <CheckCircle size={14} strokeWidth={2} className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" /> 
      };
    case 'scheduled':
      // 待上课用淡黄底，与已完成的浅绿同明度；靠色相区分，不靠饱和度抢眼
      return {
        bg: 'bg-amber-50 border-amber-200 border-l-4 border-l-amber-400 hover:bg-amber-100/80',
        text: 'text-amber-900',
        subtext: 'text-amber-700',
        icon: <Clock size={11} strokeWidth={1.5} className="w-[11px] h-[11px] mx-[1.5px] text-amber-600 flex-shrink-0" />
      };
    case 'cancelled':
      return {
        bg: 'bg-rose-50 border-rose-200 border-l-4 border-l-rose-400 hover:bg-rose-100/80',
        text: 'text-rose-900',
        subtext: 'text-rose-700',
        icon: <XCircle className="w-3.5 h-3.5 text-rose-600 flex-shrink-0" />
      };
    case 'absent':
      return {
        bg: 'bg-violet-50 border-violet-200 border-l-4 border-l-violet-400 hover:bg-violet-100/80',
        text: 'text-violet-900',
        subtext: 'text-violet-700',
        icon: <UserX className="w-3.5 h-3.5 text-violet-600 flex-shrink-0" />
      };
    default:
      return {
        bg: 'bg-gray-100 border-gray-300 border-l-4 border-l-gray-400 hover:bg-gray-200/80',
        text: 'text-gray-800',
        subtext: 'text-gray-500',
        icon: <Clock className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" />
      };
  }
};

export default function Schedule({ forceOrgId } = {}) {
  // 机构端（OrgPortal 锁定机构）：机构不可改选，高危按钮（删除/复制周/完课/force）隐藏
  const isOrg = !!forceOrgId;
  const [currentDate, setCurrentDate] = useState(new Date());
  const [teachers, setTeachers] = useState([]);
  const [students, setStudents] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [scheduleKey, setScheduleKey] = useState('');
  const [copying, setCopying] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState(null);
  const [selectedOrg, setSelectedOrgState] = useState(forceOrgId ? String(forceOrgId) : '');
  const [selectedTeacherIds, setSelectedTeacherIds] = useState(new Set());
  const [orgs, setOrgs] = useState([]);
  const [showCopyModal, setShowCopyModal] = useState(false);
  const [mobileDayKey, setMobileDayKey] = useState(todayLocalKey());
  const [formError, setFormError] = useState('');
  const [serverConflicts, setServerConflicts] = useState(null);
  const [forceChecked, setForceChecked] = useState(false);
  const [forceReason, setForceReason] = useState('');
  const [actionBusyId, setActionBusyId] = useState(null);
  const [ignoredFeedbackIds, setIgnoredFeedbackIds] = useState(new Set());
  const [kpiFilter, setKpiFilter] = useState('all'); // all|pending|completed|missing|anomaly
  const [anomalyExpanded, setAnomalyExpanded] = useState(false);
  const teacherFilterInitRef = useRef('');
  const [copyData, setCopyData] = useState(null);
  const [formData, setFormData] = useState({
    student_id: '',
    teacher_id: '',
    date: '',
    time: '10:00',
    duration: 50,
    subject: '英语',
    notes: '',
    is_trial: false,
    organization_id: ''
  });

  // 加载机构列表
  useEffect(() => {
    organizationOps.getAll().then(data => setOrgs(data)).catch(() => {});
  }, []);

  // 机构端锁定：forceOrgId 变化时同步筛选与请求头口径，不可改选他机构
  useEffect(() => {
    if (forceOrgId) { setSelectedOrgState(String(forceOrgId)); setSelectedOrg(String(forceOrgId)); }
  }, [forceOrgId]);

  const loadData = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const params = selectedOrg ? { org_id: selectedOrg } : {};
      const [teachersData, studentsData] = await Promise.all([
        teacherOps.getAll(params),
        studentOps.getAll(params)
      ]);
      setTeachers(Array.isArray(teachersData) ? teachersData.filter(t => t.status === 'active') : []);
      setStudents(Array.isArray(studentsData) ? studentsData.filter(s => s.status === 'active') : []);

      const [classesData, ignores] = await Promise.all([classOps.getAll(params), loadAlertIgnores()]);
      setIgnoredFeedbackIds(ignores.overdueFeedback);
      // 加载所有状态的课程（包括已完成的）
      const allClasses = Array.isArray(classesData) ? classesData : [];
      setSchedules(allClasses);
    } catch (err) {
      console.error('Load error:', err);
      setLoadError(err.message || '加载排课失败');
    }
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [currentDate, selectedOrg]);

  // 教师筛选默认全选只初始化一次（按机构）；用户清空后重拉数据不回填，空集=不显示
  useEffect(() => {
    const key = selectedOrg || '__all__';
    if (teachers.length > 0 && teacherFilterInitRef.current !== key) {
      teacherFilterInitRef.current = key;
      setSelectedTeacherIds(new Set(teachers.map(t => t.id)));
    }
  }, [teachers, selectedOrg]);

  // 10 天 10 列：过去 2 天 + 今天（锚点日）+ 未来 7 天，翻页 ±10 天
  const getWeek = () => {
    const start = new Date(currentDate);
    start.setDate(currentDate.getDate() - 2);
    return Array.from({ length: 10 }, (_, d) => {
      const date = new Date(start);
      date.setDate(start.getDate() + d);
      return date;
    });
  };

  const formatDateKey = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const isToday = (date) => {
    const today = new Date();
    return date.toDateString() === today.toDateString();
  };

  const shiftMobileDay = (days) => {
    const [y, m, d] = mobileDayKey.split('-').map(Number);
    setMobileDayKey(localDateKey(new Date(y, m - 1, d + days)));
  };
  const handlePrevWeek = () => {
    const newDate = new Date(currentDate);
    newDate.setDate(currentDate.getDate() - 10);
    setCurrentDate(newDate);
    shiftMobileDay(-10);
  };

  const handleNextWeek = () => {
    const newDate = new Date(currentDate);
    newDate.setDate(currentDate.getDate() + 10);
    setCurrentDate(newDate);
    shiftMobileDay(10);
  };

  const handleToday = () => {
    setCurrentDate(new Date());
    setMobileDayKey(todayLocalKey());
  };

  // 根据当前弹窗选择的机构获取学生/教师
  const getFilteredStudents = () => {
    if (!formData.organization_id) return [];
    const orgId = parseInt(formData.organization_id);
    return students.filter(s => {
      const sOrg = s.organization_id || s.organization_ids?.[0]
      return sOrg === orgId
    });
  };

  const getFilteredTeachers = () => {
    if (!formData.organization_id) return [];
    const orgId = parseInt(formData.organization_id);
    return teachers.filter(t => {
      const orgIds = t.organization_ids || (t.organization_id ? [t.organization_id] : []);
      return orgIds.includes(orgId);
    });
  };

  // 排除当前选中的日期/时间段有冲突的老师
  const getAvailableTeachers = () => {
    const filtered = getFilteredTeachers();
    if (!formData.date || !formData.time) return filtered;
    // 防御：time 必须是 'HH:MM' 格式字符串
    if (typeof formData.time !== 'string' || !formData.time.includes(':')) return filtered;
    // 计算结束时间
    const [h, m] = formData.time.split(':').map(Number);
    const totalMinutes = h * 60 + m + formData.duration;
    const endH = Math.floor(totalMinutes / 60) % 24;
    const endM = totalMinutes % 60;
    const endTime = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
    return filtered.filter(t => {
      const hasConflict = schedules.some(s => {
        if (editingSchedule && s.id === editingSchedule.id) return false;
        if (s.teacher_id !== t.id || s.date !== formData.date || s.status === 'cancelled' || s.status === 'absent') return false;
        if (!s.start_time || !s.end_time) return false;
        return formData.time < s.end_time && endTime > s.start_time;
      });
      return !hasConflict;
    });
  };

  const handleSlotClick = (date, time) => {
    setFormData({
      student_id: '',
      teacher_id: '',
      date: formatDateKey(date),
      time: time,
      duration: 50,
      subject: '英语',
      notes: '',
      is_trial: false,
      organization_id: isOrg ? String(forceOrgId) : (selectedOrg || '')
    });
    setEditingSchedule(null);
    setFormError(''); setServerConflicts(null); setForceChecked(false); setForceReason('');
    { setScheduleKey(newIdempotencyKey('schedule')); setShowModal(true); };
  };

  const handleEditSchedule = (schedule) => {
    setEditingSchedule(schedule);
    // 从课程的学生反查机构
    const matchedStudent = students.find(s => s.id === schedule.student_id);
    const orgId = matchedStudent?.organization_id || matchedStudent?.organization_ids?.[0] || '';
    
    // 时长只许 25/50/60：存量课无 duration 时从 hours/起止推算后归一到档位
    let rawDuration = schedule.duration;
    if (!rawDuration) {
      if (schedule.hours && parseFloat(schedule.hours) <= 0.75) {
        rawDuration = 25;
      } else if (schedule.start_time && schedule.end_time) {
        const [sh, sm] = schedule.start_time.split(':').map(Number);
        const [eh, em] = schedule.end_time.split(':').map(Number);
        const diff = (eh * 60 + em) - (sh * 60 + sm);
        rawDuration = diff > 0 ? diff : 50;
      } else {
        rawDuration = 50;
      }
    }
    const duration = normalizeDuration(rawDuration);

    setFormData({
      student_id: schedule.student_id?.toString() || '',
      teacher_id: schedule.teacher_id?.toString() || '',
      date: schedule.date,
      time: schedule.start_time || '10:00',
      duration: duration,
      subject: schedule.subject || '英语',
      notes: schedule.notes || '',
      is_trial: schedule.is_trial ? true : false,
      organization_id: isOrg ? String(forceOrgId) : (orgId ? String(orgId) : '')
    });
    setFormError(''); setServerConflicts(null); setForceChecked(false); setForceReason('');
    { setScheduleKey(newIdempotencyKey('schedule')); setShowModal(true); };
  };

  const handleDeleteSchedule = async (scheduleId) => {
    if (isOrg) return; // 机构端高危按钮隐藏，删除仅管理员
    if (!window.confirm('确定要删除这节课吗？')) return;
    try {
      await classOps.delete(scheduleId);
      showToast('已删除排课', 'success');
      loadData();
    } catch (err) {
      showToast('删除失败：' + err.message, 'error');
    }
  };

  // 状态快捷动作：取消 / 缺课（不扣时）/ 完课（扣时，仅管理员）。终态不可动作。
  const handleQuickAction = async (schedule, action) => {
    if (!isActionableStatus(schedule.status) || actionBusyId) return;
    if (action === 'completed' && isOrg) return;
    const label = { cancelled: '取消这节课', absent: '标记缺课（不扣课时）', completed: '标记完课（将扣课时）' }[action];
    if (!window.confirm(`确定${label}吗？`)) return;
    setActionBusyId(schedule.id);
    try {
      // 完课走 POST /classes/:id/complete（PATCH 直写 completed 返回 400）；
      // 取消/缺课仍 PATCH status（机构端保留可操作，absent 不扣时）
      const result = action === 'completed'
        ? await classOps.complete(schedule.id)
        : await classOps.update(schedule.id, { status: action });
      const warning = extractWarning(result);
      showToast(warning ? `已${STATUS_LABELS[action]}。⚠️ ${warning}` : `已${STATUS_LABELS[action]}`, warning ? 'info' : 'success');
      setShowModal(false);
      setEditingSchedule(null);
      loadData();
    } catch (err) {
      // 失败保留上下文：弹窗/筛选/周次不动；未来课/反馈门槛 409 按 code 明示
      const msg = classActionErrorMessage(err);
      if (editingSchedule?.id === schedule.id) setFormError(msg);
      showToast('操作失败：' + msg, 'error');
    } finally {
      setActionBusyId(null);
    }
  };

  // 打开复制 modal:计算源周(上周)和目标周(本周),拉取两边的课
  // 周定义:周一到周日(符合中国习惯)
  // 例:今天 8-25(周二),本周 = 8-24(周一) ~ 8-30(周日),上周 = 8-17 ~ 8-23
  const handleOpenCopyModal = async () => {
    const currentWeekStart = new Date(currentDate);
    const dayOfWeek = currentDate.getDay() === 0 ? 6 : currentDate.getDay() - 1;
    currentWeekStart.setDate(currentDate.getDate() - dayOfWeek); // 本周一

    const sourceWeekStart = new Date(currentWeekStart);
    sourceWeekStart.setDate(sourceWeekStart.getDate() - 7);
    const sourceWeekEnd = new Date(sourceWeekStart);
    sourceWeekEnd.setDate(sourceWeekEnd.getDate() + 6);

    const targetWeekStart = currentWeekStart;
    const targetWeekEnd = new Date(currentWeekStart);
    targetWeekEnd.setDate(targetWeekEnd.getDate() + 6);

    const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    try {
      const params = selectedOrg ? { org_id: selectedOrg } : {};
      // 后端不直接支持 date_from/date_to,前端分页拉全后本地过滤
      const allSchedules = await classOps.getAll({ ...params });
      const inRange = (date) => date >= fmt(sourceWeekStart) && date <= fmt(sourceWeekEnd);
      const inTargetRange = (date) => date >= fmt(targetWeekStart) && date <= fmt(targetWeekEnd);

      const sourceSchedules = (allSchedules || []).filter(s => inRange(s.date));
      const targetSchedules = (allSchedules || []).filter(s => inTargetRange(s.date));

      setCopyData({
        sourceSchedules,
        targetSchedules,
        sourceWeekLabel: `${fmt(sourceWeekStart)} ~ ${fmt(sourceWeekEnd)}`,
        targetWeekLabel: `${fmt(targetWeekStart)} ~ ${fmt(targetWeekEnd)}`
      });
      setShowCopyModal(true);
    } catch (err) {
      showToast('加载排课失败: ' + err.message, 'error');
    }
  };

  // 确认复制:对每条预览的课循环 POST
  const handleCopyConfirm = async (previewList, onProgress) => {
    if (copying) return;
    setCopying(true);
    try {
    let done = 0;
    const errors = [];
    const warnings = [];

    // 创建前先调后端冲突预览复检（POST /classes/check-conflicts，含批次内互撞）：
    // 预览后被他人排入的冲突节跳过并报明，不逐节硬闯 409；检测失败整批不建（fail-closed）
    let toCreateList = previewList;
    try {
      const check = await classOps.checkConflicts(previewList.map((item) => ({
        student_id: item.student_id,
        teacher_id: item.teacher_id,
        date: item.new_date,
        start_time: item.start_time,
        end_time: endTimeOf(item.start_time, item.duration),
        duration_minutes: item.duration,
      })));
      const results = check?.results || [];
      toCreateList = previewList.filter((item, idx) => {
        const r = results.find((x) => x.index === idx);
        if (r && !r.ok) {
          errors.push(`${item.student_name || item.student_id} ${item.new_date}: ${r.error || '与已有课程时间冲突，已跳过'}`);
          return false;
        }
        return true;
      });
    } catch (err) {
      showToast('后端冲突检测失败，未复制：' + (err.message || ''), 'error');
      return { done: 0, errors: [err.message || 'check-conflicts 失败'], warnings };
    }

    for (const item of toCreateList) {
      // 找到源课,基于它创建新课
      const source = copyData.sourceSchedules.find(s => s.id === item.source_id);
      if (!source) {
        errors.push(`源课 ${item.source_id} 找不到`);
        continue;
      }

      // 计算时长与结束时间（归一到 25/50/60 档位）
      const [sh, sm] = (source.start_time || '00:00').split(':').map(Number);
      let rawDuration = source.duration;
      if (!rawDuration) {
        if (source.hours && parseFloat(source.hours) <= 0.75) {
          rawDuration = 25;
        } else if (source.start_time && source.end_time) {
          const [esh, esm] = source.start_time.split(':').map(Number);
          const [eeh, eem] = source.end_time.split(':').map(Number);
          const diff = (eeh * 60 + eem) - (esh * 60 + esm);
          rawDuration = diff > 0 ? diff : 50;
        } else {
          rawDuration = 50;
        }
      }
      const duration = normalizeDuration(rawDuration);
      const totalMin = sh * 60 + sm + duration;
      const endH = Math.floor(totalMin / 60) % 24;
      const endM = totalMin % 60;
      const endTime = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;

      const newClass = {
        student_id: source.student_id,
        teacher_id: source.teacher_id,
        teacher: source.teacher_name || source.teacher || '',
        date: item.new_date,
        start_time: source.start_time,
        end_time: endTime,
        hours: durationToHours(duration),
        duration: duration,
        subject: source.subject || '英语',
        notes: source.notes || '',
        is_trial: source.is_trial || 0,
        status: 'scheduled',
        organization_id: source.organization_id
      };

      try {
        // 确定性幂等键：同一源课复制到同一日期重跑不双建
        const created = await classOps.add(newClass.student_id,
          { ...newClass, idempotency_key: `copy-${item.source_id}-${item.new_date}` });
        const w = extractWarning(created);
        if (w) warnings.push(`${source.student_name || source.student_id} ${item.new_date}: ${w}`);
        done++;
        if (onProgress) onProgress(done);
      } catch (err) {
        errors.push(`${source.student_name || source.student_id} ${item.new_date}: ${err.message}`);
      }
    }

    if (errors.length > 0) {
      showToast(`复制完成,${done} 条成功,${errors.length} 条失败:\n\n${errors.slice(0, 5).join('\n')}${errors.length > 5 ? `\n...还有 ${errors.length - 5} 条` : ''}`, 'error');
    } else if (warnings.length > 0) {
      showToast(`✅ 成功复制 ${done} 条排课\n⚠️ 余额提醒:\n${warnings.slice(0, 5).join('\n')}`, 'info');
    } else {
      showToast(`✅ 成功复制 ${done} 条排课`, 'success');
    }
    loadData();
    return { done, errors, warnings };
    } finally {
      setCopying(false);
    }
  };

  // 当前表单的本地冲突（教师+学生双维），弹窗内实时标红展示
  const localConflicts = showModal && !isTerminalStatus(editingSchedule?.status)
    ? findConflicts(schedules, {
        date: formData.date, time: formData.time, duration: formData.duration,
        teacherId: formData.teacher_id, studentId: formData.student_id,
        excludeId: editingSchedule?.id,
      })
    : { teacher: [], student: [] };
  const activeConflicts = serverConflicts
    ? { teacher: serverConflicts.teacher, student: serverConflicts.student, all: serverConflicts.all }
    : { ...localConflicts, all: [...localConflicts.teacher, ...localConflicts.student] };
  const conflictBlocked = hasAnyConflict(activeConflicts) || (serverConflicts && serverConflicts.all.length > 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    // 终态只读：已完/已取消/已缺席不可编辑保存（防状态被打回 scheduled）
    if (editingSchedule && isTerminalStatus(editingSchedule.status)) {
      setFormError('该课已是终态，只读不可编辑');
      return;
    }
    setFormError('');
    // 时间窗校验：日期真实、时长 25/50/60、08:00 ≤ 开始 ≤ 21:00（21:00 最晚开始）
    const windowError = validateScheduleWindow({ date: formData.date, time: formData.time, duration: formData.duration });
    if (windowError) { setFormError(windowError); showToast(windowError, 'error'); return; }
    if (!formData.student_id) { setFormError('请选择学生'); return; }
    if (!formData.teacher_id) { setFormError('请选择教师'); return; }
    // 冲突：本地或后端 409 均须管理员勾选 force 并填原因才可保存；机构端不可 force
    const useForce = conflictBlocked && !isOrg && forceChecked && forceReason.trim();
    if (conflictBlocked && !useForce) {
      setFormError(isOrg ? '与已有课程时间冲突，请改时间或教师/学生' : '时间冲突：如确需排课，请勾选强制排课并填写原因');
      return;
    }
    setSubmitting(true);
    try {
      const endTime = endTimeOf(formData.time, formData.duration);
      const scheduleData = {
        student_id: parseInt(formData.student_id),
        teacher_id: parseInt(formData.teacher_id),
        teacher: teachers.find(t => t.id === parseInt(formData.teacher_id))?.name || '',
        date: formData.date,
        start_time: formData.time,
        end_time: endTime,
        hours: durationToHours(formData.duration),
        duration: parseInt(formData.duration),
        subject: formData.subject,
        notes: formData.notes,
        is_trial: formData.is_trial ? 1 : 0,
        // 不直写 status：编辑保留服务端原状态（PATCH 直写 completed/in_progress 返回 400），
        // 新建由后端落 scheduled；状态流转走完课端点/快捷动作
        organization_id: isOrg ? parseInt(forceOrgId) : (formData.organization_id ? parseInt(formData.organization_id) : null),
        // force 契约：force:true + force_reason（非 reason），仅管理员，原因记审计
        ...(useForce ? { force: true, force_reason: forceReason.trim() } : {}),
      };
      const result = editingSchedule
        ? await classOps.update(editingSchedule.id, scheduleData)
        : await classOps.add(scheduleData.student_id,
            { ...scheduleData, idempotency_key: scheduleKey || newIdempotencyKey('schedule') });
      const warning = extractWarning(result);
      const who = getStudentName(scheduleData.student_id);
      // 成功反馈 + 保留上下文（周次/筛选/机构不重置）；余额不足可排但警告
      showToast(warning
        ? `已保存 ${who} ${formData.date} ${formData.time}
⚠️ ${warning}`
        : `已保存 ${who} ${formData.date} ${formData.time}`, warning ? 'info' : 'success');
      setShowModal(false);
      setEditingSchedule(null);
      setServerConflicts(null); setForceChecked(false); setForceReason('');
      loadData();
    } catch (err) {
      // 失败保留弹窗与全部输入（含幂等键，防响应丢失后重提双建）
      const conflict = extractConflictError(err);
      if (conflict) {
        setServerConflicts(conflict);
        setFormError('后端检测到时间冲突，请查看下方冲突课程' + (isOrg ? '，改时间后重试' : '，确认强制排课并填原因后重试'));
      } else {
        setFormError('保存失败：' + (err.message || ''));
        showToast('保存失败：' + (err.message || ''), 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const getSchedulesForSlot = (dateKey, time) => {
    // 模糊匹配：找到该时间段内的课程
    return schedules.filter(s => {
      if (s.date !== dateKey) return false;
      // 防御：start_time 必须存在
      if (!s.start_time || typeof s.start_time !== 'string') return false;
      // 老师过滤：空集 = 不显示任何老师的课（与筛选提示一致）
      if (!selectedTeacherIds.has(s.teacher_id)) return false;
      if (kpiFilter === 'pending' && !['scheduled', 'pending', 'in_progress'].includes(s.status)) return false;
      if (kpiFilter === 'completed' && s.status !== 'completed') return false;
      if (kpiFilter === 'missing' && feedbackState(s, { ignored: ignoredFeedbackIds.has(Number(s.id)) }) !== 'missing') return false;
      if (kpiFilter === 'anomaly') return false;
      // 精确匹配
      if (s.start_time === time) return true;
      // 如果课程时间不在标准时间槽，显示在最接近的时间槽
      const slotMinutes = parseInt(time.split(':')[0]) * 60 + parseInt(time.split(':')[1]);
      const startMinutes = parseInt(s.start_time.split(':')[0]) * 60 + parseInt(s.start_time.split(':')[1]);
      // 30分钟范围内都显示在这个槽
      return startMinutes >= slotMinutes && startMinutes < slotMinutes + 60;
    });
  };

  const getStudentName = (id, fallbackName, fallbackEnglishName) => {
    const student = students.find(s => s.id === parseInt(id) || s.id === id);
    if (student) {
      return student.english_name ? `${student.name} (${student.english_name})` : student.name;
    }
    if (fallbackName) {
      return fallbackEnglishName ? `${fallbackName} (${fallbackEnglishName})` : fallbackName;
    }
    return '未知学生';
  };

  const getTeacherName = (id) => {
    if (!id) return '未知教师';
    const teacher = teachers.find(t => t.id === parseInt(id) || t.id === id);
    return teacher?.name || '未知教师';
  };

  const week = getWeek();
  const rangeStartKey = formatDateKey(week[0]);
  const rangeEndKey = formatDateKey(week[9]);
  const weekSchedules = schedules.filter(sc => sc.date >= rangeStartKey && sc.date <= rangeEndKey && selectedTeacherIds.has(sc.teacher_id));
  // KPI 只算当周（今天所在自然周，周一至周日），与 10 天展示窗口解耦，翻页不漂移
  const todayDate = new Date();
  const mondayOffset = (todayDate.getDay() + 6) % 7;
  const currentMonday = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - mondayOffset);
  const currentSunday = new Date(currentMonday);
  currentSunday.setDate(currentMonday.getDate() + 6);
  const currentWeekStartKey = formatDateKey(currentMonday);
  const currentWeekEndKey = formatDateKey(currentSunday);
  const currentWeekSchedules = schedules.filter(sc => sc.date >= currentWeekStartKey && sc.date <= currentWeekEndKey && selectedTeacherIds.has(sc.teacher_id));
  const kpi = {
    total: currentWeekSchedules.length,
    pending: currentWeekSchedules.filter(sc => ['scheduled', 'pending', 'in_progress'].includes(sc.status)).length,
    completed: currentWeekSchedules.filter(sc => sc.status === 'completed').length,
    missing: currentWeekSchedules.filter(sc => feedbackState(sc, { ignored: ignoredFeedbackIds.has(Number(sc.id)) }) === 'missing').length,
  };
  const dayCount = (date) => weekSchedules.filter(sc => sc.date === formatDateKey(date)).length;
  const nowHour = new Date().getHours();
  const weekHasToday = week.some(d => isToday(d));
  const mobileWeek = week; // 手机日期条同显 10 天
  // 冲突标红：展示范围内同教师/同学生区间重叠
  const conflictIds = conflictClassIds(schedules.filter(sc => sc.date >= rangeStartKey && sc.date <= rangeEndKey));
  // 窗口外异常区：无日期/无时间/08:00 前/21:00 后开始的课不再在周历里消失
  const anomalySchedules = schedules.filter(sc =>
    (sc.teacher_id == null || selectedTeacherIds.has(sc.teacher_id))
    && isAnomalyClass(sc, rangeStartKey, rangeEndKey));
  const mobileDaySchedules = schedules
    .filter(sc => sc.date === mobileDayKey && selectedTeacherIds.has(sc.teacher_id)
      && (kpiFilter === 'all' || (kpiFilter === 'pending' && ['scheduled', 'pending', 'in_progress'].includes(sc.status)) || (kpiFilter === 'completed' && sc.status === 'completed') || (kpiFilter === 'missing' && feedbackState(sc, { ignored: ignoredFeedbackIds.has(Number(sc.id)) }) === 'missing')))
    .sort((a, b) => String(a.start_time || '99:99').localeCompare(String(b.start_time || '99:99')));

  // 反馈圆点（统一口径 feedbackState）：绿=已反馈 红=欠反馈 灰=待填/已忽略
  const feedbackDot = (schedule) => {
    const st = feedbackState(schedule, { ignored: ignoredFeedbackIds.has(Number(schedule.id)) });
    if (st === 'none') return null;
    const cls = st === 'done' ? 'bg-emerald-500' : st === 'missing' ? 'bg-red-500 animate-pulse' : 'bg-gray-300';
    const title = st === 'done' ? '已反馈' : st === 'missing' ? '欠反馈' : st === 'ignored' ? '已忽略欠反馈' : '反馈待填';
    return <span title={title} aria-label={title} className={`w-2 h-2 rounded-full shrink-0 ${cls}`} />;
  };

  // 课程卡（桌面格子 / 手机单日 / 异常区共用）：冲突红框、反馈圆点、快捷动作条
  const renderClassCard = (schedule, { showTime = false } = {}) => {
    const statusStyle = getStatusStyle(schedule.status);
    const isConflict = conflictIds.has(schedule.id);
    const actionable = isActionableStatus(schedule.status);
    return (
      <div
        key={schedule.id}
        onClick={(e) => { e.stopPropagation(); handleEditSchedule(schedule); }}
        className={`${statusStyle.bg} border text-xs p-1.5 h-[41px] rounded-md mb-0.5 shadow-xs hover:shadow-sm transition-all group relative cursor-pointer ${isConflict ? 'ring-2 ring-red-500 border-red-500' : schedule.is_trial ? 'ring-1 ring-amber-400' : ''}`}
        title={isConflict ? '时间冲突' : undefined}
      >
        {schedule.is_trial === 1 && (
          <span className="absolute -top-1.5 -right-1 text-[9px] bg-amber-500 text-white font-bold rounded-full px-1 shadow-xs leading-tight">试听</span>
        )}
        <div className="flex items-center gap-1 leading-tight">
          {statusStyle.icon}
          <div className={`font-semibold truncate text-[11px] flex-1 ${statusStyle.text}`}>
            {getStudentName(schedule.student_id, schedule.student_name, schedule.student_english_name)}
          </div>
          {isConflict && <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" aria-label="时间冲突" />}
          {feedbackDot(schedule)}
        </div>
        <div className={`truncate ml-4 text-[10px] font-medium leading-tight ${statusStyle.subtext}`}>
          {showTime && schedule.start_time ? `${schedule.start_time}${schedule.end_time ? '-' + schedule.end_time : ''} · ` : ''}
          {schedule.teacher_name || getTeacherName(schedule.teacher_id)}
        </div>
        {/* 快捷动作条：完课(管理员)/缺课/取消；终态与机构高危不显示 */}
        {actionable && (
          <div className="absolute right-0.5 bottom-0.5 z-20 flex gap-0.5 pointer-events-none p-0.5 rounded-md bg-white/85 shadow-sm opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
            {!isOrg && (
              <button type="button" disabled={actionBusyId === schedule.id} title="完课（扣时）" aria-label="完课"
                onClick={(e) => { e.stopPropagation(); handleQuickAction(schedule, 'completed'); }}
                className="pointer-events-auto flex items-center justify-center w-6 h-6 md:w-5 md:h-5 shrink-0 bg-emerald-600 text-white rounded hover:bg-emerald-700 disabled:opacity-50"><CheckCircle className="w-3 h-3 md:w-2.5 md:h-2.5" /></button>
            )}
            <button type="button" disabled={actionBusyId === schedule.id} title="缺课（不扣时）" aria-label="缺课"
              onClick={(e) => { e.stopPropagation(); handleQuickAction(schedule, 'absent'); }}
              className="pointer-events-auto flex items-center justify-center w-6 h-6 md:w-5 md:h-5 shrink-0 bg-violet-600 text-white rounded hover:bg-violet-700 disabled:opacity-50"><UserX className="w-3 h-3 md:w-2.5 md:h-2.5" /></button>
            <button type="button" disabled={actionBusyId === schedule.id} title="取消" aria-label="取消课程"
              onClick={(e) => { e.stopPropagation(); handleQuickAction(schedule, 'cancelled'); }}
              className="pointer-events-auto flex items-center justify-center w-6 h-6 md:w-5 md:h-5 shrink-0 bg-rose-500 text-white rounded hover:bg-rose-600 disabled:opacity-50"><XCircle className="w-3 h-3 md:w-2.5 md:h-2.5" /></button>
            {!isOrg && (
              <button type="button" title="删除此排课" aria-label="删除此排课"
                onClick={(e) => { e.stopPropagation(); handleDeleteSchedule(schedule.id); }}
                className="pointer-events-auto flex items-center justify-center w-6 h-6 md:w-5 md:h-5 shrink-0 bg-gray-500 text-white rounded hover:bg-gray-700"><Trash2 className="w-3 h-3 md:w-2.5 md:h-2.5" /></button>
            )}
          </div>
        )}
      </div>
    );
  };

  if (loadError && !loading) {
    return (
      <div className="space-y-4 p-4 md:p-6 max-w-full mx-auto">
        <h1 className="text-xl font-bold text-gray-900 tracking-tight">排课管理</h1>
        <Card className="overflow-hidden">
          <ListState error={loadError} onRetry={loadData} />
        </Card>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse p-4 md:p-6 max-w-full mx-auto">
        <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
          <div className="h-8 w-48 bg-gray-200 rounded-lg"></div>
          <div className="h-8 w-64 bg-gray-200 rounded-lg"></div>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 h-[600px] p-4 flex flex-col gap-4">
          <div className="h-10 bg-gray-100 rounded-lg"></div>
          <div className="flex-1 grid grid-cols-8 gap-2">
            {[...Array(24)].map((_, i) => (
              <div key={i} className="bg-gray-50 rounded-lg border border-gray-100"></div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-full">
      {/* 顶部工具条：一行胶囊 */}
      <div className="sticky top-0 z-30 bg-gray-50/90 backdrop-blur-md pb-2 pt-1">
        <Card className="p-3.5 shadow-sm border-gray-200/80">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold text-gray-900 tracking-tight mr-1">排课管理</h1>
            {!isOrg && <OrgFilter selectedOrg={selectedOrg} onChange={(orgId) => { setSelectedOrgState(orgId); setSelectedOrg(orgId); }} />}
            <TeacherFilter teachers={teachers} selectedIds={selectedTeacherIds} onChange={setSelectedTeacherIds} />
            <div className="flex-1" />
            <div className="inline-flex items-center border border-gray-200 rounded-full overflow-hidden bg-white">
              <button onClick={handlePrevWeek} className="px-3 py-1.5 hover:bg-gray-50 text-gray-600" title="前10天" aria-label="前10天"><ChevronLeft className="w-4 h-4" /></button>
              <button onClick={handleToday} className="px-3 py-1.5 bg-primary-600 text-white text-xs font-semibold">今天</button>
              <button onClick={handleNextWeek} className="px-3 py-1.5 hover:bg-gray-50 text-gray-600" title="后10天" aria-label="后10天"><ChevronRight className="w-4 h-4" /></button>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-gray-200 rounded-full text-xs font-semibold text-gray-700 bg-white">
              <CalendarIcon className="w-3.5 h-3.5 text-primary-500" />
              {week[0].getMonth() + 1}月{week[0].getDate()}日 – {week[9].getMonth() + 1}月{week[9].getDate()}日
            </span>
            {!isOrg && <Button size="sm" variant="outline" onClick={handleOpenCopyModal} className="h-8 gap-1.5 rounded-full text-primary-700 bg-primary-50/50 border-primary-200 hover:bg-primary-100 text-xs" title="复制上周排课到本周"><Copy className="w-3.5 h-3.5" />复制上周</Button>}
            <Button size="sm" className="h-8 gap-1 rounded-full text-xs" onClick={() => handleSlotClick(weekHasToday ? new Date() : week[0], '10:00')}><Plus className="w-3.5 h-3.5" />排课</Button>
          </div>
        </Card>
      </div>

      {/* KPI 带：可点筛选 */}
      <div className="flex bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-sm" role="group" aria-label="本周概览">
        {[
          { key: 'all', n: kpi.total, label: '本周课', cls: 'text-gray-900' },
          { key: 'pending', n: kpi.pending, label: '待上', cls: 'text-amber-600' },
          { key: 'completed', n: kpi.completed, label: '已完成', cls: 'text-emerald-600' },
          { key: 'missing', n: kpi.missing, label: '欠反馈', cls: 'text-red-600' },
          { key: 'anomaly', n: anomalySchedules.length, label: '窗口外', cls: 'text-primary-600' },
        ].map((it, i) => (
          <button key={it.key} type="button" aria-pressed={kpiFilter === it.key}
            onClick={() => { setKpiFilter(kpiFilter === it.key ? 'all' : it.key); if (it.key === 'anomaly') setAnomalyExpanded(true); }}
            className={`flex-1 text-left px-2.5 md:px-3.5 py-1 ${i > 0 ? 'border-l border-gray-100' : ''} ${kpiFilter === it.key ? 'bg-primary-50' : 'hover:bg-gray-50'}`}>
            <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span className={`text-base md:text-lg font-bold leading-none ${it.cls}`}>{it.n}</span>
              <span className="text-[11px] text-gray-400">{it.label}</span>
            </span>
          </button>
        ))}
      </div>

      {/* 图例：色块图形化一行 */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 px-1 text-xs text-gray-500" aria-label="图例">
        <span className="inline-flex items-center gap-1"><span className="inline-block w-3.5 h-2.5 rounded-[3px] bg-amber-50 border border-amber-200" />待上</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block w-3.5 h-2.5 rounded-[3px] bg-emerald-50 border border-emerald-200" />已完成</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block w-3.5 h-2.5 rounded-[3px] bg-violet-50 border border-violet-200" />缺课</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block w-3.5 h-2.5 rounded-[3px] bg-rose-50 border border-rose-200" />取消</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />已反馈</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" />欠反馈</span>
        <span className="inline-flex items-center gap-1 text-red-600"><AlertTriangle className="w-3.5 h-3.5" />冲突</span>
        <span className="text-[9px] bg-amber-500 text-white font-bold rounded px-1 leading-tight">试听</span>
      </div>

      {/* 窗口外：收成一行徽章条，展开才处理 */}
      {anomalySchedules.length > 0 && (
        <div className="border border-red-200 bg-red-50/60 rounded-xl px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 text-sm text-red-700">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <b>窗口外 {anomalySchedules.length} 节</b>
            <span className="text-xs text-gray-400">08:00 前 / 21:00 后开始 / 无时间</span>
            {anomalySchedules.slice(0, 6).map(sc => (
              <button key={sc.id} type="button" onClick={() => handleEditSchedule(sc)} className="text-xs bg-red-100 text-red-800 rounded-full px-2.5 py-0.5 hover:bg-red-200">
                {getStudentName(sc.student_id, sc.student_name, sc.student_english_name).split(' ')[0]} {sc.start_time || '无时间'}
              </button>
            ))}
            {anomalySchedules.length > 6 && <span className="text-xs text-red-400">+{anomalySchedules.length - 6}</span>}
            <div className="flex-1" />
            <button type="button" onClick={() => setAnomalyExpanded(v => !v)} className="text-xs font-medium hover:underline" aria-expanded={anomalyExpanded}>
              {anomalyExpanded ? '收起 ‹' : '展开处理 ›'}
            </button>
          </div>
          {anomalyExpanded && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mt-2.5">
              {anomalySchedules.map(sc => (
                <div key={sc.id}>
                  <div className="text-[11px] text-red-600 font-medium mb-0.5">{sc.date || '无日期'} {sc.start_time || '无时间'} · {STATUS_LABELS[sc.status] || sc.status || ''}</div>
                  {renderClassCard(sc, { showTime: true })}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 手机单日视图 */}
      <div className="md:hidden">
        <div className="flex gap-1.5 pb-2">
          {mobileWeek.map(date => {
            const key = formatDateKey(date);
            const active = key === mobileDayKey;
            return (
              <button key={key} type="button" onClick={() => setMobileDayKey(key)}
                className={`flex-1 min-h-[44px] py-1.5 rounded-[10px] border text-center ${active ? 'bg-primary-600 text-white border-primary-600' : isToday(date) ? 'bg-primary-50 border-primary-300 text-primary-700' : 'bg-white border-gray-200 text-gray-600'}`}
                aria-pressed={active}>
                <div className="text-[11px] leading-tight">{DAYS[date.getDay()].replace('周', '')}</div>
                <div className="text-base font-bold leading-tight">{date.getDate()}</div>
              </button>
            );
          })}
        </div>
        <Card className="p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-gray-700">{mobileDayKey} · {mobileDaySchedules.length} 节</span>
            <Button size="sm" className="h-8 gap-1 text-xs rounded-full" onClick={() => {
              const [y, m, d] = mobileDayKey.split('-').map(Number);
              handleSlotClick(new Date(y, m - 1, d), '10:00');
            }}><Plus className="w-3.5 h-3.5" />排课</Button>
          </div>
          {selectedTeacherIds.size === 0
            ? <p className="text-sm text-red-500 py-4 text-center">未选教师，不显示课程</p>
            : mobileDaySchedules.length === 0
              ? <p className="text-sm text-gray-400 py-4 text-center">当天无课</p>
              : mobileDaySchedules.map(sc => renderClassCard(sc, { showTime: true }))}
        </Card>
      </div>

      {/* 周历主网格（桌面，10 天 10 列：过去2天+今天+未来7天） */}
      <Card className="overflow-hidden border-gray-200 shadow-sm hidden md:flex flex-col" style={{ maxHeight: 'calc(100vh - 170px)' }}>
        <div className="overflow-auto flex-1">
          <div className="min-w-[1156px]">
            <div className="grid grid-cols-[56px_repeat(10,minmax(110px,1fr))] border-b border-gray-200 sticky top-0 z-20 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
              <div className="p-2.5 border-r border-gray-200 bg-gray-50 sticky left-0 z-10" />
              {week.map(date => {
                const today = isToday(date);
                return (
                  <div key={formatDateKey(date)} className={`p-2 text-center border-r border-gray-100 last:border-r-0 ${today ? 'bg-primary-50' : 'bg-white'}`}>
                    <div className={`text-[11px] ${today ? 'text-primary-600 font-bold' : 'text-gray-400'}`}>{DAYS[date.getDay()]}</div>
                    <div className={`font-bold text-[17px] leading-tight ${today ? 'text-primary-700' : 'text-gray-800'}`}>{date.getDate()}</div>
                    <div className="text-[11px] text-gray-400">{dayCount(date)} 节</div>
                  </div>
                );
              })}
            </div>
            {TIME_SLOTS.map(time => {
              const isNowRow = weekHasToday && parseInt(time) === nowHour;
              return (
              <div key={time} className={`grid grid-cols-[56px_repeat(10,minmax(110px,1fr))] border-b border-gray-100 hover:bg-gray-50/40 ${isNowRow ? 'border-t-2 border-t-primary-600' : ''}`}>
                <div className="py-1 px-1 text-right text-[11px] text-gray-400 border-r border-gray-200 bg-gray-50 sticky left-0 z-10 select-none relative">
                  {isNowRow && <span className="absolute left-0.5 -top-2 bg-primary-600 text-white text-[10px] rounded px-1 leading-tight">现在</span>}
                  {time}
                </div>
                {week.map(date => {
                  const dateKey = formatDateKey(date);
                  const slotSchedules = getSchedulesForSlot(dateKey, time);
                  const today = isToday(date);
                  return (
                    <div key={`${dateKey}-${time}`} onClick={() => handleSlotClick(date, time)}
                      className={`min-h-[46px] p-1 border-r border-gray-100 last:border-r-0 cursor-pointer relative flex flex-col gap-0.5 ${today ? 'bg-primary-50/20 hover:bg-primary-50/40' : 'hover:bg-gray-50'}`}>
                      {slotSchedules.map(schedule => renderClassCard(schedule))}
                    </div>
                  );
                })}
              </div>
              );
            })}
          </div>
        </div>
      </Card>

      {/* 添加/编辑排课弹窗 */}
      {showModal && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
              <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                {editingSchedule ? (isTerminalStatus(editingSchedule.status) ? '查看排课' : '编辑排课') : '添加排课'}
                {editingSchedule && (
                  <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 inline-flex items-center gap-1">
                    {isTerminalStatus(editingSchedule.status) && <Lock className="w-3 h-3" />}
                    {STATUS_LABELS[editingSchedule.status] || editingSchedule.status}
                  </span>
                )}
              </h2>
              <button 
                onClick={() => setShowModal(false)}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
              >
                关闭
              </button>
            </div>

            <form id="schedule-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
              {editingSchedule && isTerminalStatus(editingSchedule.status) && (
                <div className="flex items-center gap-2 bg-gray-100 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-600">
                  <Lock className="w-4 h-4 shrink-0" /> 已{STATUS_LABELS[editingSchedule.status]}，只读不可编辑
                </div>
              )}
              {formError && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-sm text-red-700" role="alert">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {formError}
                </div>
              )}
              <fieldset disabled={!!(editingSchedule && isTerminalStatus(editingSchedule.status))} className="space-y-4">
              {/* 所属机构 */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">所属机构 *</label>
                <select
                  value={formData.organization_id}
                  onChange={(e) => setFormData({ ...formData, organization_id: e.target.value, student_id: '', teacher_id: '' })}
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white disabled:bg-gray-100 disabled:text-gray-500"
                  required
                  disabled={isOrg}
                  title={isOrg ? '机构端不可改选机构' : undefined}
                >
                  <option value="">选择机构</option>
                  {orgs.map(o => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">学生 *</label>
                <select
                  value={formData.student_id}
                  onChange={(e) => setFormData({ ...formData, student_id: e.target.value })}
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                  required
                  disabled={!formData.organization_id}
                >
                  <option value="">选择学生</option>
                  {formData.student_id && !getFilteredStudents().some(s => String(s.id) === String(formData.student_id)) && (
                    <option value={formData.student_id}>{editingSchedule?.student_name || '当前学生'}</option>
                  )}
                  {getFilteredStudents().map(s => {
                    const stuConflict = formData.date && formData.time && findConflicts(schedules, {
                      date: formData.date, time: formData.time, duration: formData.duration,
                      studentId: s.id, excludeId: editingSchedule?.id,
                    }).student.length > 0;
                    return (
                      <option key={s.id} value={s.id}>
                        {s.english_name ? `${s.name} (${s.english_name})` : s.name}{stuConflict ? ' ✗冲突' : ''}
                      </option>
                    );
                  })}
                </select>
                {!formData.organization_id && (
                  <p className="text-xs text-gray-400 mt-1">请先选择所属机构</p>
                )}
                {localConflicts.student.length > 0 && (
                  <p className="text-xs text-red-600 mt-1 font-medium">⚠️ 该学生此时段已有课（见下方冲突）</p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">教师 *</label>
                <select
                  value={formData.teacher_id}
                  onChange={(e) => setFormData({ ...formData, teacher_id: e.target.value })}
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                  required
                  disabled={!formData.organization_id}
                >
                  <option value="">选择教师</option>
                  {formData.teacher_id && !getFilteredTeachers().some(t => String(t.id) === String(formData.teacher_id)) && (
                    <option value={formData.teacher_id}>{editingSchedule?.teacher_name || '当前教师'}</option>
                  )}
                  {getAvailableTeachers().map(t => (
                    <option key={t.id} value={t.id}>{t.name} ✓</option>
                  ))}
                  {/* 有冲突的老师灰色显示，不可选 */}
                  {formData.date && formData.time && getFilteredTeachers()
                    .filter(t => !getAvailableTeachers().some(a => a.id === t.id))
                    .map(t => (
                      <option key={t.id} value={t.id} disabled className="text-gray-300">
                        {t.name} ✗冲突
                      </option>
                    ))}
                </select>
                {!formData.organization_id && (
                  <p className="text-xs text-gray-400 mt-1">请先选择所属机构</p>
                )}
                {formData.date && formData.time && getFilteredTeachers().length > 0 && getAvailableTeachers().length === 0 && (
                  <p className="text-xs text-rose-500 mt-1 font-medium">⚠️ 该时间段所有教师都有冲突</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">日期 *</label>
                  <input
                    type="date"
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">时间 *</label>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={formData.time && formData.time.includes(':') ? formData.time.split(':')[0].padStart(2, '0') : '10'}
                      onChange={(e) => {
                        const h = e.target.value;
                        const m = (formData.time && formData.time.includes(':')) ? formData.time.split(':')[1] : '00';
                        setFormData({ ...formData, time: `${h}:${m}` });
                      }}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white text-sm"
                      required
                    >
                      {formData.time && formData.time.includes(':') && (parseInt(formData.time.split(':')[0]) < 8 || parseInt(formData.time.split(':')[0]) > 21) && (
                        <option value={formData.time.split(':')[0].padStart(2, '0')} disabled>
                          ⚠️ {formData.time.split(':')[0]}:00 (超出08:00-21:00)
                        </option>
                      )}
                      <option value="08">08:00</option>
                      <option value="09">09:00</option>
                      <option value="10">10:00</option>
                      <option value="11">11:00</option>
                      <option value="12">12:00</option>
                      <option value="13">13:00</option>
                      <option value="14">14:00</option>
                      <option value="15">15:00</option>
                      <option value="16">16:00</option>
                      <option value="17">17:00</option>
                      <option value="18">18:00</option>
                      <option value="19">19:00</option>
                      <option value="20">20:00</option>
                      <option value="21">21:00</option>
                    </select>

                    <select
                      value={formData.time && formData.time.includes(':') ? formData.time.split(':')[1].padStart(2, '0') : '00'}
                      onChange={(e) => {
                        const h = (formData.time && formData.time.includes(':')) ? formData.time.split(':')[0] : '10';
                        const m = e.target.value;
                        setFormData({ ...formData, time: `${h}:${m}` });
                      }}
                      className="w-full px-2.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white text-sm"
                      required
                    >
                      {['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'].map(min => (
                        <option key={min} value={min} disabled={formData.time?.startsWith('21:') && min !== '00'}>{min} 分</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">时长（分钟）</label>
                  <select
                    value={formData.duration}
                    onChange={(e) => setFormData({ ...formData, duration: parseInt(e.target.value), is_trial: parseInt(e.target.value) === 25 ? formData.is_trial : false })}
                    className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                  >
                    {ALLOWED_DURATIONS.map(d => (
                      <option key={d} value={d}>{d}分钟{d === 25 ? ' (0.66课时)' : ' (1课时)'}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">科目</label>
                  <input
                    type="text"
                    value={formData.subject}
                    onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="英语"
                  />
                </div>
              </div>

              {formData.duration === 25 && (
                <div className="flex items-center gap-2 bg-amber-50/80 border border-amber-200 rounded-lg px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={formData.is_trial}
                    onChange={(e) => setFormData({ ...formData, is_trial: e.target.checked })}
                    className="w-4 h-4 text-amber-600 rounded border-gray-300 focus:ring-amber-500"
                    id="is-trial"
                  />
                  <label htmlFor="is-trial" className="text-sm text-amber-800 font-medium cursor-pointer">
                    🎁 体验课（25分钟免费试听）
                  </label>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">备注</label>
                <textarea
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  rows={2}
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 resize-none"
                  placeholder="添加排课备注信息..."
                />
              </div>
              </fieldset>

              {/* 冲突展示（本地双维 / 后端 409）+ force 确认填原因（仅管理员） */}
              {conflictBlocked && (
                <div className="border-2 border-red-400 bg-red-50 rounded-lg p-3 space-y-2" role="alert">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-red-700">
                    <AlertTriangle className="w-4 h-4" /> 时间冲突
                  </div>
                  <ul className="text-sm text-red-700 space-y-1">
                    {activeConflicts.teacher.map(c => (
                      <li key={`t-${c.id}`}>教师冲突：{c.date || formData.date} {c.start_time}-{c.end_time} {getStudentName(c.student_id, c.student_name, c.student_english_name)}（{c.teacher_name || getTeacherName(c.teacher_id)}）</li>
                    ))}
                    {activeConflicts.student.map(c => (
                      <li key={`s-${c.id}`}>学生冲突：{c.date || formData.date} {c.start_time}-{c.end_time} {getStudentName(c.student_id, c.student_name, c.student_english_name)}（{c.teacher_name || getTeacherName(c.teacher_id)}）</li>
                    ))}
                    {activeConflicts.all.filter(c => !activeConflicts.teacher.includes(c) && !activeConflicts.student.includes(c)).map(c => (
                      <li key={`a-${c.id}`}>冲突课：{c.date || formData.date} {c.start_time}-{c.end_time} {c.student_name || getStudentName(c.student_id)}（{c.teacher_name || getTeacherName(c.teacher_id)}）</li>
                    ))}
                  </ul>
                  {!isOrg ? (
                    <div className="space-y-2 pt-1">
                      <label className="flex items-center gap-2 text-sm font-medium text-red-800 cursor-pointer">
                        <input type="checkbox" checked={forceChecked} onChange={(e) => setForceChecked(e.target.checked)}
                          className="w-4 h-4 text-red-600 rounded border-red-300 focus:ring-red-500" />
                        强制排课（force）
                      </label>
                      {forceChecked && (
                        <input type="text" value={forceReason} onChange={(e) => setForceReason(e.target.value)}
                          placeholder="必填：强制排课原因（记入审计）"
                          className="w-full px-3 py-2 border border-red-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 bg-white text-sm" />
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-red-600">机构端不可强制排课，请改时间。</p>
                  )}
                </div>
              )}

              {/* 状态快捷动作（编辑待上课时） */}
              {editingSchedule && isActionableStatus(editingSchedule.status) && (
                <div className="flex gap-2">
                  {!isOrg && (
                    <Button type="button" variant="outline" disabled={actionBusyId === editingSchedule.id}
                      onClick={() => handleQuickAction(editingSchedule, 'completed')}
                      className="flex-1 gap-1 text-emerald-700 border-emerald-300 hover:bg-emerald-50">
                      <CheckCircle className="w-4 h-4" />完课
                    </Button>
                  )}
                  <Button type="button" variant="outline" disabled={actionBusyId === editingSchedule.id}
                    onClick={() => handleQuickAction(editingSchedule, 'absent')}
                    className="flex-1 gap-1 text-violet-700 border-violet-300 hover:bg-violet-50">
                    <UserX className="w-4 h-4" />缺课
                  </Button>
                  <Button type="button" variant="outline" disabled={actionBusyId === editingSchedule.id}
                    onClick={() => handleQuickAction(editingSchedule, 'cancelled')}
                    className="flex-1 gap-1 text-rose-700 border-rose-300 hover:bg-rose-50">
                    <XCircle className="w-4 h-4" />取消课
                  </Button>
                </div>
              )}
            </form>
            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3 shrink-0">
              <Button
                variant="outline"
                type="button"
                onClick={() => setShowModal(false)}
                className="flex-1 bg-white"
              >
                {editingSchedule && isTerminalStatus(editingSchedule.status) ? '关闭' : '取消'}
              </Button>
              {!(editingSchedule && isTerminalStatus(editingSchedule.status)) && (
                <Button
                  type="submit"
                  form="schedule-form"
                  disabled={submitting || (conflictBlocked && (isOrg || !forceChecked || !forceReason.trim()))}
                  className="flex-1"
                >
                  {submitting ? '提交中…' : conflictBlocked ? '强制保存' : '保存'}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 复制上周到本周 modal */}
      {!isOrg && showCopyModal && copyData && (
        <CopyWeekModal
          isOpen={showCopyModal}
          onClose={() => setShowCopyModal(false)}
          teachers={teachers}
          sourceSchedules={copyData.sourceSchedules}
          targetSchedules={copyData.targetSchedules}
          sourceWeekLabel={copyData.sourceWeekLabel}
          targetWeekLabel={copyData.targetWeekLabel}
          onConfirm={handleCopyConfirm}
        />
      )}
    </div>
  );
}
