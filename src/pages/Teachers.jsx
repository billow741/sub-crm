import { useState, useEffect } from 'react';
import { User, Plus, Edit2, Trash2, Phone, Mail, BookOpen, Search, ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { teacherOps, classOps } from '../store';
import { showToast } from '../components/toast';
import { isMissingFeedback } from '../utils/feedback';
import { errorBlockers, formatBlocker, isVersionConflictError, versionConflictCurrentVersion } from '../utils/studentForm';
import OrgFilter from '../components/OrgFilter';
import { setSelectedOrg, organizationOps, request, getUserRole } from '../store/api';
import { PageShell, PageHeader } from '../components/PageShell';
import { Card, CardContent } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import PasswordInput from '../components/PasswordInput';
import AccountManager from '../components/AccountManager';
import ListState from '../components/ListState';

const localDateStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
// 待反馈严格口径（2026-12-22 教师审核 A）：completed + 日期<今天 + 五维/正文未完整，扣已忽略。
// 与 utils/feedback.isMissingFeedback、报错中心、侧栏角标同一口径，不再含今天/过期未完课。
// 未填链接只算 scheduled/in_progress（已完成/取消/缺席不算）。
const PAGE_SIZE = 20;
const DEFAULT_RATE_50 = 150;
const DEFAULT_RATE_25 = 70;
// 软查重 409：code=DUPLICATE_TEACHER 或 existing_teacher_id（位置兼容 error/details/顶层）
const duplicateExistingTeacherId = (err) => {
  if (err?.existing_teacher_id != null) return err.existing_teacher_id;
  if (err?.error?.existing_teacher_id != null) return err.error.existing_teacher_id;
  if (err?.data?.existing_teacher_id != null) return err.data.existing_teacher_id;
  const details = Array.isArray(err?.details) ? err.details : [];
  const hit = details.find((d) => d?.existing_teacher_id != null);
  return hit ? hit.existing_teacher_id : null;
};
const isDuplicateTeacherError = (err) =>
  err?.status === 409 && (String(err?.code || '').toUpperCase() === 'DUPLICATE_TEACHER' || duplicateExistingTeacherId(err) != null);
// 课酬校验：留空=未设（后端默认 50m ₱150 / 25m ₱70）；填了须 >0、≤10000、最多 2 位小数
const parseRate = (v) => {
  const t = String(v ?? '').trim();
  if (t === '') return { value: null };
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0 || n > 10000 || Math.round(n * 100) !== n * 100) return { error: true };
  return { value: Math.round(n * 100) / 100 };
};

export default function Teachers() {
  const [teachers, setTeachers] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedOrg, setSelectedOrgState] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState(null);
  const [orgs, setOrgs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [summaryByTeacher, setSummaryByTeacher] = useState({});
  const [summaryError, setSummaryError] = useState('');
  const [summaryLoaded, setSummaryLoaded] = useState(false);
  const [ignoresError, setIgnoresError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBlockers, setDeleteBlockers] = useState([]);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [accountsError, setAccountsError] = useState('');
  const [orgsError, setOrgsError] = useState('');
  const [orgsLoading, setOrgsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [duplicateConfirm, setDuplicateConfirm] = useState(null); // {teacherData, existingId, message}
  const [versionConflict, setVersionConflict] = useState(null); // {currentVersion}
  const [page, setPage] = useState(1);
  const [statusTab, setStatusTab] = useState('all'); // 全部/在职/离职/状态异常（效果图工具条胶囊）
  // 角色显隐（审核 B）：教师写操作仅 admin；org 只读列表，parent/teacher 由路由守卫挡在门外
  const role = getUserRole() || '';
  const canWrite = role === 'admin';
  const [accountForm, setAccountForm] = useState({ username: '', password: '' });
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    email: '',
    subjects: '',
    hourly_rate: '',
    hourly_rate_25: '',
    status: 'active',
    notes: '',
    organization_ids: []
  });

  // 账号列表失败显式报错（审核 A）：不把失败伪装成「未开通账号」
  const loadAccounts = async () => {
    try {
      const r = await request('/accounts');
      setAccounts(Array.isArray(r.data) ? r.data : []);
      setAccountsError('');
    } catch (err) {
      setAccounts([]);
      setAccountsError(err.message || '账号列表加载失败');
    }
  };
  // 机构列表失败显式报错+可重试，不让表单卡在「加载机构中」
  const loadOrgs = async () => {
    setOrgsLoading(true);
    try {
      const data = await organizationOps.getAll();
      setOrgs(Array.isArray(data) ? data : []);
      setOrgsError('');
    } catch (err) {
      setOrgsError(err.message || '机构列表加载失败');
    } finally {
      setOrgsLoading(false);
    }
  };
  useEffect(() => {
    loadTeachers();
    loadClassSummary();
    loadAccounts();
    loadOrgs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadTeachers = async (orgId = null) => {
    try {
      setLoading(true);
      setLoadError('');
      const filterOrg = orgId !== null ? orgId : selectedOrg;
      // 机构筛选接真：org_id 传后端过滤
      const params = filterOrg ? { org_id: filterOrg } : {};
      const data = await teacherOps.getAll(params);
      setTeachers(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Load error:', err);
      setTeachers([]);
      setLoadError(err.message || '加载失败');
    } finally {
      setLoading(false);
    }
  };

  // 卡片摘要：拉全课程按教师汇总（今日课/待反馈严格口径/未填链接/未来课）；欠反馈明细已迁报错中心
  const loadClassSummary = async () => {
    try {
      setSummaryError('');
      setIgnoresError('');
      // 忽略名单单独取：失败显式提示（计数可能含已忽略），不静默当空名单重计
      let ignoreRows = [];
      try {
        const ignoresRes = await request('/dashboard/alert-ignores');
        ignoreRows = Array.isArray(ignoresRes?.data?.data) ? ignoresRes.data.data : (Array.isArray(ignoresRes?.data) ? ignoresRes.data : []);
      } catch (err) {
        setIgnoresError(err.message || '忽略名单加载失败');
      }
      const classes = await classOps.getAll();
      const ignoredLink = new Set(ignoreRows.filter(r => r.alert_type === 'missing_link').map(r => Number(r.class_id)));
      const ignoredFb = new Set(ignoreRows.filter(r => r.alert_type === 'overdue_feedback').map(r => Number(r.class_id)));
      const today = localDateStr();
      const byTeacher = {};
      (Array.isArray(classes) ? classes : []).forEach(cls => {
        const tid = String(cls.teacher_id ?? '');
        if (!byTeacher[tid]) byTeacher[tid] = { today: 0, pendingFeedback: 0, noLink: 0, future: 0 };
        const sum = byTeacher[tid];
        const isUpcomingStatus = cls.status === 'scheduled' || cls.status === 'in_progress';
        if (cls.date === today && cls.status !== 'cancelled' && cls.status !== 'absent') {
          sum.today += 1;
        }
        // 未填链接只算 scheduled/in_progress 的今日课（已完成课不算）
        if (cls.date === today && isUpcomingStatus
          && !String(cls.class_link || '').trim() && !ignoredLink.has(Number(cls.id))) {
          sum.noLink += 1;
        }
        // 未来课：今天及以后仍待上的课（inactive 警告/删除预检展示用）
        if (cls.date >= today && isUpcomingStatus) sum.future += 1;
        // 待反馈严格口径：completed+昨日及更早+五维正文未完整，扣已忽略
        if (isMissingFeedback(cls, { today, ignored: ignoredFb.has(Number(cls.id)) })) sum.pendingFeedback += 1;
      });
      setSummaryByTeacher(byTeacher);
      setSummaryLoaded(true);
    } catch (err) {
      console.error('Load class summary error:', err);
      setSummaryError(err.message || '课程摘要加载失败');
      setSummaryLoaded(false);
    }
  };

  // 忽略只在报错中心（设置页）操作，教师卡不设忽略按钮（2026-12-18 Roger 定）
  // 机构多选切换
  const toggleOrg = (orgId) => {
    const id = parseInt(orgId);
    setFormData(prev => {
      const current = prev.organization_ids || [];
      if (current.includes(id)) {
        return { ...prev, organization_ids: current.filter(x => x !== id) };
      } else {
        return { ...prev, organization_ids: [...current, id] };
      }
    });
  };

  const emptyForm = () => ({
    name: '', phone: '', email: '', subjects: '', hourly_rate: '', hourly_rate_25: '',
    status: 'active', notes: '', organization_ids: []
  });
  // 关弹窗必清账号密码（审核 B）：密码不残留到下一次打开
  const closeModal = () => {
    if (submitting) return;
    setShowModal(false);
    setEditingTeacher(null);
    setAccountForm({ username: '', password: '' });
    setSubmitError('');
    setDuplicateConfirm(null);
    setVersionConflict(null);
  };

  // 表单校验（审核 B）：姓名/邮箱/电话/状态枚举/机构/双价关系/账号成对，失败弹窗内显式展示
  const validateForm = () => {
    if (!formData.name.trim()) return '教师姓名必填';
    if (formData.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) return '电子邮箱格式不正确';
    if (formData.phone.trim() && !/^[+\d][\d\s-]{4,19}$/.test(formData.phone.trim())) return '联系电话格式不正确';
    if (!['active', 'inactive'].includes(formData.status)) return `在职状态「${formData.status || '未填写'}」不在已知枚举内，请重新选择`;
    if (!formData.organization_ids || formData.organization_ids.length === 0) return '请至少选择一个所属机构';
    const r50 = parseRate(formData.hourly_rate);
    if (r50.error) return '50 分钟课酬须为大于 0、最多 2 位小数的金额（留空=默认 ₱150）';
    const r25 = parseRate(formData.hourly_rate_25);
    if (r25.error) return '25 分钟课酬须为大于 0、最多 2 位小数的金额（留空=默认 ₱70）';
    const eff50 = r50.value ?? DEFAULT_RATE_50;
    const eff25 = r25.value ?? DEFAULT_RATE_25;
    if (eff25 > eff50) return `25 分钟课酬（₱${eff25}）不能高于 50 分钟课酬（₱${eff50}）`;
    if (!editingTeacher) {
      const u = accountForm.username.trim();
      if ((u && !accountForm.password) || (!u && accountForm.password)) return '登录账号用户名与初始密码须成对填写（都不填则不开通）';
      if (u && !/^[A-Za-z0-9._-]{3,32}$/.test(u)) return '用户名须为 3-32 位字母数字 ._-';
      if (accountForm.password && !(accountForm.password.length >= 10 && /[A-Za-z]/.test(accountForm.password) && /\d/.test(accountForm.password))) {
        return '初始密码至少 10 位且含字母和数字';
      }
    }
    return '';
  };

  const doSubmit = async (teacherData) => {
    if (submitting) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      if (editingTeacher) {
        await teacherOps.update(editingTeacher.id, teacherData);
      } else {
        const created = await teacherOps.add(teacherData);
        if (accountForm.username.trim() && accountForm.password) {
          try {
            await request('/accounts', { method: 'POST', body: { role: 'teacher', teacher_id: created.id, username: accountForm.username.trim(), password: accountForm.password } });
          } catch (accErr) {
            showToast('教师档案已创建，但登录账号开通失败：' + accErr.message + '\n可在教师卡片上点「开通账号」稍后开通。', 'error');
          }
        }
        loadAccounts();
      }
      showToast(editingTeacher ? '教师资料已保存' : '教师已添加', 'success');
      setShowModal(false);
      setEditingTeacher(null);
      setFormData(emptyForm());
      setAccountForm({ username: '', password: '' });
      setDuplicateConfirm(null);
      setVersionConflict(null);
      loadTeachers();
      loadClassSummary();
    } catch (err) {
      // 软查重 409：弹窗确认后带 confirm_duplicate:true 重发同一份数据，不直接失败
      if (!editingTeacher && !teacherData.confirm_duplicate && isDuplicateTeacherError(err)) {
        setDuplicateConfirm({ teacherData, existingId: duplicateExistingTeacherId(err), message: err.message || '' });
        return;
      }
      // 版本冲突 409：提示刷新，不覆盖他人修改、不自动重发
      if (isVersionConflictError(err)) {
        setVersionConflict({ currentVersion: versionConflictCurrentVersion(err) });
        setSubmitError('该教师资料已被他人修改（版本冲突），你的修改未保存。请刷新列表后重新编辑，避免覆盖。');
        return;
      }
      setSubmitError('保存失败：' + err.message);
      showToast('保存失败：' + err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !canWrite) return;
    const invalid = validateForm();
    if (invalid) { setSubmitError(invalid); return; }
    const teacherData = {
      name: formData.name.trim(),
      phone: formData.phone.trim(),
      email: formData.email.trim(),
      subjects: [...new Set(formData.subjects.split(',').map(x => x.trim()).filter(Boolean))],
      hourly_rate: parseRate(formData.hourly_rate).value,
      hourly_rate_25: parseRate(formData.hourly_rate_25).value,
      status: formData.status,
      notes: formData.notes,
      organization_ids: formData.organization_ids.map(id => parseInt(id)),
      // 乐观锁：后端提供 version 后原样回传，冲突走 409 提示（无 version 时不带，兼容旧后端）
      ...(editingTeacher && editingTeacher.version != null ? { version: editingTeacher.version } : {}),
    };
    teacherData.organization_id = teacherData.organization_ids[0];
    await doSubmit(teacherData);
  };

  const handleEdit = (teacher) => {
    setEditingTeacher(teacher);
    setAccountForm({ username: '', password: '' });
    setSubmitError('');
    setDuplicateConfirm(null);
    setVersionConflict(null);
    const orgIds = teacher.organization_ids || (teacher.organization_id ? [teacher.organization_id] : []);
    setFormData({
      name: teacher.name || '',
      phone: teacher.phone || '',
      email: teacher.email || '',
      subjects: (teacher.subjects || []).join(', '),
      hourly_rate: teacher.hourly_rate ?? '',
      hourly_rate_25: teacher.hourly_rate_25 ?? '',
      status: teacher.status || '',
      notes: teacher.notes || '',
      organization_ids: orgIds.map(id => parseInt(id)).filter(id => Number.isFinite(id))
    });
    setShowModal(true);
  };

  const handleDelete = (teacher) => {
    setDeleteTarget(teacher);
    setDeleteBlockers([]);
    setDeleteError('');
  };
  const confirmDelete = async () => {
    if (!deleteTarget || deleting || deleteBlockers.length > 0) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await teacherOps.delete(deleteTarget.id);
      showToast(`已删除教师「${deleteTarget.name}」`, 'success');
      setDeleteTarget(null);
      loadTeachers();
      loadClassSummary();
    } catch (err) {
      // 删除预检 409：blockers 明细留在弹窗内逐条展示，禁止再盲点删除
      const blockers = errorBlockers(err);
      if (err.status === 409 && blockers.length > 0) {
        setDeleteBlockers(blockers);
        setDeleteError(err.message || '该教师仍有关联数据，不能删除');
      } else {
        setDeleteError('删除失败：' + err.message);
        showToast('删除失败：' + err.message, 'error');
      }
    } finally {
      setDeleting(false);
    }
  };

  const filteredTeachers = teachers.filter(t =>
    t.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    t.phone?.includes(searchTerm) ||
    t.email?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const tabTeachers = statusTab === 'all' ? filteredTeachers
    : statusTab === 'other' ? filteredTeachers.filter(t => t.status !== 'active' && t.status !== 'inactive')
    : filteredTeachers.filter(t => t.status === statusTab);
  // KPI 带（效果图）：在职/今日课/待反馈/未填链接/未开通账号；摘要未加载显「—」不编 0
  const kpiSummary = summaryLoaded ? Object.values(summaryByTeacher).reduce((acc, x) => ({
    today: acc.today + (x.today || 0), pendingFeedback: acc.pendingFeedback + (x.pendingFeedback || 0), noLink: acc.noLink + (x.noLink || 0),
  }), { today: 0, pendingFeedback: 0, noLink: 0 }) : null;
  const noAccountCount = accountsError ? null : teachers.filter(t => !accounts.some(a => a.role === 'teacher' && String(a.teacher_id) === String(t.id))).length;
  // 分页（审核 D）：20/页，页内再分在职/离职/状态异常；异常状态不从列表消失
  const totalPages = Math.max(1, Math.ceil(tabTeachers.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageTeachers = tabTeachers.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const activeTeachers = pageTeachers.filter(t => t.status === 'active');
  const inactiveTeachers = pageTeachers.filter(t => t.status === 'inactive');
  const otherTeachers = pageTeachers.filter(t => t.status !== 'active' && t.status !== 'inactive');
  const activeTotal = filteredTeachers.filter(t => t.status === 'active').length;
  const inactiveTotal = filteredTeachers.filter(t => t.status === 'inactive').length;
  const otherTotal = filteredTeachers.length - activeTotal - inactiveTotal;
  const accountOf = (teacher) => accounts.find(a => a.role === 'teacher' && String(a.teacher_id) === String(teacher.id)) || null;
  const cardProps = (teacher) => ({
    teacher, onEdit: handleEdit, onDelete: handleDelete, orgs,
    account: accountOf(teacher), accountsError, onRetryAccounts: loadAccounts,
    onAccountChanged: loadAccounts,
    summary: summaryLoaded ? (summaryByTeacher[String(teacher.id)] || { today: 0, pendingFeedback: 0, noLink: 0, future: 0 }) : null,
    canWrite,
  });

  return (
    <PageShell>
      <PageHeader
        title="教师管理"
        subtitle={`管理中外教教师信息与授课权限 · 共 ${teachers.length} 名教师`}
        actions={canWrite ? (
          <Button
            onClick={() => {
              setEditingTeacher(null);
              setFormData(emptyForm());
              setAccountForm({ username: '', password: '' });
              setSubmitError('');
              setDuplicateConfirm(null);
              setVersionConflict(null);
              setShowModal(true);
            }}
            className="gap-2 shadow-sm"
          >
            <Plus className="w-4 h-4" />
            添加教师
          </Button>
        ) : null}
      />

          {summaryError && (
            <Card className="p-4 border-rose-200 bg-rose-50/60 text-sm text-rose-700 flex items-center justify-between gap-3">
              <span>课程摘要加载失败：{summaryError}（卡片摘要暂不可用，不显示假 0）</span>
              <Button variant="outline" size="sm" onClick={loadClassSummary} className="bg-white shrink-0">重试</Button>
            </Card>
          )}
          {ignoresError && !summaryError && (
            <Card className="p-4 border-amber-200 bg-amber-50/60 text-sm text-amber-700 flex items-center justify-between gap-3">
              <span>忽略名单加载失败：{ignoresError}（待反馈/未填链接计数可能包含已忽略项）</span>
              <Button variant="outline" size="sm" onClick={loadClassSummary} className="bg-white shrink-0">重试</Button>
            </Card>
          )}
          {accountsError && canWrite && (
            <Card className="p-4 border-amber-200 bg-amber-50/60 text-sm text-amber-700 flex items-center justify-between gap-3">
              <span>登录账号列表加载失败：{accountsError}（卡片账号状态暂不可用，不代表未开通）</span>
              <Button variant="outline" size="sm" onClick={loadAccounts} className="bg-white shrink-0">重试</Button>
            </Card>
          )}
          {!canWrite && (
            <Card className="p-4 border-gray-200 bg-gray-50 text-sm text-gray-500">
              当前角色为只读：可查看教师列表，添加/编辑/删除/账号开通仅管理员可操作。
            </Card>
          )}

          {/* KPI 带（效果图） */}
          <Card className="px-2 py-3">
            <div className="grid grid-cols-5 divide-x divide-gray-100 text-center">
              <div><div className="text-lg sm:text-xl font-bold text-gray-900">{teachers.filter(t => t.status === 'active').length}</div><div className="text-xs text-gray-500 mt-0.5">在职教师</div></div>
              <div><div className="text-lg sm:text-xl font-bold text-gray-900">{kpiSummary ? kpiSummary.today : '—'}</div><div className="text-xs text-gray-500 mt-0.5">今日课</div></div>
              <div><div className={`text-lg sm:text-xl font-bold ${kpiSummary && kpiSummary.pendingFeedback > 0 ? 'text-red-600' : 'text-gray-900'}`}>{kpiSummary ? kpiSummary.pendingFeedback : '—'}</div><div className="text-xs text-gray-500 mt-0.5">待反馈</div></div>
              <div><div className={`text-lg sm:text-xl font-bold ${kpiSummary && kpiSummary.noLink > 0 ? 'text-amber-600' : 'text-gray-900'}`}>{kpiSummary ? kpiSummary.noLink : '—'}</div><div className="text-xs text-gray-500 mt-0.5">未填链接</div></div>
              <div><div className={`text-lg sm:text-xl font-bold ${noAccountCount > 0 ? 'text-amber-600' : 'text-gray-900'}`}>{noAccountCount ?? '—'}</div><div className="text-xs text-gray-500 mt-0.5">未开通账号</div></div>
            </div>
          </Card>

          {/* 搜索框 + 机构筛选 + 状态胶囊收一行工具条（效果图） */}
          <Card className="p-3">
            <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
                <input
                  type="text"
                  placeholder="搜索教师姓名、电话、邮箱..."
                  value={searchTerm}
                  onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                  className="w-full pl-9 pr-4 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </div>
              <div className="flex gap-1.5 overflow-x-auto shrink-0" role="tablist" aria-label="教师状态">
                {[['all','全部'],['active','在职'],['inactive','离职'],['other','状态异常']].map(([key,label]) => (
                  <button key={key} type="button" role="tab" aria-selected={statusTab === key}
                    onClick={() => { setStatusTab(key); setPage(1); }}
                    className={`px-3 py-1.5 rounded-full text-[13px] whitespace-nowrap transition-colors ${statusTab === key ? 'bg-primary-600 text-white font-semibold' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="shrink-0">
                <OrgFilter 
                  selectedOrg={selectedOrg} 
                  onChange={(orgId) => {
                    setSelectedOrgState(orgId);
                    setSelectedOrg(orgId);
                    setPage(1);
                    loadTeachers(orgId);
                  }}
                />
              </div>
            </div>
          </Card>

          <ListState loading={loading} error={loadError} onRetry={() => loadTeachers()}
            skeleton={(
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="bg-white border border-gray-100 rounded-xl p-5 h-44"></div>
              ))}
            </div>
            )}>
            <>
              {/* 在职教师 */}
              {(statusTab === 'all' || statusTab === 'active') && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-gray-900">在职教师</h2>
                  <Badge variant="success">{activeTotal}</Badge>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {activeTeachers.map(teacher => (
                    <TeacherCard key={teacher.id} {...cardProps(teacher)} />
                  ))}
                </div>
                {activeTeachers.length === 0 && (
                  <Card className="p-8 text-center text-gray-400">
                    暂无匹配的在职教师
                  </Card>
                )}
              </div>
              )}

              {/* 离职教师 */}
              {(statusTab === 'all' || statusTab === 'inactive') && inactiveTotal > 0 && (
                <div className="space-y-3 pt-4">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-gray-400">离职教师</h2>
                    <Badge variant="default">{inactiveTotal}</Badge>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 opacity-75">
                    {inactiveTeachers.map(teacher => (
                      <TeacherCard key={teacher.id} {...cardProps(teacher)} />
                    ))}
                  </div>
                </div>
              )}
              {/* 状态异常教师：不静默消失，单独列出便于发现脏数据 */}
              {(statusTab === 'all' || statusTab === 'other') && otherTotal > 0 && (
                <div className="space-y-3 pt-4">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-rose-600">状态异常</h2>
                    <Badge variant="default">{otherTotal}</Badge>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {otherTeachers.map(teacher => (
                      <TeacherCard key={teacher.id} {...cardProps(teacher)} />
                    ))}
                  </div>
                </div>
              )}

              {statusTab === 'inactive' && inactiveTotal === 0 && (
                <Card className="p-8 text-center text-gray-400">暂无匹配的离职教师</Card>
              )}
              {statusTab === 'other' && otherTotal === 0 && (
                <Card className="p-8 text-center text-gray-400">暂无状态异常教师</Card>
              )}
              {otherTotal > 0 && (statusTab === 'all' || statusTab === 'other') && (
                <p className="text-xs text-gray-400">状态异常教师单独成组不消失，点编辑修正状态。</p>
              )}

              {/* 分页 */}
              {tabTeachers.length > PAGE_SIZE && (
                <div className="flex items-center justify-between gap-3 pt-2 text-sm text-gray-500">
                  <span>共 {tabTeachers.length} 名 · 第 {safePage}/{totalPages} 页</span>
                  <span className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} className="bg-white">上一页</Button>
                    <Button variant="outline" size="sm" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)} className="bg-white">下一页</Button>
                  </span>
                </div>
              )}
            </>
          </ListState>

      {/* 删除教师确认：展示未来课/账号去留；预检 409 blockers 逐条展示并拦截 */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="p-6 pb-2">
              <h2 className="text-lg font-bold text-gray-900">删除教师「{deleteTarget.name}」？</h2>
              <p className="text-gray-500 text-sm mt-2">
                只删除该教师档案本身；已排课程、历史反馈与薪资结算记录不会随之删除，会保留为无教师归属的历史数据。此操作不可撤销。
              </p>
              {summaryLoaded && (summaryByTeacher[String(deleteTarget.id)]?.future || 0) > 0 && (
                <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3">
                  该教师还有 {summaryByTeacher[String(deleteTarget.id)].future} 节今天及以后的待上课程，删除后这些课将无教师归属，请先改派或取消。
                </p>
              )}
              <p className="text-sm text-gray-500 mt-3">
                {accountsError
                  ? '登录账号状态加载失败，无法确认该教师是否已开通账号。'
                  : accountOf(deleteTarget)
                    ? `该教师已开通登录账号「${accountOf(deleteTarget).username}」，删除档案后账号将一并停用。`
                    : '该教师未开通登录账号。'}
              </p>
              {deleteError && (
                <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 mt-3">
                  <p>{deleteError}</p>
                  {deleteBlockers.length > 0 && (
                    <ul className="list-disc pl-5 mt-1 space-y-0.5">
                      {deleteBlockers.map((b, i) => <li key={i}>{formatBlocker(b)}</li>)}
                    </ul>
                  )}
                </div>
              )}
            </div>
            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3">
              <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleting} className="flex-1 bg-white">取消</Button>
              <Button onClick={confirmDelete} disabled={deleting || deleteBlockers.length > 0} className="flex-1 bg-rose-600 hover:bg-rose-700 text-white">
                {deleting ? '删除中...' : deleteBlockers.length > 0 ? '已被预检拦截' : '确认删除'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 添加/编辑教师弹窗 */}
      {showModal && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
              <h2 className="text-xl font-bold text-gray-800">
                {editingTeacher ? '编辑教师资料' : '添加新教师'}
              </h2>
              <button
                onClick={closeModal}
                disabled={submitting}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 transition-colors disabled:opacity-50"
              >
                关闭
              </button>
            </div>

            <form id="teacher-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
              {submitError && (
                <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  <p>{submitError}</p>
                  {versionConflict && (
                    <button type="button" className="mt-1 font-medium underline" onClick={() => { closeModal(); loadTeachers(); }}>
                      刷新教师列表{versionConflict.currentVersion != null ? `（当前版本 ${versionConflict.currentVersion}）` : ''}
                    </button>
                  )}
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">教师姓名 *</label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  placeholder="如：Sarah Teacher"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">联系电话</label>
                  <input
                    type="tel"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="手机号"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">电子邮箱</label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="name@example.com"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">可授科目（英文逗号分隔）</label>
                <input
                  type="text"
                  value={formData.subjects}
                  onChange={(e) => setFormData({ ...formData, subjects: e.target.value })}
                  placeholder="例如: 少儿英语, 自然拼读, 口语"
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">课酬（₱/节）</label>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-gray-500 mb-1">50 分钟课</label>
                    <input
                      type="number" min="0" step="0.01" inputMode="decimal"
                      value={formData.hourly_rate}
                      onChange={(e) => setFormData({ ...formData, hourly_rate: e.target.value })}
                      className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                      placeholder="未设默认 ₱150"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-500 mb-1">25 分钟课</label>
                    <input
                      type="number" min="0" step="0.01" inputMode="decimal"
                      value={formData.hourly_rate_25}
                      onChange={(e) => setFormData({ ...formData, hourly_rate_25: e.target.value })}
                      className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                      placeholder="未设默认 ₱70"
                    />
                  </div>
                </div>
                <p className="text-xs text-gray-400 mt-1">未设=按默认 50 分钟 ₱150 / 25 分钟 ₱70 结算；填写后按填写值，清空恢复默认。25 分钟价不能高于 50 分钟价。</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">在职状态</label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                >
                  {!['active', 'inactive'].includes(formData.status) && (
                    <option value={formData.status}>未知状态（{formData.status || '未填写'}）— 请重新选择</option>
                  )}
                  <option value="active">在职</option>
                  <option value="inactive">离职</option>
                </select>
                {formData.status === 'inactive' && editingTeacher && summaryLoaded
                  && (summaryByTeacher[String(editingTeacher.id)]?.future || 0) > 0 && (
                  <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
                    该教师还有 {summaryByTeacher[String(editingTeacher.id)].future} 节今天及以后的待上课程。设为离职后将不可再排新课、登录账号会被停用，已排课程请先改派或取消。
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">备注说明</label>
                <textarea
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  rows={2}
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 resize-none"
                  placeholder="教学特长、可用时间段等备注..."
                />
              </div>

              {!editingTeacher && (
                <div className="p-3 border border-gray-200 rounded-lg bg-gray-50/50 space-y-3">
                  <p className="text-sm font-medium text-gray-700">登录账号（可选，填了才开通）</p>
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text" value={accountForm.username}
                      onChange={(e) => setAccountForm({ ...accountForm, username: e.target.value })}
                      className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                      placeholder="用户名（3-32 位字母数字 ._-）"
                    />
                    <PasswordInput
                      value={accountForm.password} autoComplete="new-password"
                      onChange={(e) => setAccountForm({ ...accountForm, password: e.target.value })}
                      className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                      placeholder="初始密码（至少10位含字母数字）"
                    />
                  </div>
                </div>
              )}

              {/* 所属机构 — 多选 checkbox */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  所属授课校区 / 机构 <span className="text-rose-500">*</span>
                  <span className="text-xs text-gray-400 font-normal ml-2">（教师将出现在所选机构的排课选项中）</span>
                </label>
                <div className="flex flex-wrap gap-2 p-3 border border-gray-200 rounded-lg bg-gray-50/50">
                  {orgs.map(org => {
                    const checked = formData.organization_ids.includes(parseInt(org.id));
                    return (
                      <label
                        key={org.id}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg cursor-pointer border text-xs font-medium transition-all ${
                          checked
                            ? 'bg-primary-50 border-primary-300 text-primary-700 shadow-xs'
                            : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOrg(org.id)}
                          className="w-3.5 h-3.5 accent-primary-600 rounded"
                        />
                        <span>{org.name}</span>
                      </label>
                    );
                  })}
                  {orgs.length === 0 && orgsLoading && (
                    <span className="text-gray-400 text-xs">加载机构中...</span>
                  )}
                  {orgs.length === 0 && !orgsLoading && orgsError && (
                    <span className="text-rose-600 text-xs">
                      机构列表加载失败：{orgsError}
                      <button type="button" onClick={loadOrgs} className="ml-2 font-medium underline">重试</button>
                    </span>
                  )}
                  {orgs.length === 0 && !orgsLoading && !orgsError && (
                    <span className="text-gray-400 text-xs">暂无机构，请先在机构管理中创建</span>
                  )}
                </div>
              </div>
            </form>

            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3 shrink-0">
              <Button
                variant="outline"
                type="button"
                onClick={closeModal}
                disabled={submitting}
                className="flex-1 bg-white"
              >
                取消
              </Button>
              <Button
                type="submit"
                form="teacher-form"
                disabled={submitting}
                className="flex-1"
              >
                {submitting ? '保存中...' : '保存教师'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {/* 软查重确认：疑似同一教师，确认后带 confirm_duplicate 重发 */}
      {duplicateConfirm && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="p-6 pb-2">
              <h2 className="text-lg font-bold text-gray-900">疑似重复教师</h2>
              <p className="text-gray-500 text-sm mt-2">
                {duplicateConfirm.message || '已存在同名/同联系方式的教师'}
                {duplicateConfirm.existingId != null ? `（已有教师 ID ${duplicateConfirm.existingId}）` : ''}
                。继续创建会把课程与薪资拆到两个教师档案，确认是不同人再继续。
              </p>
            </div>
            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3">
              <Button variant="outline" disabled={submitting} onClick={() => setDuplicateConfirm(null)} className="flex-1 bg-white">取消</Button>
              <Button disabled={submitting} onClick={() => doSubmit({ ...duplicateConfirm.teacherData, confirm_duplicate: true })} className="flex-1">
                {submitting ? '创建中...' : '确认是不同人，继续创建'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </PageShell>
  );
}

function TeacherCard({ teacher, onEdit, onDelete, orgs, account, accountsError, onRetryAccounts, onAccountChanged, summary, canWrite }) {
  // summary 为 null 表示摘要未加载/加载失败：显「—」不编 0
  const getOrgNames = () => {
    const ids = teacher.organization_ids || (teacher.organization_id ? [teacher.organization_id] : []);
    if (ids.length === 0) return ['未分配机构'];
    return ids.map(id => {
      const org = orgs?.find(o => String(o.id) === String(id));
      return org ? org.name : `机构 ${id}`;
    });
  };
  const statusBadge = teacher.status === 'active'
    ? { variant: 'success', label: '在职' }
    : teacher.status === 'inactive'
      ? { variant: 'default', label: '离职' }
      : { variant: 'default', label: `未知状态（${teacher.status || '未填写'}）` };


  const orgNames = getOrgNames();

  return (
    <Card className="p-4 rounded-2xl hover:shadow-md transition-shadow relative group">
      <div className="flex justify-between items-start mb-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 shrink-0 bg-gradient-to-br from-primary-100 to-primary-50 text-primary-700 rounded-full flex items-center justify-center font-bold text-sm">
            {teacher.name ? teacher.name.slice(0, 2).toUpperCase() : <User className="w-5 h-5" />}
          </div>
          <div>
            <h3 className="font-bold text-gray-900 text-sm flex items-center gap-1.5">{teacher.status === 'active' && <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />}{teacher.name}</h3>
            <div className="flex items-center gap-1.5 flex-wrap mt-1">
              <Badge variant={statusBadge.variant} size="sm">
                {statusBadge.label}
              </Badge>
              {orgNames.map((name, i) => (
                <Badge key={i} variant="primary" size="sm">
                  {name}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        {canWrite && (
        <div className="flex items-center gap-1">
          {/* 教师门户链接 */}
          <Link
            to={`/teacher/${teacher.id}`}
            className="p-1.5 hover:bg-primary-50 text-gray-400 hover:text-primary-600 rounded-lg transition-colors"
            title="打开教师独立工作台"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>

          {/* 编辑按钮 */}
          <button
            onClick={() => onEdit(teacher)}
            className="p-1.5 hover:bg-gray-100 text-gray-400 hover:text-gray-700 rounded-lg transition-colors"
            title="编辑"
          >
            <Edit2 className="w-3.5 h-3.5" />
          </button>

          {/* 删除按钮 */}
          <button
            onClick={() => onDelete(teacher)}
            className="p-1.5 hover:bg-rose-50 text-gray-400 hover:text-rose-600 rounded-lg transition-colors"
            title="删除"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
        )}
      </div>

      <div className="space-y-1.5 text-[13px] text-gray-600 mt-3">
        {(canWrite || teacher.phone) && (
          <div className="flex items-center gap-2">
            <Phone className="w-3.5 h-3.5 text-gray-400 shrink-0" />
            <span className={teacher.phone ? '' : 'text-gray-300'}>{teacher.phone || '— 未填写'}</span>
          </div>
        )}
        {(canWrite || teacher.email) && (
          <div className="flex items-center gap-2">
            <Mail className="w-3.5 h-3.5 text-gray-400 shrink-0" />
            <span className={`truncate ${teacher.email ? '' : 'text-gray-300'}`}>{teacher.email || '— 未填写'}</span>
          </div>
        )}
        {(canWrite || teacher.subjects?.length > 0) && (
          <div className="flex items-center gap-2">
            <BookOpen className="w-3.5 h-3.5 text-gray-400 shrink-0" />
            <span className={`truncate ${teacher.subjects?.length > 0 ? '' : 'text-gray-300'}`}>{teacher.subjects?.length > 0 ? teacher.subjects.join(', ') : '— 未填写'}</span>
          </div>
        )}
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-[10px] bg-gray-50 py-2">
          <div className="text-base font-bold text-gray-900">{summary ? summary.today : '—'}</div>
          <div className="text-[11px] text-gray-500">今日课</div>
        </div>
        <div className={`rounded-[10px] py-2 ${summary && summary.pendingFeedback > 0 ? 'bg-red-50' : 'bg-gray-50'}`}>
          <div className={`text-sm font-bold ${summary && summary.pendingFeedback > 0 ? 'text-red-600' : 'text-gray-900'}`}>{summary ? summary.pendingFeedback : '—'}</div>
          <div className="text-[11px] text-gray-500">待反馈</div>
        </div>
        <div className={`rounded-[10px] py-2 ${summary && summary.noLink > 0 ? 'bg-amber-50' : 'bg-gray-50'}`}>
          <div className={`text-sm font-bold ${summary && summary.noLink > 0 ? 'text-amber-600' : 'text-gray-900'}`}>{summary ? summary.noLink : '—'}</div>
          <div className="text-[11px] text-gray-500">未填链接</div>
        </div>
      </div>

      {teacher.status === 'inactive' && summary && summary.future > 0 && (
        <p className="mt-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
          离职教师仍有 {summary.future} 节今天及以后的待上课程，请改派或取消。
        </p>
      )}

      {canWrite && (
        <p className="mt-3 pt-2.5 border-t border-dashed border-gray-200 text-xs text-gray-500">
          课酬 50 分钟 ₱{teacher.hourly_rate ?? `${DEFAULT_RATE_50}（默认）`} · 25 分钟 ₱{teacher.hourly_rate_25 ?? `${DEFAULT_RATE_25}（默认）`}
        </p>
      )}

      {canWrite && (
        <Link
          to={`/teacher/${teacher.id}`}
          className="mt-3 flex items-center justify-center gap-2 w-full py-2 rounded-lg border-[1.5px] border-primary-600 text-primary-700 text-sm font-semibold hover:bg-primary-50 transition-colors focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
        >
          进入教师门户
          <ExternalLink className="w-4 h-4" aria-hidden="true" />
        </Link>
      )}

      {canWrite && (accountsError ? (
        <p className="mt-3 pt-3 border-t border-gray-100 text-xs text-amber-700">
          账号状态加载失败（不代表未开通）
          <button type="button" onClick={onRetryAccounts} className="ml-2 font-medium underline">重试</button>
        </p>
      ) : (
        <AccountManager role="teacher" ownerId={teacher.id} ownerName={teacher.name} account={account} onChanged={onAccountChanged} />
      ))}

      {teacher.notes && (
        <p className="mt-2 text-xs text-gray-400 bg-gray-50 p-2 rounded line-clamp-1">
          {teacher.notes}
        </p>
      )}
    </Card>
  );
}
