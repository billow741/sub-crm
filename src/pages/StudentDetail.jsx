import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { 
  ArrowLeft, Phone, Mail, Calendar, CreditCard, Clock, Plus, Trash2, 
  AlertTriangle, MessageSquare, FileText, Edit, Loader2, User, CheckCircle, 
  X, Calculator, FileCheck, FileSignature, BookOpen, Copy, ExternalLink, ChevronLeft, ChevronRight
} from 'lucide-react';
import { studentOps, packageOps, classOps, paymentOps, hourChangeOps, teacherOps, API_BASE_URL } from '../store';
import { request, textbookOps, fetchAllPages, getUserRole, organizationOps } from '../store/api';
import {
  GENDER_OPTIONS, STUDENT_STATUS_OPTIONS, normalizeGender, genderLabel,
  studentStatusLabel, isKnownStudentStatus, validateStudentForm,
  personalRemaining, orgRemaining, totalRemainingHours, LOW_HOURS_THRESHOLD,
  TIMEZONE_OPTIONS, resolveTimezone, timezoneFormFields, isVersionConflictError, parsePositiveHours,
  versionConflictCurrentVersion,
} from '../utils/studentForm';
// 状态流转 409 强制确认与列表页共用口径：admin force_status+status_reason，org 显式报错
import AdjustHoursModal from '../components/AdjustHoursModal';
import CompanionPracticeCard from '../components/CompanionPracticeCard';
import CompanionAssignmentsCard from '../components/CompanionAssignmentsCard';
import { Card, CardHeader } from '../components/ui/Card';
import { escapeHtml, newIdempotencyKey } from '../utils/escapeHtml';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { showToast } from '../components/toast';
import { hasFeedback as hasFeedbackUnified, hasAnyScore, scoreList } from '../utils/feedback';

export default function StudentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [student, setStudent] = useState(null);
  const [packages, setPackages] = useState([]);
  const [classes, setClasses] = useState([]);
  const [payments, setPayments] = useState([]);
  const [activeTab, setActiveTab] = useState('overview');
  const [showClassModal, setShowClassModal] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(null);
  const [videoModal, setVideoModal] = useState(null); // { url, title }
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editForm, setEditForm] = useState({
    name: '', english_name: '', gender: '', phone: '', email: '',
    age: '', grade: '', parentName: '', notes: '', status: 'active',
    birth_date: '', parent_phone: '', parent_relation: '', timezone: '', timezone_custom: '',
  });
  const [versionConflict, setVersionConflict] = useState(false);
  const [orgs, setOrgs] = useState([]);
  const [classConfirm, setClassConfirm] = useState(null); // 补录确认（含未来日期强确认）
  const [allocConfirm, setAllocConfirm] = useState(null); // 分配确认（>100 强确认）
  const [unbindConfirm, setUnbindConfirm] = useState(null); // 解绑确认（预览名单/影响）
  const [unbinding, setUnbinding] = useState(false);
  const [submittingEdit, setSubmittingEdit] = useState(false);
  const [editError, setEditError] = useState(''); // 编辑保存失败在弹窗内显式展示
  const [statusForce, setStatusForce] = useState(null); // {apiData, fromStatus, toStatus, message, reason}
  const [loading, setLoading] = useState(true);
  const [hourChanges, setHourChanges] = useState([]);
  const [assessments, setAssessments] = useState([]);
  const [progressReports, setProgressReports] = useState([]);
  const [textbookProgress, setTextbookProgress] = useState([]);
  const [showAssessmentFeedback, setShowAssessmentFeedback] = useState(null);
  const [showProgressReportModal, setShowProgressReportModal] = useState(null);
  const [classForm, setClassForm] = useState({ date: '', startTime: '10:00', teacherId: '', hours: '1', notes: '', hourSource: '' });
  const [showOrgAllocModal, setShowOrgAllocModal] = useState(false);
  const [orgAllocForm, setOrgAllocForm] = useState({ hours: '', note: '' });
  const [allocatingOrg, setAllocatingOrg] = useState(false);
  const [teachers, setTeachers] = useState([]);
  const [loadError, setLoadError] = useState(null); // {status, message} 区分不存在/无权限/加载失败
  const [sectionErrors, setSectionErrors] = useState({}); // 子资源失败显式报错，不伪装「暂无」
  const [reloadKey, setReloadKey] = useState(0);
  const role = getUserRole() || '';
  const canWrite = role === 'admin' || role === 'org';
  const isAdmin = role === 'admin'; // 绑/解绑、调个人池、机构分配、删课仅 admin（org 不动个人池、不自授信）
  const [addingClass, setAddingClass] = useState(false);
  const [addClassKey, setAddClassKey] = useState('');
  useEffect(() => {
    teacherOps.getAll()
      .then((l) => setTeachers((Array.isArray(l) ? l : []).filter((t) => t.status === 'active' || !t.status)))
      .catch((e) => setSectionErrors((prev) => ({ ...prev, teachers: e.message || '教师列表加载失败' })));
  }, [reloadKey]);
  useEffect(() => {
    organizationOps.getAll()
      .then((l) => setOrgs(Array.isArray(l) ? l : []))
      .catch((e) => setSectionErrors((prev) => ({ ...prev, orgs: `机构列表加载失败：${e.message || '未知错误'}` })));
  }, [reloadKey]);
  const [classPage, setClassPage] = useState(1);
  const [parentBindCode, setParentBindCode] = useState(null); // { code } 绑定码弹窗（12 位统一码：家长端/RN App/网站学伴通用）
  const [generatingBindCode, setGeneratingBindCode] = useState(false);
  const [bindCodeCopied, setBindCodeCopied] = useState(false);
  const [bindCodeCopyHint, setBindCodeCopyHint] = useState('');

  useEffect(() => {
    async function loadStudentData() {
      if (!id) return;
      setLoading(true);
      setLoadError(null);
      setSectionErrors({});
      setClassPage(1);
      let stu;
      try {
        stu = await studentOps.getById(id);
      } catch (err) {
        // 404 才是「学生不存在」；403/500/断网显式报错可重试
        setStudent(null);
        setLoadError({ status: err.status || 0, message: err.message || '加载失败' });
        setLoading(false);
        return;
      }
      if (!stu) {
        setStudent(null);
        setLoadError({ status: 404, message: '学生不存在' });
        setLoading(false);
        return;
      }
      setStudent(stu);
      const errors = {};
      const settle = async (key, label, promise, apply) => {
        try { apply(await promise); }
        catch (e) { errors[key] = `${label}加载失败：${e.message || '未知错误'}`; }
      };
      const asArray = (v) => (Array.isArray(v) ? v : []);
      await Promise.all([
        settle('packages', '课时包', packageOps.getByStudent(id), (v) => setPackages(asArray(v))),
        settle('classes', '上课记录', classOps.getByStudent(id), (v) => setClasses(asArray(v))),
        settle('payments', '付款记录', paymentOps.getByStudent(id), (v) => setPayments(asArray(v))),
        // 课时流水只显后端真实流水，不再用上课/付款合成、不按金额反推课时
        settle('hourChanges', '课时流水', hourChangeOps.getByStudent(id), (v) => {
          const rows = asArray(v).slice();
          rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
          setHourChanges(rows);
        }),
        settle('assessments', '体验课评估报告', fetchAllPages('/assessments', { student_id: id }), (v) => setAssessments(asArray(v.rows))),
        settle('progressReports', '阶段性成长报告', fetchAllPages('/progress-reports', { student_id: id }), (v) => setProgressReports(asArray(v.rows))),
        settle('textbookProgress', '教材学习进度', textbookOps.getProgress(id), (v) => setTextbookProgress(asArray(v))),
      ]);
      setSectionErrors((prev) => ({ ...prev, ...errors }));
      setLoading(false);
    }
    loadStudentData();
  }, [id, reloadKey]);

  const loadStudent = async () => {
    try {
      const s = await studentOps.getById(id);
      if (s) setStudent(s);
      setReloadKey((k) => k + 1); // 调整后全量刷新（含真实流水），失败走 loadError/sectionErrors 显式报错
    } catch (e) {
      showToast('刷新学生数据失败：' + e.message, 'error');
    }
  };

  const handleAddClass = async (e) => {
    e.preventDefault();
    const hoursToConsume = parsePositiveHours(classForm.hours);
    if (hoursToConsume == null) { showToast('消耗课时须为大于 0 的数字', 'error'); return; }
    if (!classForm.date) { showToast('补录已完课须填写上课日期', 'error'); return; }
    // 包B按轨验余额：机构轨看机构分配池，个人轨看预付池，未选按后端默认（有机构余额走机构）
    const orgRemaining = student?.org_remaining_hours ?? 0;
    const useOrg = classForm.hourSource === 'org' || (!classForm.hourSource && orgRemaining > 0);
    // org 动个人池后端 403：前端先显式拦截说明，不让用户填完才撞墙；403 真发生时下方 catch 也不静默
    if (role === 'org' && !useOrg) {
      showToast('机构账号不能扣个人预付池（后端将返回 403）。请选择「机构分配」课时来源；机构池无余额时请先联系管理员分配。', 'error');
      return;
    }
    const totalRemaining = useOrg ? orgRemaining : (student ? (student.remaining_hours !== undefined && student.remaining_hours !== null
      ? student.remaining_hours
      : Math.round(((student.total_hours ?? student.package_summary?.total_hours ?? 0) - (student.used_hours ?? student.package_summary?.used_hours ?? 0)) * 100) / 100) : 0);
    if (totalRemaining < hoursToConsume) {
      showToast(useOrg
        ? `机构分配课时不足！当前剩余 ${totalRemaining} 节，请先分配机构课时。`
        : `个人预付课时不足！当前剩余 ${totalRemaining} 节，需要 ${hoursToConsume} 节。请先充值。`, 'error');
      return;
    }
    if (!classForm.teacherId || !classForm.startTime) { showToast('补录已完课须选择教师并填写开始时间', 'error'); return; }
    // 先确认影响再扣时；未来日期强确认（勾选才放行）
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
    if (!classConfirm) {
      setClassConfirm({
        hours: hoursToConsume, useOrg, remaining: totalRemaining,
        future: classForm.date > todayStr, futureAck: false,
        teacherName: teachers.find((t) => String(t.id) === String(classForm.teacherId))?.name || '',
      });
      return;
    }
    if (classConfirm.future && !classConfirm.futureAck) { showToast('未来日期补录须勾选强确认', 'error'); return; }
    if (addingClass) return;
    setAddingClass(true);
    try {
      await classOps.add(id, {
        date: classForm.date, start_time: classForm.startTime,
        teacher_id: Number(classForm.teacherId),
        teacher: teachers.find((t) => String(t.id) === String(classForm.teacherId))?.name || '',
        notes: classForm.notes, hours: hoursToConsume, complete_now: true,
        ...(classForm.hourSource ? { hour_source: classForm.hourSource } : {}),
        idempotency_key: addClassKey || newIdempotencyKey('class-record'),
      });
      setShowClassModal(false);
      setClassConfirm(null);
      setClassForm({ date: '', startTime: '10:00', teacherId: '', hours: '1', notes: '', hourSource: '' });
      showToast('已补录并扣时', 'success');
      loadStudent(); // 刷新学生/课时包/上课记录/流水等相关区
    } catch (err) {
      showToast((err.status === 403 ? '无权限（403，机构账号不能动个人池）：' : '添加失败：') + err.message, 'error');
    } finally {
      setAddingClass(false);
    }
  };

  const handleDeleteClass = async (cls) => {
    if (!isAdmin) { showToast('仅管理员可删除上课记录', 'error'); return; }
    const hasFeedback = hasFeedbackUnified(cls, assessments.some(a => String(a.class_id) === String(cls.id)));
    const detail = [
      `日期：${cls.date || '-'} ${cls.start_time ? String(cls.start_time).slice(0, 5) : ''}`,
      `教师：${cls.teacher_name || cls.teacher || '-'}`,
      `状态：${{ completed: '已完成', scheduled: '已排课', in_progress: '上课中', cancelled: '已取消', absent: '缺席' }[cls.status] || `未知状态（${cls.status}）`}`,
      `课时：${cls.hours ?? '-'} 节${cls.hour_source ? `（${cls.hour_source === 'org' ? '机构池' : '个人池'}）` : ''}`,
      `课堂反馈：${hasFeedback ? '已录入，删除后一并消失' : '未录入'}`,
      '删除后请核对课时流水与双池余额是否已回滚。',
    ].join('\n');
    if (confirm(`确定要删除该上课记录吗？\n\n${detail}`)) {
      const classId = cls.id;
      try {
        await classOps.delete(classId);
        const [packagesData, classesData] = await Promise.all([
          packageOps.getByStudent(id),
          classOps.getByStudent(id)
        ]);
        setPackages(Array.isArray(packagesData) ? packagesData : []);
        setClasses(Array.isArray(classesData) ? classesData : []);
        const s = await studentOps.getById(id);
        if (s) setStudent(s);
      } catch (err) {
        showToast('删除失败：' + err.message, 'error');
      }
    }
  };

  const handleAdjustSuccess = async () => {
    loadStudent();
  };

  const handleOrgAllocate = async (e) => {
    e.preventDefault();
    const hours = parsePositiveHours(orgAllocForm.hours);
    if (hours == null) { showToast('分配课时须为大于 0 的数字', 'error'); return; }
    if (allocatingOrg) return;
    if (!allocConfirm) { setAllocConfirm({ hours, largeAck: false }); return; }
    if (hours > 100 && !allocConfirm.largeAck) { showToast('大额分配（>100 节）须勾选强确认', 'error'); return; }
    setAllocatingOrg(true);
    try {
      await request(`/students/${id}/org-allocate-hours`, {
        method: 'PATCH', body: { hours, note: orgAllocForm.note || '机构分配课时' },
      });
      showToast('机构课时已分配（后付结算）', 'success');
      setShowOrgAllocModal(false);
      setAllocConfirm(null);
      setOrgAllocForm({ hours: '', note: '' });
      loadStudent(); // 刷新余额与流水
    } catch (err) {
      showToast((err.status === 403 ? '无权限（403）：' : '分配失败：') + err.message, 'error');
    } finally { setAllocatingOrg(false); }
  };

  const personalPool = personalRemaining(student);
  const orgPool = orgRemaining(student); // null = 字段缺失未知，不编 0
  const totalRemaining = totalRemainingHours(student); // 双池合计，低课时口径与列表一致
  const totalSpent = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  const orgId = student?.organization_id ?? student?.org_id;
  const orgName = student?.organization_name || student?.org_name
    || orgs.find((o) => String(o.id) === String(orgId))?.name
    || (orgId ? `未知机构（#${orgId}）` : '未分配机构');
  const nowStr = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).format(new Date()).slice(0, 16);
  const nextClass = classes
    .filter((c) => c.status === 'scheduled' && (!c.start_time || `${c.date} ${String(c.start_time).slice(0, 5)}` > nowStr))
    .sort((a, b) => `${a.date} ${a.start_time || ''}`.localeCompare(`${b.date} ${b.start_time || ''}`))[0];
  const personalTotal = Math.round((parseFloat(student?.total_hours ?? student?.package_summary?.total_hours) || 0) * 100) / 100;
  const poolBarDenom = personalTotal + (parseFloat(student?.org_total_hours) || 0);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-8 h-8 animate-spin text-primary-500" />
      </div>
    );
  }

  if (!student) {
    const is404 = loadError?.status === 404;
    const is403 = loadError?.status === 403;
    return (
      <div className="p-8 text-center space-y-4">
        <p className="text-gray-700 font-medium">
          {is404 ? '学生不存在' : is403 ? '无权限查看该学生' : '学生数据加载失败'}
        </p>
        {!is404 && loadError?.message && <p role="alert" className="text-sm text-danger-600">{loadError.message}</p>}
        <div className="flex justify-center gap-3">
          {!is404 && <Button onClick={() => setReloadKey((k) => k + 1)}>重试</Button>}
          <Button onClick={() => navigate('/students')} variant="outline">返回学生列表</Button>
        </div>
      </div>
    );
  }

  const tabs = [
    { id: 'overview', label: '概览' },
    { id: 'classes', label: '上课记录' },
    { id: 'payments', label: '付款记录' },
    { id: 'hour-changes', label: '课时变动' },
    { id: 'assessments', label: '报告与评估' },
  ];

  const STATUS_LABELS = { completed: '已完成', scheduled: '已排课', in_progress: '上课中', cancelled: '已取消', absent: '缺席' };
  const getStatusVariant = (status) => {
    switch (status) {
      case 'completed': return 'success';
      case 'scheduled': return 'primary';
      case 'absent': return 'danger';
      default: return 'secondary';
    }
  };

  const handleOpenEdit = () => {
    if (!student) return;
    setEditError(''); setStatusForce(null); setVersionConflict(false);
    setEditForm({
      name: student.name || '',
      english_name: student.english_name || '',
      gender: normalizeGender(student.gender),
      phone: student.phone || '',
      email: student.email || '',
      age: student.age || '',
      grade: student.grade || '',
      parentName: student.parent_name || student.parentName || '',
      notes: student.notes || '',
      status: student.status || 'active',
      birth_date: student.birth_date ? String(student.birth_date).slice(0, 10) : '',
      parent_phone: student.parent_phone || '',
      parent_relation: student.parent_relation || '',
      ...timezoneFormFields(student.timezone),
    });
    setShowEditModal(true);
  };

  // 实际保存（状态强制确认重发共用）；409/403 分流显式展示，不静默
  const doSaveStudent = async (apiData) => {
    try {
      setSubmittingEdit(true);
      setEditError('');
      await studentOps.update(id, apiData);
      const updated = await studentOps.getById(id);
      if (updated) setStudent(updated);
      setStatusForce(null);
      setShowEditModal(false);
      showToast('学员资料已保存', 'success');
    } catch (err) {
      if (isVersionConflictError(err)) {
        setVersionConflict(true);
        const cur = versionConflictCurrentVersion(err);
        const msg = '资料已被他人修改（409）' + (cur != null ? `，当前版本 ${cur}` : '')
          + '，请刷新后重新打开编辑，避免覆盖最新资料。';
        setEditError(msg);
        showToast(msg, 'error');
        return;
      }
      // 状态流转 409：仅状态确有变更时进入强制确认；org 无强制权限
      if (err.status === 409 && !apiData.force_status && apiData.status !== (student?.status || 'active')) {
        if (isAdmin) {
          setStatusForce({
            apiData, fromStatus: student?.status || 'active', toStatus: apiData.status,
            message: err.message || '该状态流转被后端拦截', reason: '',
          });
        } else {
          const msg = `状态变更被后端拒绝（409）：${err.message || '不允许的状态流转'}。机构账号无强制变更权限，请联系管理员处理。`;
          setEditError(msg);
          showToast(msg, 'error');
        }
        return;
      }
      const msg = (err.status === 403 ? '无权限（403）：' : '保存失败：') + (err.message || '未知错误');
      setEditError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleSaveStudent = async (e) => {
    e.preventDefault();
    if (!canWrite) { showToast('当前角色无学生写权限', 'error'); return; }
    const formError = validateStudentForm(editForm);
    if (formError) { setEditError(formError); showToast(formError, 'error'); return; }
    await doSaveStudent({
      name: editForm.name.trim(),
      english_name: editForm.english_name?.trim() || null,
      gender: normalizeGender(editForm.gender) || null,
      phone: editForm.phone || null,
      email: editForm.email || null,
      age: editForm.age ? parseInt(editForm.age) : null,
      grade: editForm.grade || null,
      parent_name: editForm.parentName || null,
      notes: editForm.notes || null,
      status: editForm.status || 'active',
      birth_date: editForm.birth_date || null,
      parent_phone: editForm.parent_phone?.trim() || null,
      parent_relation: editForm.parent_relation?.trim() || null,
      timezone: resolveTimezone(editForm) || null,
      ...(student?.version != null ? { version: student.version } : {}),
    });
  };

  const handleGenerateParentBindCode = async () => {
    if (!student || generatingBindCode) return;
    setGeneratingBindCode(true);
    setParentBindCode(null);
    setBindCodeCopied(false);
    setBindCodeCopyHint('');
    try {
      const { request } = await import('../store/api');
      const r = await request('/auth/binding-codes', { method: 'POST', body: { student_id: student.id } });
      const code = (r.data || r).code;
      if (!code) throw new Error('生成失败，请稍后再试');
      setParentBindCode({ code });
    } catch (e) { showToast('生成绑定码失败：' + e.message, 'error'); }
    finally { setGeneratingBindCode(false); }
  };

  const handleCopyParentBindCode = async () => {
    if (!parentBindCode) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(parentBindCode.code);
      } else {
        const input = document.getElementById('parent-bind-code-input');
        if (!input) throw new Error('no input');
        input.select();
        if (!document.execCommand('copy')) throw new Error('copy failed');
      }
      setBindCodeCopied(true);
      setBindCodeCopyHint('');
      setTimeout(() => setBindCodeCopied(false), 2000);
    } catch {
      const input = document.getElementById('parent-bind-code-input');
      if (input) { input.focus(); input.select(); }
      setBindCodeCopyHint('自动复制失败，已选中绑定码，请手动复制。');
    }
  };

  const classPageSize = 20;
  const totalClassPages = Math.ceil(classes.length / classPageSize) || 1;
  const currentClassPage = Math.min(Math.max(1, classPage), totalClassPages);
  const startClassIdx = (currentClassPage - 1) * classPageSize;
  const endClassIdx = Math.min(startClassIdx + classPageSize, classes.length);
  const paginatedClasses = classes.slice(startClassIdx, endClassIdx);

  const handleOpenParentPortal = () => { window.open('https://parent.sunnybridge.qzz.io/', '_blank', 'noopener'); };

  // 绑定名单：后端学生对象若带名单字段则预览；未返回则明说未知，不编名单
  const boundAccounts = (() => {
    const raw = student?.bound_accounts || student?.accounts || student?.bindings || student?.parent_accounts;
    return Array.isArray(raw) ? raw : null;
  })();
  const bindingLabel = (() => {
    if (boundAccounts) return boundAccounts.length ? `已绑定 ${boundAccounts.length} 个账号` : '未绑定';
    const n = student?.bound_account_count ?? student?.binding_count ?? student?.account_count;
    if (n != null) return Number(n) > 0 ? `已绑定 ${n} 个账号` : '未绑定';
    if (student?.is_bound != null) return student.is_bound ? '已绑定' : '未绑定';
    return '未知（后端未返回）';
  })();

  const handleRemoveParentBindings = async () => {
    if (!student || unbinding) return;
    if (unbindConfirm && !boundAccounts && !unbindConfirm.ack) {
      showToast('绑定名单未知，须勾选确认后才能解绑', 'error'); return;
    }
    setUnbinding(true);
    try {
      const r = await request('/accounts/parent-bindings/remove', { method: 'POST', body: { student_id: student.id } });
      const n = (r.data || r).removed_accounts;
      showToast(n > 0 ? `已解除 ${n} 个账号对该学员的绑定。` : '该学员当前没有账号绑定，无需解除。', 'success');
      setUnbindConfirm(null);
      loadStudent(); // 刷新绑定状态等相关区
    } catch (e) { showToast('解除账号绑定失败：' + e.message, 'error'); }
    finally { setUnbinding(false); }
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center">
        <button onClick={() => navigate('/students')} className="flex items-center gap-2 text-gray-500 hover:text-gray-900 transition-colors">
          <ArrowLeft size={18} />
          <span>返回学生列表</span>
        </button>
      </div>

      {Object.keys(sectionErrors).length > 0 && (
        <div role="alert" className="rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700 space-y-1">
          {Object.entries(sectionErrors).map(([key, msg]) => <p key={key}>{msg}（对应区域显示为空不代表没有数据）</p>)}
          <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="font-medium underline">重试加载</button>
        </div>
      )}

      {/* 学生基本信息：三段式 身份头 → KPI 带 → 学籍/家长/下节课（2026-12-21 UI 重调，字段零删除） */}
      <Card className="p-4 sm:p-6 rounded-[20px]">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex items-start gap-4 min-w-0">
          <div className="w-14 h-14 sm:w-16 sm:h-16 bg-gradient-to-br from-blue-500 to-cyan-500 rounded-2xl flex items-center justify-center flex-none">
            <span className="text-2xl sm:text-[28px] text-white font-bold">{student.name?.charAt(0) || '学'}</span>
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2 flex-wrap">
              <h1 className="text-[22px] sm:text-[26px] font-bold text-gray-900 leading-tight">{student.name}</h1>
              {student.english_name && <span className="text-[15px] text-gray-500">{student.english_name}</span>}
            </div>
            <div className="flex flex-wrap gap-1.5 mt-2">
              <Badge variant={student.status === 'active' ? 'success' : student.status === 'inactive' ? 'secondary' : student.status === 'graduated' ? 'primary' : 'danger'}>
                {studentStatusLabel(student.status)}
              </Badge>
              {(student.gender || student.age) && (
                <Badge variant="default" className="bg-gray-100 border-0">
                  {[student.gender ? genderLabel(student.gender) : null, student.age ? `${student.age}岁` : null].filter(Boolean).join(' · ')}
                </Badge>
              )}
              {student.grade && <Badge variant="warning" className="bg-warning-50 border-0">{student.grade}</Badge>}
              <Badge variant="default" className="bg-gray-100 border-0">#{student.id} · {orgName}</Badge>
              {(student.parent_name || student.parentName) && (
                <Badge variant="default" className="bg-gray-100 border-0">家长: {student.parent_name || student.parentName}</Badge>
              )}
            </div>
          </div>
          </div>
          <div className="grid grid-cols-2 sm:flex gap-2 w-full sm:w-auto sm:ml-auto">
            {canWrite && (
              <Button onClick={handleOpenEdit} className="h-11 sm:h-10 rounded-xl">
                <Edit className="w-4 h-4 mr-1.5" /> 编辑资料
              </Button>
            )}
            <Button variant="outline" className="h-11 sm:h-10 rounded-xl border-primary-200 text-primary-700 hover:bg-primary-50" onClick={handleOpenParentPortal}>
              <ExternalLink className="w-4 h-4 mr-1.5" /> 家长端
            </Button>
            {isAdmin && (
              <Button variant="outline" className="h-11 sm:h-10 rounded-xl border-primary-200 text-primary-700 hover:bg-primary-50" onClick={handleGenerateParentBindCode} disabled={generatingBindCode}>
                {generatingBindCode ? '生成中…' : '绑定码'}
              </Button>
            )}
            {isAdmin && (
              <Button variant="outline" className="h-11 sm:h-10 rounded-xl border-red-200 text-red-600 hover:bg-red-50" onClick={() => setUnbindConfirm({ ack: false })}>
                解绑
              </Button>
            )}
          </div>
          {parentBindCode && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-5" role="dialog" aria-modal="true" aria-label="绑定码">
              <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
                <div className="text-base font-bold text-slate-900">绑定码</div>
                <p className="mt-2 text-sm leading-6 text-slate-500">
                  把下面的绑定码发给家长：绑定后该学员计入对方账号名下，同一张码可在家长端、RN App 或网站学伴任一处输入绑定（7 天有效，只能用一次，大小写须照抄）。每台设备各生成一张，不要多台共用同一张。
                </p>
                <input
                  id="parent-bind-code-input"
                  readOnly
                  value={parentBindCode.code}
                  onFocus={(e) => e.target.select()}
                  className="mt-4 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-center font-mono text-2xl font-bold tracking-[2px] text-slate-900"
                />
                {bindCodeCopyHint && <p className="mt-2 text-sm font-medium text-red-600">{bindCodeCopyHint}</p>}
                <div className="mt-4 flex gap-2">
                  <Button className="flex-1" onClick={handleCopyParentBindCode}>
                    <Copy className="w-4 h-4 mr-1.5" /> {bindCodeCopied ? '已复制 ✓' : '复制绑定码'}
                  </Button>
                  <Button variant="outline" className="flex-1" onClick={() => setParentBindCode(null)}>关闭</Button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* KPI 带：剩余课时为视觉重心，警告收成徽章 */}
        <div className="mt-5 grid grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_1fr] bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden">
          <div className="col-span-2 lg:col-span-1 p-4 sm:p-[18px] border-b lg:border-b-0 lg:border-r border-slate-200">
            <div className="text-xs text-gray-500 flex items-center flex-wrap gap-2">
              剩余课时
              {totalRemaining > 0 && totalRemaining <= LOW_HOURS_THRESHOLD && (
                <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 text-xs font-bold px-2.5 py-0.5 rounded-full">
                  <AlertTriangle className="w-3.5 h-3.5" /> 课时不足 · 提醒续费/分配
                </span>
              )}
              {totalRemaining <= 0 && (
                <span className="inline-flex items-center gap-1 bg-red-100 text-red-800 text-xs font-bold px-2.5 py-0.5 rounded-full">
                  <AlertTriangle className="w-3.5 h-3.5" /> 课时已用完 · 立即购买或分配
                </span>
              )}
            </div>
            <div className="text-[30px] font-extrabold leading-tight tabular-nums text-gray-900">{totalRemaining} <small className="text-sm font-semibold text-gray-500">节</small></div>
            <div className="h-2 rounded-full bg-slate-200 mt-2.5 flex overflow-hidden" aria-hidden="true">
              <i className="block bg-blue-600" style={{ width: `${poolBarDenom > 0 ? Math.min(100, (Math.max(personalPool, 0) / poolBarDenom) * 100) : 0}%` }} />
              <b className="block bg-sky-400" style={{ width: `${poolBarDenom > 0 ? Math.min(100, (Math.max(orgPool ?? 0, 0) / poolBarDenom) * 100) : 0}%` }} />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[12.5px] text-gray-600">
              <span><i className="inline-block w-2 h-2 rounded-[3px] bg-blue-600 mr-1.5" />个人预付 <b className="text-gray-900 tabular-nums">{personalPool}</b>（总{personalTotal}·已用{student?.used_hours ?? 0}）</span>
              <span><i className="inline-block w-2 h-2 rounded-[3px] bg-sky-400 mr-1.5" />机构分配 <b className="text-gray-900 tabular-nums">{orgPool ?? '未知'}</b>（分配{student?.org_total_hours ?? 0}·已用{student?.org_used_hours ?? 0}）</span>
            </div>
          </div>
          <div className="p-4 sm:p-[18px] border-r border-slate-200">
            <div className="text-xs text-gray-500">上课次数</div>
            <div className="text-[30px] font-extrabold leading-tight tabular-nums text-gray-900">{classes.filter(c => c.status === 'completed').length}</div>
            <div className="text-[12.5px] text-gray-400 mt-1">累计完成</div>
          </div>
          <div className="p-4 sm:p-[18px] lg:border-r border-slate-200">
            <div className="text-xs text-gray-500">累计消费</div>
            <div className="text-[30px] font-extrabold leading-tight tabular-nums text-success-600">¥{totalSpent.toLocaleString()}</div>
            <div className="text-[12.5px] text-gray-400 mt-1">付款 {payments.length} 次</div>
          </div>
          <div className="col-span-2 lg:col-span-1 p-4 sm:p-[18px] border-t lg:border-t-0 border-slate-200">
            <div className="text-xs text-gray-500">绑定状态</div>
            <div className="text-xl font-extrabold leading-tight pt-1.5 text-gray-900">{bindingLabel}</div>
            <div className="text-[12.5px] text-gray-400 mt-1">{bindingLabel === '未绑定' ? '生成绑定码开通' : '账号绑定情况'}</div>
          </div>
        </div>

        {/* 学籍 / 家长 / 下节课 */}
        <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-5" aria-label="学员概览">
          <div>
            <h2 className="text-xs text-gray-400 font-bold tracking-wider mb-2">学籍</h2>
            {[
              ['学员ID', `#${student.id}`],
              ['机构', orgName],
              ['等级', student.grade || null],
              ['时区', student.timezone || null],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 py-[7px] border-b border-dashed border-slate-100 last:border-0 text-sm">
                <span className="text-gray-400 flex-none">{k}</span>
                {v ? <b className="font-semibold text-right break-words">{v}</b> : <b className="font-normal text-gray-300 text-right">— 未填写</b>}
              </div>
            ))}
          </div>
          <div>
            <h2 className="text-xs text-gray-400 font-bold tracking-wider mb-2">家长</h2>
            <div className="flex justify-between gap-3 py-[7px] border-b border-dashed border-slate-100 text-sm">
              <span className="text-gray-400 flex-none">联系电话</span>
              {student.phone
                ? <a href={`tel:${student.phone}`} className="font-semibold text-primary-600 underline text-right"><Phone size={13} className="inline mr-1" aria-hidden="true" />{student.phone}</a>
                : <b className="font-normal text-gray-300 text-right">— 未填写</b>}
            </div>
            <div className="flex justify-between gap-3 py-[7px] border-b border-dashed border-slate-100 text-sm">
              <span className="text-gray-400 flex-none">邮箱</span>
              {student.email
                ? <a href={`mailto:${student.email}`} className="font-semibold text-primary-600 underline text-right break-all"><Mail size={13} className="inline mr-1" aria-hidden="true" />{student.email}</a>
                : <b className="font-normal text-gray-300 text-right">— 未填写</b>}
            </div>
            {[
              ['家长电话', student.parent_phone ? 'tel' : null],
              ['家长关系', student.parent_relation || null],
              ['出生日期', student.birth_date ? String(student.birth_date).slice(0, 10) : null],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 py-[7px] border-b border-dashed border-slate-100 last:border-0 text-sm">
                <span className="text-gray-400 flex-none">{k}</span>
                {k === '家长电话' && v
                  ? <a href={`tel:${student.parent_phone}`} className="font-semibold text-primary-600 underline text-right">{student.parent_phone}</a>
                  : v ? <b className="font-semibold text-right break-words">{v}</b> : <b className="font-normal text-gray-300 text-right">— 未填写</b>}
              </div>
            ))}
          </div>
          <div>
            <div className="bg-gradient-to-br from-blue-50 to-cyan-50 border border-blue-100 rounded-2xl p-4">
              <h2 className="text-xs text-blue-600 font-bold tracking-wider">下节课</h2>
              {nextClass ? (
                <>
                  <div className="text-xl font-extrabold mt-1">{nextClass.date}{nextClass.start_time ? ` ${String(nextClass.start_time).slice(0, 5)}` : ''}</div>
                  {(nextClass.teacher_name || nextClass.teacher) && <div className="text-sm font-semibold text-blue-600">{nextClass.teacher_name || nextClass.teacher} 老师</div>}
                </>
              ) : (
                <div className="text-base font-semibold text-gray-400 mt-1">{sectionErrors.classes ? '加载失败' : '暂无排课'}</div>
              )}
            </div>
            <div className="mt-3.5 text-[13.5px] text-gray-500 break-words"><b className="text-gray-400 font-semibold mr-2">备注</b>{student.notes || '无'}</div>
          </div>
        </div>
      </Card>

      {/* 课后练习（学伴回流，只读） */}
      <CompanionPracticeCard studentId={student.id} />

      {/* 老师作业（学伴二期④：布置进 App，完成回流） */}
      <CompanionAssignmentsCard studentId={student.id} />

      {/* 标签页 */}
      <div className="flex gap-1 border-b border-gray-200 overflow-x-auto no-scrollbar">
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-5 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
              activeTab === tab.id 
                ? 'border-primary-500 text-primary-600' 
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 概览 */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <h3 className="font-bold text-gray-900">课时余额（双池互斥）</h3>
              {student && (
                <div className="flex gap-1">
                  {isAdmin && (student.org_id || student.organization_id) && (
                    <Button variant="ghost" size="sm" onClick={() => setShowOrgAllocModal(true)}>
                      <Plus className="w-4 h-4 mr-1" />
                      分配机构课时
                    </Button>
                  )}
                  {isAdmin && (
                  <Button variant="ghost" size="sm" onClick={() => setShowAdjustModal(true)}>
                    <Calculator className="w-4 h-4 mr-1" />
                    调整个人课时
                  </Button>
                  )}
                </div>
              )}
            </CardHeader>
            <div className="p-6">
              <div className="flex items-center gap-6 mb-6">
                <div className="w-24 h-24 rounded-full border-[6px] border-primary-100 flex flex-col items-center justify-center shrink-0">
                  <span className="text-3xl font-bold text-primary-600 leading-none">{totalRemaining}</span>
                  <span className="text-[10px] text-gray-500 mt-1 font-medium">双池剩余</span>
                </div>
                <div className="flex-1 space-y-3">
                  {packages.length > 0 ? packages.map(pkg => (
                    <div key={pkg.id} className="bg-gray-50 border border-gray-100 rounded-lg p-3">
                      <div className="flex justify-between items-center mb-2">
                        <span className="text-sm font-medium text-gray-700">{pkg.name || `套餐 #${pkg.id}`}</span>
                        <span className="text-xs font-bold text-primary-600 bg-primary-50 px-2 py-0.5 rounded">
                          {Math.round((parseFloat(pkg.remaining) || 0) * 100) / 100} / {Math.round((parseFloat(pkg.total) || 0) * 100) / 100} 节
                        </span>
                      </div>
                      <div className="w-full bg-gray-200 rounded-full h-1.5">
                        <div 
                          className="bg-primary-500 h-1.5 rounded-full" 
                          style={{ width: `${Math.min(100, Math.max(0, (pkg.remaining / pkg.total) * 100))}%` }}
                        ></div>
                      </div>
                    </div>
                  )) : (
                    <p className="text-sm text-gray-400">{sectionErrors.packages ? '加载失败（见上方提示，可重试）' : '暂无活跃课时包'}</p>
                  )}
                </div>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader className="flex items-center justify-between pb-3">
              <h3 className="font-bold text-gray-900 flex items-center gap-2">
                <Clock className="w-4 h-4 text-primary-600" />
                最近上课
              </h3>
              {canWrite && (
              <Button variant="ghost" size="sm" onClick={() => { setAddClassKey(newIdempotencyKey('class-record')); setShowClassModal(true); }}>
                <Plus className="w-4 h-4 mr-1" /> 添加
              </Button>
              )}
            </CardHeader>
            <div className="p-6 pt-0">
              {classes.length > 0 ? (
                <div className="divide-y divide-gray-100">
                  {classes.slice(0, 4).map(cls => {
                    const hasFeedback = hasFeedbackUnified(cls, assessments.some(a => String(a.class_id) === String(cls.id)));
                    const isTrialReport = cls.is_trial === 1 && assessments.some(a => parseInt(a.class_id) === parseInt(cls.id));
                    const teacher = cls.teacher_name || cls.teacher;
                    const progressText = cls.fb_lesson_level 
                      ? `${cls.fb_lesson_level} · Unit ${cls.fb_unit || '-'} L${cls.fb_lesson || '-'}` 
                      : (cls.subject || cls.course_name || '');
                    const previewText = cls.fb_teacher_message || cls.content || cls.notes;

                    return (
                      <div key={cls.id} className="py-3.5 first:pt-2 last:pb-0 flex items-start justify-between gap-3 group">
                        <div className="flex items-start gap-3.5 min-w-0">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                            isTrialReport ? 'bg-primary-50 text-primary-600 border border-primary-100' :
                            hasFeedback ? 'bg-primary-50 text-primary-600 border border-primary-100' : 
                            cls.status === 'completed' ? 'bg-success-50 text-success-600 border border-success-100' : 'bg-gray-100 text-gray-400'
                          }`}>
                            {isTrialReport ? <FileText className="w-5 h-5" /> : hasFeedback ? <MessageSquare className="w-5 h-5" /> : <Clock className="w-5 h-5" />}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap mb-0.5">
                              <span className="font-bold text-gray-900 text-sm">{cls.date}</span>
                              {cls.start_time && <span className="text-xs text-gray-400">{cls.start_time.substring(0, 5)}</span>}
                              <Badge variant={getStatusVariant(cls.status)} className="px-1.5 py-0 text-[10px]">{STATUS_LABELS[cls.status] || cls.status}</Badge>
                              {teacher && (
                                <span className="text-xs text-gray-600 font-medium bg-gray-100/90 px-2 py-0.5 rounded-md flex items-center gap-1">
                                  <User className="w-3 h-3 text-gray-400" /> {teacher}
                                </span>
                              )}
                            </div>
                            
                            {(progressText || previewText) && (
                              <div className="mt-1 flex flex-col gap-0.5">
                                {progressText && (
                                  <span className="text-xs font-semibold text-primary-700 flex items-center gap-1">
                                    <BookOpen className="w-3.5 h-3.5" /> {progressText}
                                  </span>
                                )}
                                {previewText && (
                                  <p className="text-xs text-gray-500 line-clamp-1 italic">
                                    "{previewText}"
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 self-center">
                          <span className="text-xs font-bold text-gray-600 bg-gray-50 px-2 py-1 rounded border border-gray-100">{cls.hours} 节</span>
                          {(hasFeedback || isTrialReport) ? (
                            <Button 
                              variant="outline" 
                              size="sm"
                              className={`h-7 text-xs px-2.5 shadow-none ${isTrialReport ? 'text-primary-600 border-primary-200 hover:bg-primary-50' : 'text-primary-600 border-primary-200 hover:bg-primary-50'}`}
                              onClick={() => isTrialReport
                                ? setShowAssessmentFeedback(assessments.find(a => parseInt(a.class_id) === parseInt(cls.id)))
                                : setShowFeedbackModal(cls)}
                            >
                              {isTrialReport ? '评估报告' : '查看反馈'}
                            </Button>
                          ) : (
                            <span className="text-[11px] text-gray-400 bg-gray-50 px-2 py-1 rounded">未填反馈</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-8 text-gray-400">
                  <Clock className="w-10 h-10 mx-auto mb-2 opacity-20" />
                  <p className="text-sm">{sectionErrors.classes ? '加载失败（见上方提示，可重试）' : '暂无上课记录'}</p>
                </div>
              )}
            </div>
          </Card>

          {/* 教材学习进度卡片 */}
          <Card className="lg:col-span-2">
            <CardHeader className="flex items-center justify-between pb-3">
              <h3 className="font-bold text-gray-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-primary-600" />
                教材学习进度
              </h3>
              <span className="text-xs text-gray-500">
                {textbookProgress.length > 0 ? `共在读 ${textbookProgress.length} 本教材` : '自动汇总上课进度'}
              </span>
            </CardHeader>
            <div className="p-6 pt-2">
              {textbookProgress.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {textbookProgress.map((tp, idx) => {
                    const totalUnits = Number(tp.total_units) > 0 ? Number(tp.total_units) : null;
                    const currentUnit = Number(tp.current_unit) > 0 ? Number(tp.current_unit) : null;
                    const percent = (totalUnits && currentUnit)
                      ? Math.min(100, Math.round((currentUnit / totalUnits) * 100)) : null;
                    return (
                      <div key={idx} className="bg-gradient-to-br from-blue-50/50 to-indigo-50/30 border border-blue-100/80 rounded-xl p-4 shadow-2xs">
                        <div className="flex items-start justify-between gap-2 mb-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-gray-900 text-base">{tp.textbook_name || tp.textbook_code}</span>
                              <Badge variant="primary" className="text-[10px] px-1.5 py-0">{tp.level || tp.textbook_code}</Badge>
                            </div>
                            {tp.series && <p className="text-xs text-gray-500 mt-0.5">{tp.series}</p>}
                          </div>
                          <div className="text-right">
                            <span className="text-xs font-bold text-primary-700 bg-white/90 border border-blue-200/60 px-2.5 py-0.5 rounded-full shadow-2xs">
                              Unit {currentUnit ?? '未知'} / {totalUnits ?? '未知'}
                            </span>
                          </div>
                        </div>

                        {/* 进度条 */}
                        <div className="space-y-1.5 mb-3">
                          <div className="flex justify-between text-xs text-gray-500 font-medium">
                            <span>学习进度</span>
                            <span className="font-bold text-primary-600">{percent !== null ? `${percent}%` : '进度数据不完整'}</span>
                          </div>
                          <div className="w-full bg-gray-200/80 rounded-full h-2 overflow-hidden">
                            <div 
                              className="bg-gradient-to-r from-primary-500 to-indigo-500 h-2 rounded-full transition-all duration-500" 
                              style={{ width: `${percent ?? 0}%` }}
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs text-gray-500 pt-2 border-t border-blue-100/50">
                          <span>累计完成课时：<strong className="text-gray-800">{tp.total_classes_done || 0} 节</strong></span>
                          {tp.updated_at && <span className="text-[11px] text-gray-400">更新: {tp.updated_at.substring(0, 10)}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-6 text-gray-400 bg-gray-50/50 rounded-lg border border-dashed border-gray-200">
                  <BookOpen className="w-8 h-8 mx-auto mb-1.5 opacity-20" />
                  <p className="text-xs">{sectionErrors.textbookProgress ? '加载失败（见上方提示，可重试）' : '暂无教材学习记录（上课反馈中填写教材代号后将自动同步）'}</p>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* 上课记录 */}
      {activeTab === 'classes' && (
        <Card>
          <CardHeader className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-gray-900 flex items-center gap-2">
                <Calendar className="w-5 h-5 text-primary-600" />
                上课记录与教学反馈
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">记录每堂课的消课详情、教学进度、教师反馈与作业布置</p>
            </div>
            {canWrite && (
            <Button onClick={() => { setAddClassKey(newIdempotencyKey('class-record')); setShowClassModal(true); }}>
              <Plus className="w-4 h-4 mr-1.5" /> 记录上课
            </Button>
            )}
          </CardHeader>
          <div className="p-0">
            {classes.length > 0 ? (
              <>
                <div className="overflow-x-auto">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-gray-50/80 border-b border-gray-100 text-gray-500 font-medium">
                    <tr>
                      <th className="px-6 py-4">上课时间</th>
                      <th className="px-6 py-4">课程 / 进度</th>
                      <th className="px-6 py-4">授课老师</th>
                      <th className="px-6 py-4">消耗课时</th>
                      <th className="px-6 py-4">状态</th>
                      <th className="px-6 py-4">课堂反馈与评价</th>
                      <th className="px-6 py-4 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {paginatedClasses.map(cls => {
                      const hasFeedback = hasFeedbackUnified(cls, assessments.some(a => String(a.class_id) === String(cls.id)));
                      const isTrialReport = cls.is_trial === 1 && assessments.some(a => parseInt(a.class_id) === parseInt(cls.id));
                      const teacher = cls.teacher_name || cls.teacher;
                      const progressText = cls.fb_lesson_level 
                        ? `${cls.fb_lesson_level} · Unit ${cls.fb_unit || '-'} L${cls.fb_lesson || '-'}` 
                        : (cls.subject || cls.course_name || '-');
                      const feedbackPreview = cls.fb_teacher_message || cls.content || cls.fb_homework || cls.notes;

                      return (
                        <tr key={cls.id} className="hover:bg-gray-50/70 transition-colors">
                          {/* 上课时间 */}
                          <td className="px-6 py-4">
                            <div className="font-semibold text-gray-900">{cls.date}</div>
                            {cls.start_time && (
                              <div className="text-xs text-gray-400 mt-0.5 flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {cls.start_time.substring(0, 5)}{cls.end_time ? ` - ${cls.end_time.substring(0, 5)}` : ''}
                              </div>
                            )}
                          </td>

                          {/* 课程 / 进度 */}
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-1.5 font-medium text-gray-800">
                              <BookOpen className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                              <span>{progressText}</span>
                            </div>
                            {cls.package_name && (
                              <div className="text-[11px] text-gray-400 mt-0.5">{cls.package_name}</div>
                            )}
                          </td>

                          {/* 授课老师 */}
                          <td className="px-6 py-4">
                            {teacher ? (
                              <div className="flex items-center gap-2">
                                <div className="w-6 h-6 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center font-bold text-xs">
                                  {teacher.charAt(0)}
                                </div>
                                <span className="font-medium text-gray-700">{teacher}</span>
                              </div>
                            ) : (
                              <span className="text-gray-400">-</span>
                            )}
                          </td>

                          {/* 消耗课时 */}
                          <td className="px-6 py-4 font-semibold text-gray-700">
                            {cls.hours} 节
                          </td>

                          {/* 状态 */}
                          <td className="px-6 py-4">
                            <Badge variant={getStatusVariant(cls.status)}>{STATUS_LABELS[cls.status] || cls.status}</Badge>
                          </td>

                          {/* 课堂反馈与评价 */}
                          <td className="px-6 py-4 whitespace-normal max-w-xs">
                            {isTrialReport ? (
                              <Button 
                                variant="outline" 
                                size="sm" 
                                className="h-7 text-xs px-2.5 border-primary-200 text-primary-700 bg-primary-50 hover:bg-primary-100 flex items-center gap-1.5"
                                onClick={() => setShowAssessmentFeedback(assessments.find(a => parseInt(a.class_id) === parseInt(cls.id)))}
                              >
                                <FileText className="w-3.5 h-3.5" />
                                查看体验课评估报告
                              </Button>
                            ) : hasFeedback ? (
                              <div className="flex items-center gap-3">
                                {feedbackPreview ? (
                                  <div className="text-xs text-gray-600 line-clamp-1 max-w-[200px]" title={feedbackPreview}>
                                    {feedbackPreview}
                                  </div>
                                ) : (
                                  <span className="text-xs text-emerald-600 font-medium">已录入课堂反馈</span>
                                )}
                                <Button 
                                  variant="outline" 
                                  size="sm" 
                                  className="h-7 text-xs px-2 shrink-0 border-primary-200 text-primary-700 hover:bg-primary-50"
                                  onClick={() => setShowFeedbackModal(cls)}
                                >
                                  查看反馈
                                </Button>
                              </div>
                            ) : (
                              <span className="text-xs text-gray-400 bg-gray-50 px-2 py-1 rounded border border-gray-100">
                                {cls.notes ? `备注: ${cls.notes}` : '后台消课 / 暂无反馈'}
                              </span>
                            )}
                          </td>

                          {/* 操作 */}
                          <td className="px-6 py-4 text-right">
                            {isAdmin && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleDeleteClass(cls)}
                              className="text-gray-400 hover:text-danger-600 px-2 hover:bg-danger-50"
                              title="删除记录"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* 分页控制 */}
              {totalClassPages > 1 && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-6 py-3.5 border-t border-gray-100 bg-gray-50/50">
                  <div className="text-xs text-gray-500">
                    显示第 <span className="font-medium text-gray-700">{startClassIdx + 1}</span> - <span className="font-medium text-gray-700">{endClassIdx}</span> 条，共 <span className="font-medium text-gray-700">{classes.length}</span> 节课（每页 20 条）
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setClassPage(p => Math.max(1, p - 1))}
                      disabled={currentClassPage <= 1}
                      className="h-8 px-2.5 text-xs text-gray-600 border-gray-200 hover:bg-white disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5 mr-1" /> 上一页
                    </Button>
                    <span className="px-2 text-xs font-medium text-gray-600 min-w-[70px] text-center">
                      第 {currentClassPage} / {totalClassPages} 页
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setClassPage(p => Math.min(totalClassPages, p + 1))}
                      disabled={currentClassPage >= totalClassPages}
                      className="h-8 px-2.5 text-xs text-gray-600 border-gray-200 hover:bg-white disabled:opacity-40"
                    >
                      下一页 <ChevronRight className="w-3.5 h-3.5 ml-1" />
                    </Button>
                  </div>
                </div>
              )}
              </>
            ) : (
              <div className="text-center py-16 text-gray-400">
                <Clock className="w-12 h-12 mx-auto mb-3 opacity-20" />
                <p>{sectionErrors.classes ? '加载失败（见上方提示，可重试）' : '暂无上课记录'}</p>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* 付款记录 */}
      {activeTab === 'payments' && (
        <Card>
          <CardHeader>
            <h3 className="font-bold text-gray-900">付款记录</h3>
          </CardHeader>
          <div className="p-0">
            {payments.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-gray-50 border-b border-gray-100 text-gray-500">
                    <tr>
                      <th className="px-6 py-4 font-medium">付款日期</th>
                      <th className="px-6 py-4 font-medium">支付方式</th>
                      <th className="px-6 py-4 font-medium">购买课时</th>
                      <th className="px-6 py-4 font-medium">说明</th>
                      <th className="px-6 py-4 font-medium text-right">金额</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {payments.map(payment => (
                      <tr key={payment.id} className="hover:bg-gray-50/50">
                        <td className="px-6 py-4 font-medium text-gray-900">{payment.date}</td>
                        <td className="px-6 py-4 text-gray-600">{payment.payment_method || payment.method || '未记录'}</td>
                        <td className="px-6 py-4 text-gray-600">{(payment.hours || payment.class_count) ? `${payment.hours || payment.class_count} 节` : '未记录'}</td>
                        <td className="px-6 py-4 text-gray-500">{payment.description || '-'}</td>
                        <td className="px-6 py-4 text-right font-bold text-success-600">
                          +{payment.amount?.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-center py-16 text-gray-400">
                <CreditCard className="w-12 h-12 mx-auto mb-3 opacity-20" />
                <p>{sectionErrors.payments ? '加载失败（见上方提示，可重试）' : '暂无付款记录'}</p>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* 课时变动 */}
      {activeTab === 'hour-changes' && (
        <Card>
          <CardHeader>
            <h3 className="font-bold text-gray-900">课时变动流水</h3>
          </CardHeader>
          <div className="p-0">
            {hourChanges.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-gray-50 border-b border-gray-100 text-gray-500">
                    <tr>
                      <th className="px-6 py-4 font-medium">时间</th>
                      <th className="px-6 py-4 font-medium">类型</th>
                      <th className="px-6 py-4 font-medium">说明</th>
                      <th className="px-6 py-4 font-medium text-right">变动额</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {hourChanges.map(hc => (
                      <tr key={hc.id} className="hover:bg-gray-50/50">
                        <td className="px-6 py-4 text-gray-500">{hc.created_at || '-'}</td>
                        <td className="px-6 py-4">
                          <Badge variant={hc.type === 'payment' || hc.type === 'org_allocate' ? 'success' : hc.type === 'class' || hc.type === 'org_class' ? 'danger' : 'warning'}>
                            {hc.type === 'payment' && '个人充值'}
                            {hc.type === 'class' && '上课消耗（个人）'}
                            {hc.type === 'adjust' && '手动调整'}
                            {hc.type === 'org_allocate' && '机构分配'}
                            {hc.type === 'org_class' && '上课消耗（机构）'}
                            {!['payment', 'class', 'adjust', 'org_allocate', 'org_class'].includes(hc.type) && `未知类型（${hc.type || '未填写'}）`}
                          </Badge>
                        </td>
                        <td className="px-6 py-4 text-gray-700">{hc.description || hc.detail_text || '-'}</td>
                        <td className={`px-6 py-4 text-right font-bold ${hc.amount > 0 ? 'text-success-600' : 'text-danger-600'}`}>
                          {hc.amount > 0 ? '+' : ''}{hc.amount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-center py-16 text-gray-400">
                <FileCheck className="w-12 h-12 mx-auto mb-3 opacity-20" />
                <p>{sectionErrors.hourChanges ? '加载失败（见上方提示，可重试）' : '暂无课时变动记录'}</p>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* 报告与评估 */}
      {activeTab === 'assessments' && (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex-col items-start gap-1 pb-5">
              <div className="flex items-center justify-between w-full">
                <h3 className="font-bold text-gray-900 flex items-center gap-2">
                  <FileSignature className="w-5 h-5 text-purple-600" />
                  阶段性成长报告
                </h3>
                <Badge variant="primary" className="bg-purple-100 text-purple-700">共 {progressReports.length} 份</Badge>
              </div>
              <p className="text-xs text-gray-500">系统在学生完成第 8、30、60、100 节课或晋级升阶时自动生成的阶段能力综合评估</p>
            </CardHeader>
            <div className="p-6 pt-0">
              {progressReports.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {progressReports.map(pr => {
                    const typeMap = {
                      milestone_8: { label: '🥉 8课时适应期', color: 'bg-amber-100 text-amber-800' },
                      milestone_30: { label: '🥈 30课时进阶期', color: 'bg-blue-100 text-blue-800' },
                      milestone_60: { label: '🥇 60课时大纲总结', color: 'bg-emerald-100 text-emerald-800' },
                      milestone_100: { label: '💎 100课时百课荣耀', color: 'bg-purple-100 text-purple-800' },
                      level_up: { label: '🚀 等级跃迁报告', color: 'bg-indigo-100 text-indigo-800' }
                    };
                    const badge = typeMap[pr.report_type] || { label: pr.report_type || '阶段评估', color: 'bg-gray-100 text-gray-800' };

                    return (
                      <div key={pr.id} className="border border-gray-100 rounded-xl p-5 hover:border-purple-200 hover:shadow-md transition-all bg-white cursor-pointer" onClick={() => setShowProgressReportModal(pr)}>
                        <div className="flex items-start justify-between mb-3">
                          <div className="flex flex-col gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`text-xs px-2.5 py-1 rounded-md font-bold w-fit ${badge.color}`}>
                                {badge.label}
                              </span>
                              {pr.badge_name && (
                                <span className="text-[11px] px-2 py-0.5 rounded-full font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                  {pr.badge_name}
                                </span>
                              )}
                            </div>
                            <span className="text-sm text-gray-500 flex items-center gap-2">
                              <Calendar className="w-3.5 h-3.5" /> {pr.created_at ? pr.created_at.substring(0,10) : ''}
                            </span>
                          </div>
                          <Button variant="ghost" size="sm" className="text-purple-600 hover:text-purple-700 bg-purple-50">
                            查看
                          </Button>
                        </div>
                        {(pr.total_lessons_completed > 0 || pr.vocabulary_count > 0) && (
                          <div className="flex items-center gap-3 text-xs text-gray-500 mb-2">
                            {pr.total_lessons_completed > 0 && <span>📚 {pr.total_lessons_completed} 课时</span>}
                            {pr.vocabulary_count > 0 && <span>🔤 {pr.vocabulary_count}+ 词</span>}
                          </div>
                        )}
                        {(pr.from_level || pr.to_level) && (
                          <div className="mt-3 inline-flex items-center gap-2 bg-purple-50 text-purple-700 text-xs px-3 py-1.5 rounded-lg font-medium border border-purple-100">
                            🎓 级别晋升：<span>{pr.from_level || '入学'}</span> <ArrowLeft size={12} className="rotate-180" /> <span className="font-bold text-purple-900">{pr.to_level}</span>
                          </div>
                        )}
                        {pr.summary && (
                          <p className="mt-3 text-sm text-gray-600 line-clamp-2">{pr.summary}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-12 text-gray-400 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                  <FileSignature className="w-10 h-10 mx-auto mb-3 opacity-30 text-purple-500" />
                  <p className="text-sm">{sectionErrors.progressReports ? '加载失败（见上方提示，可重试）' : '暂无阶段性成长报告 (完成对应课时后自动生成)'}</p>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader className="flex-col items-start gap-1 pb-5">
              <div className="flex items-center justify-between w-full">
                <h3 className="font-bold text-gray-900 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-primary-500" />
                  体验课评估报告
                </h3>
                <Badge variant="warning" className="bg-primary-100 text-primary-700">共 {assessments.length} 份</Badge>
              </div>
            </CardHeader>
            <div className="p-6 pt-0">
              {assessments.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {assessments.map(a => (
                    <div key={a.id} className="border border-gray-100 rounded-xl p-5 hover:border-primary-200 hover:shadow-md transition-all bg-white cursor-pointer group" onClick={() => setShowAssessmentFeedback(a)}>
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex flex-col gap-1.5">
                          {a.is_trial === 1 && <span className="text-xs px-2.5 py-0.5 rounded-md font-bold w-fit bg-primary-100 text-primary-800">🎁 体验课评估</span>}
                          <span className="text-sm text-gray-500 flex items-center gap-2">
                            <Calendar className="w-3.5 h-3.5 text-gray-400" /> {a.class_date} {(a.start_time||'').substring(0,5)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button 
                            variant="ghost" 
                            size="sm" 
                            className="text-primary-600 hover:text-primary-700 bg-primary-50/80 hover:bg-primary-100 text-xs h-7 px-2"
                            onClick={(e) => { e.stopPropagation(); openAssessmentReport(a); }}
                          >
                            PDF
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="sm" 
                            className="text-primary-600 hover:text-primary-700 bg-primary-50/80 hover:bg-primary-100 text-xs h-7 px-2"
                          >
                            查看详情
                          </Button>
                        </div>
                      </div>
                      <div className="text-sm text-gray-600 mb-2">教师：{a.teacher_name || '-'} · {a.subject || '未填写'}</div>
                      {a.recommended_level && (
                        <div className="inline-flex items-center gap-1.5 bg-blue-50 text-blue-700 text-xs px-2.5 py-1 rounded-md border border-blue-100 font-medium">
                          🎓 建议级别: {a.recommended_level}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-12 text-gray-400 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                  <FileText className="w-10 h-10 mx-auto mb-3 opacity-30 text-primary-500" />
                  <p className="text-sm">{sectionErrors.assessments ? '加载失败（见上方提示，可重试）' : '暂无体验课评估报告'}</p>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* --- Modals --- */}
      
      {/* 记录上课 */}
      {showClassModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <Card role="dialog" aria-modal="true" aria-label="补录上课" className="w-full max-w-md shadow-2xl border-0 overflow-hidden max-h-[90vh] overflow-y-auto">
            <CardHeader className="flex items-center justify-between border-b border-gray-100 bg-white">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Plus className="w-5 h-5 text-primary-600" />
                记录上课
              </h2>
              <Button variant="ghost" size="sm" aria-label="关闭补录弹窗" onClick={() => { setShowClassModal(false); setClassConfirm(null); }} className="w-11 h-11 p-0 rounded-full">
                <X className="w-5 h-5 text-gray-400" />
              </Button>
            </CardHeader>
            <form onSubmit={handleAddClass}>
              <div className="p-5 space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">上课日期 *</label>
                  <input
                    type="date" required value={classForm.date} onChange={(e) => { setClassForm({ ...classForm, date: e.target.value }); setClassConfirm(null); }}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">授课教师 *</label>
                  <select
                    required value={classForm.teacherId}
                    onChange={(e) => { setClassForm({ ...classForm, teacherId: e.target.value }); setClassConfirm(null); }}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                  >
                    <option value="">选择授课老师</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">开始时间 *</label>
                  <input
                    type="time" required value={classForm.startTime}
                    onChange={(e) => setClassForm({ ...classForm, startTime: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">消耗课时 *</label>
                  <input aria-label="消耗课时"
                    type="number" required min="0.01" step="0.01" value={classForm.hours} onChange={(e) => { setClassForm({ ...classForm, hours: e.target.value }); setClassConfirm(null); }}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">课时来源</label>
                  <select value={classForm.hourSource}
                    onChange={(e) => { setClassForm({ ...classForm, hourSource: e.target.value }); setClassConfirm(null); }}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white">
                    <option value="">自动（有机构分配余额走机构后付，否则个人预付）</option>
                    <option value="personal" disabled={role === 'org'}>个人预付（扣个人池，不进机构结算）{role === 'org' ? '— 机构账号不可用' : ''}</option>
                    <option value="org">机构分配（扣机构池，进机构结算）</option>
                  </select>
                  {role === 'org' && <p className="mt-1 text-xs text-gray-500">机构账号只能扣机构池，动个人池将被后端拒绝（403）。</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">备注</label>
                  <input
                    type="text" value={classForm.notes} onChange={(e) => setClassForm({ ...classForm, notes: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="如：口语课、阅读课"
                  />
                </div>
              </div>
              {classConfirm && (
                <div role="alert" className="mx-5 mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 space-y-2">
                  <p>确认补录：{classForm.date} {classForm.startTime} · {classConfirm.teacherName} · 扣{classConfirm.useOrg ? '机构池' : '个人池'} {classConfirm.hours} 节（剩余 {classConfirm.remaining} → {Math.round((classConfirm.remaining - classConfirm.hours) * 100) / 100} 节），记为已完成。</p>
                  {classConfirm.future && (
                    <label className="flex items-start gap-2 font-medium">
                      <input type="checkbox" checked={classConfirm.futureAck} className="mt-1"
                        onChange={(e) => setClassConfirm({ ...classConfirm, futureAck: e.target.checked })} />
                      这是未来日期，确认仍要补录并立即扣时
                    </label>
                  )}
                </div>
              )}
              <div className="flex gap-3 p-4 border-t border-gray-100 bg-gray-50 justify-end">
                <Button variant="outline" type="button" onClick={() => { setShowClassModal(false); setClassConfirm(null); }}>取消</Button>
                <Button type="submit" disabled={addingClass || (classConfirm?.future && !classConfirm.futureAck)}>
                  {addingClass ? '提交中…' : classConfirm ? '确认补录并扣时' : '核对影响'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* 反馈详情 */}
      {showFeedbackModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <Card className="w-full max-w-xl shadow-2xl border-0 overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
            <CardHeader className="shrink-0 flex items-center justify-between border-b border-gray-100 bg-white">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-primary-600" />
                上课反馈详情
              </h2>
              <Button variant="ghost" size="sm" onClick={() => setShowFeedbackModal(null)} className="w-8 h-8 p-0 rounded-full">
                <X className="w-5 h-5 text-gray-400" />
              </Button>
            </CardHeader>

            <div className="p-6 overflow-y-auto space-y-4">
              {/* 基本信息条 */}
              <div className="bg-gray-50 rounded-xl p-4 border border-gray-100">
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div><span className="text-gray-500">学生：</span><span className="font-semibold text-gray-800">{student.name}</span></div>
                  <div><span className="text-gray-500">老师：</span><span className="font-semibold text-gray-800">{showFeedbackModal.teacher_name || showFeedbackModal.teacher || '-'}</span></div>
                  <div><span className="text-gray-500">日期：</span><span className="font-medium text-gray-800">{showFeedbackModal.date} {showFeedbackModal.start_time ? showFeedbackModal.start_time.substring(0, 5) : ''}</span></div>
                  <div className="flex items-center gap-2">
                    <span className="text-gray-500">课时：</span>
                    <span className="font-semibold text-gray-800">{showFeedbackModal.hours} 节</span>
                    <Badge variant={getStatusVariant(showFeedbackModal.status)} className="ml-1">{STATUS_LABELS[showFeedbackModal.status] || showFeedbackModal.status}</Badge>
                  </div>
                </div>
              </div>

              {/* 📅 教材与单元进度 */}
              {(showFeedbackModal.fb_lesson_level || showFeedbackModal.fb_unit || showFeedbackModal.fb_lesson || showFeedbackModal.subject) && (
                <div className="border border-blue-100 rounded-xl p-4 bg-blue-50/40">
                  <div className="font-bold text-blue-900 text-sm mb-1.5 flex items-center gap-1.5">
                    <BookOpen className="w-4 h-4 text-blue-600" />
                    课程与教材进度
                  </div>
                  <div className="text-sm text-blue-800 font-medium">
                    {showFeedbackModal.fb_lesson_level && <span>课程级别：{showFeedbackModal.fb_lesson_level} · </span>}
                    {(showFeedbackModal.fb_unit || showFeedbackModal.fb_lesson) ? (
                      <span>Unit {showFeedbackModal.fb_unit || '-'} / Lesson {showFeedbackModal.fb_lesson || '-'}</span>
                    ) : (
                      <span>{showFeedbackModal.subject || '科目未填写'}</span>
                    )}
                  </div>
                </div>
              )}

              {/* 📚 今日学习重点 */}
              {(showFeedbackModal.fb_vocab || showFeedbackModal.fb_patterns || showFeedbackModal.fb_grammar) && (
                <div className="border border-gray-100 rounded-xl p-4 bg-white shadow-xs space-y-2.5">
                  <div className="font-bold text-gray-800 text-sm flex items-center gap-1.5">
                    <span>📚 今日学习重点</span>
                  </div>
                  {showFeedbackModal.fb_vocab && (
                    <div className="text-sm text-gray-700 bg-amber-50/50 p-2.5 rounded-lg border border-amber-100/60">
                      <b className="text-amber-800">核心词汇：</b>{showFeedbackModal.fb_vocab}
                    </div>
                  )}
                  {showFeedbackModal.fb_patterns && (
                    <div className="text-sm text-gray-700 bg-emerald-50/50 p-2.5 rounded-lg border border-emerald-100/60">
                      <b className="text-emerald-800">重点句型：</b>{showFeedbackModal.fb_patterns}
                    </div>
                  )}
                  {showFeedbackModal.fb_grammar && (
                    <div className="text-sm text-gray-700 bg-indigo-50/50 p-2.5 rounded-lg border border-indigo-100/60">
                      <b className="text-indigo-800">语法要点：</b>{showFeedbackModal.fb_grammar}
                    </div>
                  )}
                </div>
              )}

              {/* 🗣️ 发音纠正 */}
              {(() => {
                let errors = [];
                try { errors = typeof showFeedbackModal.fb_pronunciation_errors === 'string' ? JSON.parse(showFeedbackModal.fb_pronunciation_errors) : (showFeedbackModal.fb_pronunciation_errors || []); } catch { errors = []; }
                if (!Array.isArray(errors) || !errors.length) return null;
                return (
                  <div className="border border-gray-100 rounded-xl p-4 bg-white shadow-xs">
                    <div className="font-bold text-gray-800 text-sm mb-2 flex items-center gap-1.5">
                      <span>🗣️ 发音纠正</span>
                    </div>
                    <div className="space-y-1.5">
                      {errors.map((e, i) => (
                        <div key={i} className="flex items-center gap-2 py-1 px-2.5 bg-rose-50/50 rounded-lg text-sm border border-rose-100/50">
                          <span className="text-rose-600 font-medium">✗ {e.wrong}</span>
                          <span className="text-gray-400">→</span>
                          <span className="text-emerald-600 font-bold">✓ {e.right}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* 📝 语法纠正 */}
              {(() => {
                let errors = [];
                try { errors = typeof showFeedbackModal.fb_grammar_errors === 'string' ? JSON.parse(showFeedbackModal.fb_grammar_errors) : (showFeedbackModal.fb_grammar_errors || []); } catch { errors = []; }
                if (!Array.isArray(errors) || !errors.length) return null;
                return (
                  <div className="border border-gray-100 rounded-xl p-4 bg-white shadow-xs">
                    <div className="font-bold text-gray-800 text-sm mb-2 flex items-center gap-1.5">
                      <span>📝 语法纠正</span>
                    </div>
                    <div className="space-y-1.5">
                      {errors.map((e, i) => (
                        <div key={i} className="py-1.5 px-2.5 bg-rose-50/50 rounded-lg text-sm border border-rose-100/50">
                          <div className="text-rose-600">✗ {e.wrong}</div>
                          <div className="text-emerald-600 font-bold mt-0.5">✓ {e.right}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* ⭐ 五维评分（与 Classes/家长端同口径，未评显未评级） */}
              {hasAnyScore(showFeedbackModal) && (
                <div className="border border-gray-100 rounded-xl p-4 bg-white">
                  <div className="font-bold text-gray-800 text-sm mb-2">⭐ 五维评分</div>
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

              {/* 📋 课后总结 / 老师评语 */}
              {(showFeedbackModal.fb_teacher_message || showFeedbackModal.feedback || showFeedbackModal.fb_homework || showFeedbackModal.fb_next_preview) && (
                <div className="border border-purple-100 rounded-xl p-4 bg-purple-50/50 space-y-3">
                  <div className="font-bold text-purple-900 text-sm flex items-center gap-1.5">
                    <span>📋 课后总结与评价</span>
                  </div>
                  {(showFeedbackModal.fb_teacher_message || showFeedbackModal.feedback) && (
                    <div>
                      <span className="text-xs font-semibold text-purple-800">💌 老师反馈寄语：</span>
                      <div className="text-sm text-gray-800 whitespace-pre-wrap mt-1 bg-white p-3 rounded-lg border border-purple-100/70 leading-relaxed shadow-2xs">
                        {showFeedbackModal.fb_teacher_message || showFeedbackModal.feedback}
                      </div>
                    </div>
                  )}
                  {showFeedbackModal.fb_homework && (
                    <div>
                      <span className="text-xs font-semibold text-purple-800">📝 课后作业布置：</span>
                      <div className="text-sm text-gray-800 whitespace-pre-wrap mt-1 bg-white p-3 rounded-lg border border-purple-100/70 leading-relaxed shadow-2xs">
                        {showFeedbackModal.fb_homework}
                      </div>
                    </div>
                  )}
                  {showFeedbackModal.fb_next_preview && (
                    <div>
                      <span className="text-xs font-semibold text-purple-800">🎯 下节课预告：</span>
                      <div className="text-sm text-gray-800 whitespace-pre-wrap mt-1 bg-white p-3 rounded-lg border border-purple-100/70 leading-relaxed shadow-2xs">
                        {showFeedbackModal.fb_next_preview}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 📹 课堂录播回放 */}
              {showFeedbackModal.fb_recording_r2_key || showFeedbackModal.fb_recording_status === 'ready' ? (
                <div className="border border-blue-200 rounded-xl p-4 bg-blue-50/60 flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <div className="font-bold text-blue-900 text-sm flex items-center gap-1.5 mb-0.5">
                      <span>📹 课堂录播回放 (私有高清)</span>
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
                  <div className="border border-blue-200 rounded-xl p-4 bg-blue-50/60 space-y-2">
                    <div className="font-bold text-blue-900 text-sm flex items-center justify-between">
                      <span className="flex items-center gap-1.5">📹 课堂录播回放</span>
                      {showFeedbackModal.fb_recording_status === 'pending' && (
                        <span className="text-[11px] px-2 py-0.5 bg-yellow-100 text-yellow-800 font-medium rounded-full">⏳ 自动转存中</span>
                      )}
                      {url && (
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all"
                        >
                          ▶️ 点击观看回放
                        </a>
                      )}
                    </div>
                    <div className="text-xs text-gray-700 whitespace-pre-wrap bg-white p-3 rounded-lg border border-blue-100/80 leading-relaxed">
                      {showFeedbackModal.fb_recording}
                    </div>
                  </div>
                );
              })() : null}

              {/* 旧格式兼容：content/homework/notes */}
              {(showFeedbackModal.content || showFeedbackModal.homework || showFeedbackModal.notes) && !showFeedbackModal.fb_teacher_message && !showFeedbackModal.fb_vocab && (
                <div className="space-y-3">
                  {showFeedbackModal.content && (
                    <div>
                      <h3 className="text-sm font-bold text-gray-700 mb-1.5 flex items-center gap-1.5"><FileText className="w-4 h-4" /> 上课内容</h3>
                      <div className="bg-blue-50/50 rounded-xl p-4 text-sm text-gray-700 whitespace-pre-wrap leading-relaxed border border-blue-100">
                        {showFeedbackModal.content}
                      </div>
                    </div>
                  )}
                  {showFeedbackModal.homework && (
                    <div>
                      <h3 className="text-sm font-bold text-gray-700 mb-1.5 flex items-center gap-1.5"><Edit className="w-4 h-4" /> 作业布置</h3>
                      <div className="bg-primary-50/50 rounded-xl p-4 text-sm text-gray-700 whitespace-pre-wrap leading-relaxed border border-primary-100">
                        {showFeedbackModal.homework}
                      </div>
                    </div>
                  )}
                  {showFeedbackModal.notes && (
                    <div>
                      <h3 className="text-sm font-bold text-gray-700 mb-1.5">系统备注</h3>
                      <div className="bg-gray-50 rounded-xl p-4 text-sm text-gray-600 whitespace-pre-wrap leading-relaxed border border-gray-200">
                        {showFeedbackModal.notes}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end p-4 border-t border-gray-100 bg-gray-50 shrink-0">
              <Button variant="outline" onClick={() => setShowFeedbackModal(null)}>关闭</Button>
            </div>
          </Card>
        </div>
      )}

      {/* 阶段性成长报告详情 */}
      {showProgressReportModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <Card className="w-full max-w-2xl shadow-2xl border-0 overflow-hidden flex flex-col max-h-[90vh]">
            <CardHeader className="shrink-0 flex items-center justify-between border-b border-gray-100 bg-white p-5">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-3">
                  <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                    <FileSignature className="w-6 h-6 text-purple-600" />
                    阶段性成长评估
                  </h2>
                </div>
                <div className="text-xs text-gray-400 mt-1">报告生成时间：{showProgressReportModal.created_at || '-'}</div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setShowProgressReportModal(null)} className="w-8 h-8 p-0 rounded-full bg-gray-100">
                <X className="w-5 h-5 text-gray-500" />
              </Button>
            </CardHeader>
            
            <div className="overflow-y-auto p-5">
              <div className="bg-purple-50/50 rounded-xl p-4 mb-6 border border-purple-100 text-sm space-y-3">
                <div className="grid grid-cols-2 gap-4">
                  <div><span className="text-gray-500">学生：</span><span className="font-semibold text-gray-800">{student.name}</span></div>
                  <div><span className="text-gray-500">教师：</span><span className="font-semibold text-gray-800">{showProgressReportModal.teacher_name || '-'}</span></div>
                  {showProgressReportModal.badge_name && (
                    <div><span className="text-gray-500">荣誉勋章：</span><span className="font-bold text-amber-700">{showProgressReportModal.badge_name}</span></div>
                  )}
                  {showProgressReportModal.total_lessons_completed > 0 && (
                    <div><span className="text-gray-500">完成课时：</span><span className="font-semibold text-gray-800">{showProgressReportModal.total_lessons_completed} 课时</span></div>
                  )}
                  {showProgressReportModal.vocabulary_count > 0 && (
                    <div><span className="text-gray-500">累计词汇：</span><span className="font-semibold text-gray-800">{showProgressReportModal.vocabulary_count}+ 词</span></div>
                  )}
                </div>
                {(showProgressReportModal.from_level || showProgressReportModal.to_level) && (
                  <div className="flex items-center gap-2 font-medium text-purple-700 bg-white p-2.5 rounded-lg border border-purple-100 shadow-sm">
                    🎓 能力级别跃迁：<span>{showProgressReportModal.from_level || '入学'}</span> <ArrowLeft size={14} className="rotate-180" /> <span className="font-bold text-purple-900">{showProgressReportModal.to_level}</span>
                  </div>
                )}
              </div>

              {/* 4 Dimensional Ratings */}
              {(showProgressReportModal.score_listening || showProgressReportModal.score_speaking || showProgressReportModal.score_interaction || showProgressReportModal.score_pronunciation) && (
                <div className="border border-purple-100 rounded-xl p-4 bg-purple-50/30 mb-5">
                  <h4 className="font-bold text-purple-900 text-sm mb-3">⭐ 核心能力维度评级</h4>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="bg-white p-2.5 rounded-lg border border-purple-100 flex items-center justify-between">
                      <span className="text-gray-600 text-xs">🎧 听力理解</span>
                      <span className="text-amber-500 font-bold text-sm tracking-wider">
                        {showProgressReportModal.score_listening == null ? '未评级' : '★'.repeat(Math.max(0, Math.min(5, Math.round(showProgressReportModal.score_listening)))) + '☆'.repeat(5 - Math.max(0, Math.min(5, Math.round(showProgressReportModal.score_listening))))}
                      </span>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border border-purple-100 flex items-center justify-between">
                      <span className="text-gray-600 text-xs">🗣️ 口语表达</span>
                      <span className="text-amber-500 font-bold text-sm tracking-wider">
                        {showProgressReportModal.score_speaking == null ? '未评级' : '★'.repeat(Math.max(0, Math.min(5, Math.round(showProgressReportModal.score_speaking)))) + '☆'.repeat(5 - Math.max(0, Math.min(5, Math.round(showProgressReportModal.score_speaking))))}
                      </span>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border border-purple-100 flex items-center justify-between">
                      <span className="text-gray-600 text-xs">🌟 课堂互动</span>
                      <span className="text-amber-500 font-bold text-sm tracking-wider">
                        {showProgressReportModal.score_interaction == null ? '未评级' : '★'.repeat(Math.max(0, Math.min(5, Math.round(showProgressReportModal.score_interaction)))) + '☆'.repeat(5 - Math.max(0, Math.min(5, Math.round(showProgressReportModal.score_interaction))))}
                      </span>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border border-purple-100 flex items-center justify-between">
                      <span className="text-gray-600 text-xs">🔤 自然拼读</span>
                      <span className="text-amber-500 font-bold text-sm tracking-wider">
                        {showProgressReportModal.score_pronunciation == null ? '未评级' : '★'.repeat(Math.max(0, Math.min(5, Math.round(showProgressReportModal.score_pronunciation)))) + '☆'.repeat(5 - Math.max(0, Math.min(5, Math.round(showProgressReportModal.score_pronunciation))))}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Highlight Recording Video */}
              {showProgressReportModal.highlight_recording_url && (
                <div className="border border-blue-200 rounded-xl p-3.5 bg-blue-50/60 mb-5 flex items-center justify-between">
                  <div className="text-xs text-blue-900 font-medium">📹 阶段高光实录回放视频</div>
                  <a href={showProgressReportModal.highlight_recording_url} target="_blank" rel="noopener noreferrer" className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold">
                    ▶️ 打开视频回放
                  </a>
                </div>
              )}

              <div className="space-y-5 text-sm">
                {showProgressReportModal.summary && (
                  <div>
                    <h4 className="font-bold text-gray-900 mb-2">📋 阶段学习总结</h4>
                    <div className="p-4 bg-gray-50 rounded-xl text-gray-700 whitespace-pre-wrap leading-relaxed border border-gray-100">
                      {showProgressReportModal.summary}
                    </div>
                  </div>
                )}

                {showProgressReportModal.strengths && (
                  <div>
                    <h4 className="font-bold text-green-700 mb-2">💪 亮点与优势</h4>
                    <div className="p-4 bg-green-50/50 rounded-xl text-green-900 border border-green-100 whitespace-pre-wrap leading-relaxed">
                      {showProgressReportModal.strengths}
                    </div>
                  </div>
                )}

                {showProgressReportModal.improvements && (
                  <div>
                    <h4 className="font-bold text-primary-700 mb-2">📈 建议重点提升</h4>
                    <div className="p-4 bg-primary-50/50 rounded-xl text-primary-900 border border-primary-100 whitespace-pre-wrap leading-relaxed">
                      {showProgressReportModal.improvements}
                    </div>
                  </div>
                )}

                {showProgressReportModal.recommendation && (
                  <div>
                    <h4 className="font-bold text-primary-700 mb-2">🎯 后续规划与建议</h4>
                    <div className="p-4 bg-primary-50/50 rounded-xl text-primary-900 border border-primary-100 whitespace-pre-wrap leading-relaxed">
                      {showProgressReportModal.recommendation}
                    </div>
                  </div>
                )}

                {showProgressReportModal.teacher_message && (
                  <div>
                    <h4 className="font-bold text-purple-700 mb-2">💌 老师寄语</h4>
                    <div className="p-4 bg-purple-50/50 rounded-xl text-purple-900 border border-purple-100 whitespace-pre-wrap leading-relaxed">
                      {showProgressReportModal.teacher_message}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* 体验课报告弹窗 */}
      {showAssessmentFeedback && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <Card className="w-full max-w-2xl shadow-2xl border-0 overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
            <CardHeader className="shrink-0 flex items-center justify-between border-b border-gray-100 bg-white">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-primary-600" />
                <h2 className="text-lg font-bold text-gray-900">📝 体验课评估报告</h2>
                <span className="text-xs bg-primary-50 text-primary-600 font-bold px-2 py-0.5 rounded-full border border-primary-200">🎁 体验课</span>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setShowAssessmentFeedback(null)} className="w-8 h-8 p-0 rounded-full">
                <X className="w-5 h-5 text-gray-400" />
              </Button>
            </CardHeader>
            
            <div className="overflow-y-auto p-6 space-y-4">
              <div className="bg-gray-50 rounded-xl p-4 border border-gray-100">
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div><span className="text-gray-500">学生：</span><span className="font-medium text-gray-900">{showAssessmentFeedback.student_name || student.name}</span></div>
                  <div><span className="text-gray-500">教师：</span><span className="font-medium text-gray-900">{showAssessmentFeedback.teacher_name || '-'}</span></div>
                  <div><span className="text-gray-500">日期：</span><span className="font-medium text-gray-900">{showAssessmentFeedback.class_date} {(showAssessmentFeedback.start_time||'').substring(0,5)}</span></div>
                  <div><span className="text-gray-500">科目：</span><span className="font-medium text-gray-900">{showAssessmentFeedback.subject || '未填写'}</span></div>
                </div>
              </div>

              {(() => {
                const a = showAssessmentFeedback;
                const StarRow = ({ score }) => (
                  <span className="text-lg tracking-tight">
                    {a[score] ? [1,2,3,4,5].map(i => <span key={i} className={i <= a[score] ? 'text-primary-400' : 'text-gray-200'}>★</span>) : <span className="text-gray-400 text-sm">未评级</span>}
                  </span>
                );
                const dims = [
                  {title:'🗣️ 口语表现',items:[['speaking_pronunciation','发音清晰度'],['speaking_communication','开口主动性']]},
                  {title:'🎧 理解能力',items:[['listening_conversation','理解与反应']]},
                  {title:'🌟 课堂表现',items:[['classroom_interaction','参与度与互动']]},
                ];
                return (
                  <div className="space-y-3">
                    {dims.map(dim => (
                      <div key={dim.title} className="border border-gray-100 rounded-xl p-3.5 bg-white shadow-xs">
                        <div className="font-bold text-gray-800 text-sm mb-2">{dim.title}</div>
                        <div className="space-y-1.5">
                          {dim.items.map(item => (
                            <div key={item[0]} className="flex items-center justify-between py-0.5">
                              <span className="text-sm text-gray-600">{item[1]}</span>
                              <StarRow score={item[0]} />
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}

                    <div className="border border-primary-100 rounded-xl p-4 bg-primary-50/60 space-y-3">
                      <div className="font-bold text-gray-800 text-sm mb-1">📋 综合评估</div>
                      {a.recommended_level && (
                        <div className="mb-2">
                          <span className="text-sm font-medium text-gray-700">🎓 建议级别：</span>
                          <span className="ml-1 text-sm bg-blue-50 text-blue-700 px-2 py-0.5 rounded font-bold">{a.recommended_level}</span>
                        </div>
                      )}
                      {a.strengths && (
                        <div className="mb-2">
                          <span className="text-sm font-medium text-gray-700">💪 孩子的亮点</span>
                          <div className="text-sm text-gray-600 whitespace-pre-wrap mt-1 bg-white/70 p-2.5 rounded-lg border border-primary-100/60">{a.strengths}</div>
                        </div>
                      )}
                      {a.improvements && (
                        <div className="mb-2">
                          <span className="text-sm font-medium text-gray-700">📈 建议重点提升</span>
                          <div className="text-sm text-gray-600 whitespace-pre-wrap mt-1 bg-white/70 p-2.5 rounded-lg border border-primary-100/60">{a.improvements}</div>
                        </div>
                      )}
                      {a.teacher_message && (
                        <div className="mt-3 p-3 bg-blue-50/80 rounded-lg border border-blue-100">
                          <span className="text-sm font-medium text-gray-700">💌 老师寄语</span>
                          <div className="text-sm text-gray-600 whitespace-pre-wrap mt-1">{a.teacher_message}</div>
                        </div>
                      )}
                    </div>

                    {/* 📹 体验课录播视频 */}
                    {(a.fb_recording_r2_key || a.fb_recording_status === 'ready' || a.fb_recording) && (
                      <div className="border border-blue-200 rounded-xl p-3.5 bg-blue-50/60">
                        <div className="flex items-center justify-between mb-2">
                          <div className="font-bold text-blue-900 text-sm flex items-center gap-1.5">
                            <span>📹 体验课录播回放</span>
                            {(a.fb_recording_r2_key || a.fb_recording_status === 'ready') && (
                              <span className="text-[11px] px-2 py-0.5 bg-green-100 text-green-700 font-semibold rounded-full">✅ 已归档云端</span>
                            )}
                          </div>
                        </div>
                        {(a.fb_recording_r2_key || a.fb_recording_status === 'ready') && (
                          <div className="flex items-center gap-2 mb-2">
                            <a
                              href={`${API_BASE_URL}/classes/recording/${a.class_id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg shadow-sm transition-all"
                            >
                              ▶️ 播放录播视频
                            </a>
                            <a
                              href={`${API_BASE_URL}/classes/recording/${a.class_id}?download=1`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-blue-600 hover:underline px-2 py-1"
                            >
                              ⬇️ 下载保存
                            </a>
                          </div>
                        )}
                        {a.fb_recording && (
                          <div className="text-xs text-gray-600 whitespace-pre-wrap bg-white/80 p-2.5 rounded-lg border border-blue-100 font-mono">
                            {a.fb_recording}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
            
            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3 justify-end shrink-0">
              <Button onClick={() => openAssessmentReport(showAssessmentFeedback)} className="bg-primary-600 hover:bg-primary-700 border-0 text-white font-medium shadow-sm">
                <FileText className="w-4 h-4 mr-2" /> 导出 / 打印 PDF
              </Button>
              <Button variant="outline" onClick={() => setShowAssessmentFeedback(null)}>关闭</Button>
            </div>
          </Card>
        </div>
      )}

      {/* 分配机构课时弹窗（包B后付授信） */}
      {showOrgAllocModal && student && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <Card role="dialog" aria-modal="true" aria-label="分配机构课时" className="w-full max-w-sm shadow-2xl border-0 overflow-hidden max-h-[90vh] overflow-y-auto">
            <CardHeader className="flex items-center justify-between border-b border-gray-100 bg-white">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Plus className="w-5 h-5 text-primary-600" /> 分配机构课时
              </h2>
              <Button variant="ghost" size="sm" aria-label="关闭分配弹窗" onClick={() => { setShowOrgAllocModal(false); setAllocConfirm(null); }} className="w-11 h-11 p-0 rounded-full">
                <X className="w-5 h-5 text-gray-400" />
              </Button>
            </CardHeader>
            <form onSubmit={handleOrgAllocate}>
              <div className="p-5 space-y-4">
                <p className="text-sm text-gray-500">
                  分配后完课扣机构池、按周期后付结算，不扣个人预付课时。当前机构剩余 {orgPool ?? '未知'} 节。
                </p>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">分配课时 *</label>
                  <input type="number" required min="0.01" step="0.01" value={orgAllocForm.hours}
                    onChange={(e) => { setOrgAllocForm({ ...orgAllocForm, hours: e.target.value }); setAllocConfirm(null); }}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="如 10" autoFocus />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">备注</label>
                  <input type="text" value={orgAllocForm.note}
                    onChange={(e) => setOrgAllocForm({ ...orgAllocForm, note: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="如：月初配课" />
                </div>
              </div>
              {allocConfirm && (
                <div role="alert" className="mx-5 mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 space-y-2">
                  <p>确认分配 {allocConfirm.hours} 节到机构池（当前 {orgPool ?? '未知'} → {orgPool == null ? '未知' : Math.round((orgPool + allocConfirm.hours) * 100) / 100} 节），完课后付结算。</p>
                  {allocConfirm.hours > 100 && (
                    <label className="flex items-start gap-2 font-medium">
                      <input type="checkbox" checked={allocConfirm.largeAck} className="mt-1"
                        onChange={(e) => setAllocConfirm({ ...allocConfirm, largeAck: e.target.checked })} />
                      大额分配（&gt;100 节），已核对无误
                    </label>
                  )}
                </div>
              )}
              <div className="flex gap-3 p-4 border-t border-gray-100 bg-gray-50 justify-end">
                <Button variant="outline" type="button" onClick={() => { setShowOrgAllocModal(false); setAllocConfirm(null); }}>取消</Button>
                <Button type="submit" disabled={allocatingOrg || !orgAllocForm.hours || (allocConfirm?.hours > 100 && !allocConfirm.largeAck)}>
                  {allocatingOrg ? '分配中…' : allocConfirm ? '确认分配' : '核对影响'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* 调整课时弹窗 */}
      {showAdjustModal && student && (
        <AdjustHoursModal
          studentInfo={student}
          onClose={() => setShowAdjustModal(false)}
          onSuccess={handleAdjustSuccess}
        />
      )}

      {/* 编辑学生资料 */}
      {showEditModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <Card role="dialog" aria-modal="true" aria-label="编辑学员资料" className="w-full max-w-lg shadow-2xl border-0 overflow-hidden flex flex-col max-h-[90vh]">
            <CardHeader className="shrink-0 flex items-center justify-between border-b border-gray-100 bg-white">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Edit className="w-5 h-5 text-primary-600" />
                编辑学员资料
              </h2>
              <Button variant="ghost" size="sm" aria-label="关闭编辑弹窗" onClick={() => setShowEditModal(false)} className="w-11 h-11 p-0 rounded-full">
                <X className="w-5 h-5 text-gray-400" />
              </Button>
            </CardHeader>
            <form onSubmit={handleSaveStudent} className="flex flex-col overflow-hidden">
              <div className="p-5 overflow-y-auto space-y-4">
                {editError && (
                  <div role="alert" className="rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700">
                    <p>{editError}</p>
                    {versionConflict && (
                      <button type="button" className="mt-2 min-h-[44px] font-medium underline"
                        onClick={() => { setShowEditModal(false); setVersionConflict(false); loadStudent(); }}>
                        刷新资料
                      </button>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2 md:col-span-1">
                    <label className="block text-sm font-medium text-gray-700 mb-1">姓名 *</label>
                    <input type="text" required value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div className="col-span-2 md:col-span-1">
                    <label className="block text-sm font-medium text-gray-700 mb-1">英文名</label>
                    <input type="text" value={editForm.english_name} onChange={(e) => setEditForm({ ...editForm, english_name: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">性别</label>
                    <select value={editForm.gender} onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500">
                      <option value="">未填写</option>
                      {GENDER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      {editForm.gender && !GENDER_OPTIONS.some((o) => o.value === editForm.gender) && (
                        <option value={editForm.gender}>未知编码（{editForm.gender}）</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">年龄</label>
                    <input type="number" min="1" max="99" step="1" value={editForm.age} onChange={(e) => setEditForm({ ...editForm, age: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">等级</label>
                    <select value={editForm.grade} onChange={(e) => setEditForm({ ...editForm, grade: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500">
                      <option value="">未定</option>
                      <option value="Pre-A1">Pre-A1</option><option value="A1">A1</option><option value="A2">A2</option><option value="B1">B1</option><option value="B2">B2</option><option value="C1">C1</option><option value="C2">C2</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">状态</label>
                    <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500">
                      {STUDENT_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      {editForm.status && !isKnownStudentStatus(editForm.status) && (
                        <option value={editForm.status}>未知状态（{editForm.status}）</option>
                      )}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-1">家长姓名</label>
                    <input type="text" value={editForm.parentName} onChange={(e) => setEditForm({ ...editForm, parentName: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div className="col-span-2 md:col-span-1">
                    <label className="block text-sm font-medium text-gray-700 mb-1">联系电话</label>
                    <input type="tel" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div className="col-span-2 md:col-span-1">
                    <label className="block text-sm font-medium text-gray-700 mb-1">电子邮箱</label>
                    <input type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">出生日期</label>
                    <input type="date" aria-label="出生日期" value={editForm.birth_date} onChange={(e) => setEditForm({ ...editForm, birth_date: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">时区</label>
                    <select aria-label="时区" value={editForm.timezone} onChange={(e) => setEditForm({ ...editForm, timezone: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white">
                      <option value="">未填写</option>
                      {TIMEZONE_OPTIONS.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                      <option value="__custom">自定义…</option>
                    </select>
                    {editForm.timezone === '__custom' && (
                      <input type="text" aria-label="自定义时区（IANA 名称）" placeholder="如 Europe/Paris" value={editForm.timezone_custom}
                        onChange={(e) => setEditForm({ ...editForm, timezone_custom: e.target.value })}
                        className="mt-2 w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                    )}
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">家长电话</label>
                    <input type="tel" aria-label="家长电话" value={editForm.parent_phone} onChange={(e) => setEditForm({ ...editForm, parent_phone: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">与学员关系</label>
                    <input type="text" aria-label="与学员关系" placeholder="如：母亲" value={editForm.parent_relation} onChange={(e) => setEditForm({ ...editForm, parent_relation: e.target.value })} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-1">备注说明</label>
                    <textarea value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} rows={3} className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                </div>
              </div>
              <div className="flex gap-3 p-4 border-t border-gray-100 bg-gray-50 justify-end shrink-0">
                <Button variant="outline" type="button" onClick={() => setShowEditModal(false)} disabled={submittingEdit}>取消</Button>
                <Button type="submit" disabled={submittingEdit}>
                  {submittingEdit ? <><Loader2 className="w-4 h-4 animate-spin mr-2" /> 保存中...</> : '保存修改'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {unbindConfirm && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div role="alertdialog" aria-modal="true" aria-label="解除账号绑定确认" className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-semibold text-red-700">解除「{student.name}」的全部账号绑定？</h2>
            <div className="text-sm text-gray-700 space-y-2">
              <p>当前绑定状态：{bindingLabel}。解除后相关账号将看不到该学员的学习情况，之后可用绑定码重新绑定。</p>
              {boundAccounts ? (
                boundAccounts.length ? (
                  <ul className="list-disc pl-5 space-y-1" aria-label="将被解除的账号名单">
                    {boundAccounts.map((a, i) => (
                      <li key={a.id ?? a.account_id ?? i}>{a.name || a.account_name || a.email || a.phone || `账号 #${a.id ?? a.account_id ?? i + 1}`}</li>
                    ))}
                  </ul>
                ) : <p>名单为空：当前没有账号绑定。</p>
              ) : (
                <>
                  <p role="alert" className="text-amber-700">后端未返回绑定名单，无法预览将被解除的账号。</p>
                  <label className="flex items-start gap-2 font-medium">
                    <input type="checkbox" checked={unbindConfirm.ack} className="mt-1"
                      onChange={(e) => setUnbindConfirm({ ack: e.target.checked })} />
                    已知名单未知，确认解除全部绑定
                  </label>
                </>
              )}
            </div>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1" disabled={unbinding} onClick={() => setUnbindConfirm(null)}>取消</Button>
              <Button className="flex-1 bg-red-600 hover:bg-red-700 text-white" disabled={unbinding || (!boundAccounts && !unbindConfirm.ack)}
                onClick={handleRemoveParentBindings}>
                {unbinding ? '解除中…' : '确认解除全部绑定'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {statusForce && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div role="alertdialog" aria-modal="true" aria-label="状态流转强制确认" className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-lg font-semibold text-amber-700">状态变更被拦截，确认强制变更？</h2>
            <div role="alert" className="text-sm text-gray-700 space-y-2">
              <p>{statusForce.message}</p>
              <p>拟变更：{studentStatusLabel(statusForce.fromStatus)} → {studentStatusLabel(statusForce.toStatus)}。强制变更将连同本次编辑一并保存，并记录变更原因。</p>
            </div>
            <div>
              <label htmlFor="detail-status-force-reason" className="block text-sm font-medium text-gray-700 mb-1">强制变更原因 *</label>
              <input id="detail-status-force-reason" type="text" autoFocus
                value={statusForce.reason}
                onChange={(e) => setStatusForce({ ...statusForce, reason: e.target.value })}
                placeholder="如：学员已结课但仍有未处理排课，经确认直接结课"
                className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500" />
            </div>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 bg-white" disabled={submittingEdit}
                onClick={() => setStatusForce(null)}>取消</Button>
              <Button className="flex-1" disabled={submittingEdit || !statusForce.reason.trim()}
                onClick={() => doSaveStudent({ ...statusForce.apiData, force_status: true, status_reason: statusForce.reason.trim() })}>
                {submittingEdit ? '保存中…' : '确认强制变更'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 📹 视频悬浮播放模态框 (Floating Video Lightbox) */}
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

  // ===== Report Window Function =====
  function openAssessmentReport(assessment) {
    const reportWindow = window.open('', '_blank', 'width=800,height=900');
    if (!reportWindow) { showToast('浏览器拦截了打印窗口，请允许本站弹窗后重试', 'error'); return; }
    reportWindow.opener = null;
    reportWindow.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>评估报告 - ${escapeHtml(assessment.student_name || '')}</title>`);
    reportWindow.document.write(`<style>${getReportPrintCSS()}</style></head><body>`);
    reportWindow.document.write('<div id="loading" style="text-align:center;padding:60px;color:#94a3b8;">加载中...</div>');
    reportWindow.document.write('</body></html>');
    reportWindow.document.close();

    request(`/assessments/${assessment.id}`).then(data => {
      const a = data.data || data;
      reportWindow.document.body.innerHTML = buildReportHTML(a);
    }).catch(() => {
      reportWindow.document.body.innerHTML = '<div style="text-align:center;padding:60px;color:#c00;">加载失败</div>';
    });
  }

  function buildReportHTML(a) {
    const starHTML = (val) => {
      let h = '<span class="stars-readonly">';
      for (let i = 1; i <= 5; i++) h += `<span class="star ${i <= val ? 'active' : ''}">★</span>`;
      return h + '</span>';
    };
    const esc = escapeHtml; // 真转义（旧映射表为空操作，教师字段可注入脚本）

    let html = '<div class="report-page">';
    html += '<div class="report-header">';
    html += '<div class="header-top">';
    html += '<div class="brand"><img src="/sunblogo.webp" class="brand-logo" alt="SunnyBridge"></div>';
    html += '<div class="header-website">www.sunnybridge.qzz.io</div>';
    html += '</div>';
    html += '<div class="report-title"><h1>体验课评估报告</h1>';
    html += '<div class="subtitle">Trial Class Assessment Report</div></div>';
    html += '</div>';

    html += '<div class="info-section">';
    html += `<div class="info-item"><div class="info-label">学生姓名 / Student Name</div><div class="info-value">${esc(a.student_name||student?.name||'')}${a.student_english_name?' ('+esc(a.student_english_name)+')':''}</div></div>`;
    html += `<div class="info-item"><div class="info-label">授课教师 / Teacher</div><div class="info-value">${esc(a.teacher_name||'-')}</div></div>`;
    html += `<div class="info-item"><div class="info-label">上课日期 / Date & Time</div><div class="info-value">${a.class_date||''} ${(a.start_time||'').substring(0,5)}${a.end_time ? ' - '+a.end_time.substring(0,5) : ''}</div></div>`;
    html += `<div class="info-item"><div class="info-label">课程科目 / Subject</div><div class="info-value">${esc(a.subject||'未填写')}</div></div>`;
    html += '</div>';

    const dims = [
      { icon: '🗣️', title: '口语表现 Speaking Performance', items: [['speaking_pronunciation','发音清晰度 Pronunciation Clarity'],['speaking_communication','开口意愿 Willingness to Speak']] },
      { icon: '🎧', title: '理解能力 Comprehension', items: [['listening_conversation','理解与反应 Comprehension & Response']] },
      { icon: '🌟', title: '课堂表现 Classroom Performance', items: [['classroom_interaction','参与度与互动 Engagement & Interaction']] }
    ];

    html += '<div class="dimensions">';
    dims.forEach(dim => {
      html += '<div class="dim-card">';
      html += `<div class="dim-header"><span class="dim-icon">${dim.icon}</span>${dim.title}</div>`;
      dim.items.forEach(item => {
        const val = a[item[0]] || 0;
        html += `<div class="dim-item"><span class="dim-label">${item[1]}</span>${starHTML(val)}</div>`;
      });
      html += '</div>';
    });
    html += '</div>';

    html += '<div class="overall-section">';
    html += '<div class="overall-title">📋 综合评估 Overall Assessment</div>';
    if (a.recommended_level) html += `<div class="overall-item"><span class="overall-label">🎓 建议级别 Recommended Level</span><div class="overall-text">${esc(a.recommended_level)}</div></div>`;
    if (a.strengths) html += `<div class="overall-item"><span class="overall-label">💪 强项 Strengths</span><div class="overall-text">${esc(a.strengths)}</div></div>`;
    if (a.improvements) html += `<div class="overall-item"><span class="overall-label">📈 待提升 Areas to Improve</span><div class="overall-text">${esc(a.improvements)}</div></div>`;
    html += '</div>';

    if (a.teacher_message) {
      html += '<div class="message-section">';
      html += '<div class="message-header">💌 教师寄语 Teacher\'s Message</div>';
      html += `<div class="message-text">${esc(a.teacher_message)}</div>`;
      html += '</div>';
    }

    // 📹 Lesson Recording
    if (a.fb_recording_r2_key || a.fb_recording) {
      html += '<div class="recording-section">';
      html += '<div class="recording-header"><span>📹</span> 课堂实录回放 Lesson Recording</div>';
      html += '<div class="recording-body">';
      if (a.fb_recording_r2_key) {
        html += '<div style="margin-bottom:8px;">';
        html += `<a href="${API_BASE_URL}/classes/recording/${a.class_id || ''}" target="_blank" class="report-rec-btn report-rec-cloud-btn"><span>▶️ 观看高清课堂实录视频 (Watch Video)</span></a>`;
        html += '</div>';
      }
      if (a.fb_recording) {
        const urlMatch = a.fb_recording.match(/(https?:\/\/[^\s]+)/g);
        if (urlMatch && urlMatch[0]) {
          html += '<div style="margin-bottom:8px;">';
          html += `<a href="${esc(urlMatch[0])}" target="_blank" class="report-rec-btn report-rec-link-btn"><span>🔗 打开在线课堂回放链接</span></a>`;
          html += '</div>';
        }
        html += `<div class="recording-text">${esc(a.fb_recording)}</div>`;
      }
      html += '</div>';
      html += '</div>';
    }

    html += '<div class="report-footer">';
    html += '<div class="footer-brand">SunnyBridge 少儿英语</div>';
    html += '<div class="footer-slogan">Bridging Smiles, Building Futures</div>';
    html += '<div class="footer-website">www.sunnybridge.qzz.io</div>';
    html += '<div class="footer-date">' + new Date().toLocaleDateString('zh-CN') + '</div>';
    html += '</div>';

    html += '<div class="print-btn-area"><button class="print-btn" onclick="window.print()">🖨️ 导出 / 打印 PDF</button></div>';
    html += '</div>';
    return html;
  }

  function getReportPrintCSS() {
    return `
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
      .dim-comments { margin-top: 10px; padding: 10px 14px; background: #FFFBF4; border-left: 3px solid #F5A623; border-radius: 6px; font-size: 14px; color: #475569; line-height: 1.6; white-space: pre-wrap; }
      .overall-section { margin: 0 48px 20px; padding: 22px 24px; background: linear-gradient(135deg, #F7FAFC, #FFFBF4); border-radius: 14px; border: 1px solid #E8EDF2; page-break-inside: avoid; }
      .overall-title { font-size: 16px; font-weight: 600; color: #1C244B; margin-bottom: 14px; padding-bottom: 8px; border-bottom: 2px solid rgba(75,159,224,0.1); }
      .overall-item { margin-bottom: 12px; }
      .overall-item:last-child { margin-bottom: 0; }
      .overall-label { display: inline-block; font-size: 14px; font-weight: 600; color: #1C244B; margin-bottom: 4px; }
      .overall-text { font-size: 14px; color: #475569; line-height: 1.7; padding-left: 12px; white-space: pre-wrap; }
      .message-section { margin: 0 48px 20px; padding: 22px 24px; background: linear-gradient(135deg, rgba(75,159,224,0.06), rgba(245,166,35,0.06)); border-radius: 14px; border: 1px solid rgba(75,159,224,0.15); page-break-inside: avoid; }
      .message-header { font-size: 16px; font-weight: 600; color: #1C244B; margin-bottom: 10px; }
      .message-text { font-size: 14px; color: #475569; line-height: 1.8; white-space: pre-wrap; }
      .recording-section { margin: 0 48px 20px; padding: 20px 24px; background: #F0F7FF; border-radius: 14px; border: 1px solid #BFDBFE; page-break-inside: avoid; }
      .recording-header { font-size: 16px; font-weight: 600; color: #1E3A8A; margin-bottom: 12px; display: flex; align-items: center; gap: 6px; }
      .recording-body { display: flex; flex-direction: column; gap: 8px; }
      .report-rec-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 10px 20px; border-radius: 10px; font-size: 14px; font-weight: 600; text-decoration: none; transition: all 0.2s; }
      .report-rec-cloud-btn { background: linear-gradient(135deg, #2563EB, #1D4ED8); color: #fff; box-shadow: 0 2px 8px rgba(37,99,235,0.25); }
      .report-rec-link-btn { background: #fff; border: 1px solid #93C5FD; color: #1D4ED8; }
      .recording-text { font-size: 12px; color: #475569; line-height: 1.6; white-space: pre-wrap; background: #fff; padding: 10px 14px; border-radius: 8px; border: 1px solid #E2E8F0; font-family: monospace; }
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
        .recording-section { display: none !important; }
        .report-header { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .dim-card { page-break-inside: avoid; }
        .overall-section { page-break-inside: avoid; }
        .message-section { page-break-inside: avoid; }
        @page { margin: 1.5cm; }
      }
    `;
  }
}
