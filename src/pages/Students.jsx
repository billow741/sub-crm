import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Search, Plus, Edit, Trash2, Loader2, User } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { studentOps, classOps, leadOps, paymentOps } from '../store';
import OrgFilter from '../components/OrgFilter';
import { setSelectedOrg, organizationOps, getSelectedOrg, getUserRole } from '../store/api';
import { Card, CardContent } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import ListState from '../components/ListState';
import { showToast } from '../components/toast';
import { PageShell, PageHeader } from '../components/PageShell';
import { useDialogA11y } from '../components/Modal';
import {
  GENDER_OPTIONS, STUDENT_STATUS_OPTIONS, normalizeGender, genderLabel,
  studentStatusLabel, isKnownStudentStatus, validateStudentForm,
  personalRemaining, orgRemaining, totalRemainingHours, isLowHours, LOW_HOURS_THRESHOLD,
  errorBlockers, formatBlocker, duplicateExistingStudentId, isDuplicateStudentError,
  TIMEZONE_OPTIONS, resolveTimezone, timezoneFormFields, isVersionConflictError,
  versionConflictCurrentVersion,
} from '../utils/studentForm';

const PAGE_SIZE = 20;
const STATUS_ORDER = { active: 0, inactive: 1, graduated: 2 };

const EMPTY_FORM = { name: '', english_name: '', gender: '', phone: '', email: '', age: '', grade: '', parentName: '', notes: '', status: 'active', organization_id: '', birth_date: '', parent_phone: '', parent_relation: '', timezone: '', timezone_custom: '' };

export default function Students() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 300);
    return () => clearTimeout(t);
  }, [searchTerm]);
  const [statusFilter, setStatusFilter] = useState('active');
  const [sortKey, setSortKey] = useState('name'); // name | remaining | status
  const [sortDir, setSortDir] = useState('asc');
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [debouncedSearch, statusFilter, sortKey, sortDir]);
  const [lowOnly, setLowOnly] = useState(searchParams.get('low') === '1');
  const [nextClass, setNextClass] = useState({}); // student_id -> {date,start_time,teacher_name}
  const [nextClassError, setNextClassError] = useState(false);
  const loadNextClass = useCallback(() => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
    classOps.getAll({ date_from: today, status: 'scheduled' })
      .then((rows) => {
        const map = {};
        const nowStr = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).format(new Date()).slice(0, 16);
        (Array.isArray(rows) ? rows : [])
          .filter((c) => !c.start_time || `${c.date} ${String(c.start_time).slice(0, 5)}` > nowStr)
          .sort((a, b) => `${a.date} ${a.start_time || ''}`.localeCompare(`${b.date} ${b.start_time || ''}`))
          .forEach((c) => { if (!map[c.student_id]) map[c.student_id] = c; });
        setNextClass(map); setNextClassError(false);
      })
      .catch(() => setNextClassError(true)); // 失败显式报错可重试，不编下节课
  }, []);
  useEffect(() => { loadNextClass(); }, [loadNextClass]);
  // 机构筛选与 X-Organization-Id 请求头同源：初始值取请求头当前值，变更时双写
  const [selectedOrg, setSelectedOrgState] = useState(() => getSelectedOrg() || '');
  const role = getUserRole() || '';
  const canWrite = role === 'admin' || role === 'org'; // parent/teacher 无写权限
  const canDelete = role === 'admin'; // 删除仅 admin
  const [showModal, setShowModal] = useState(searchParams.get('action') === 'add');
  const studentModalRef = useRef(null);
  useDialogA11y(showModal, useCallback(() => setShowModal(false), []), studentModalRef);
  const [editingStudent, setEditingStudent] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [orgs, setOrgs] = useState([]);
  const [orgsError, setOrgsError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null); // {student, classes, payments, error, loading, blockers, deleteError, deleting}
  const [submitError, setSubmitError] = useState(''); // 保存失败在弹窗内显式展示，不只靠 toast
  const [duplicateConfirm, setDuplicateConfirm] = useState(null); // {apiData, existingId, message} 软查重确认后 confirm_duplicate 重发
  const [statusForce, setStatusForce] = useState(null); // {apiData, fromStatus, toStatus, message, reason} 状态流转 409 后 admin force 确认
  const [versionConflict, setVersionConflict] = useState(false); // 乐观锁 409：提示刷新，不覆盖他人修改
  const [formData, setFormData] = useState({
    name: searchParams.get('name') || '',
    english_name: searchParams.get('english_name') || '',
    gender: normalizeGender(searchParams.get('gender') || ''),
    phone: searchParams.get('phone') || '',
    email: searchParams.get('email') || '',
    age: searchParams.get('age') || '',
    grade: '',
    parentName: '',
    notes: searchParams.get('notes') || '',
    status: 'active',
    organization_id: '',
    birth_date: '', parent_phone: '', parent_relation: '', timezone: '', timezone_custom: '',
  });

  // 当路由参数带有 action=add 时（例如从线索一键转为学员），自动填入并弹出新增窗口
  useEffect(() => {
    if (searchParams.get('action') === 'add') {
      setFormData(prev => ({
        ...prev,
        name: searchParams.get('name') || prev.name,
        english_name: searchParams.get('english_name') || prev.english_name,
        gender: normalizeGender(searchParams.get('gender') || prev.gender),
        phone: searchParams.get('phone') || prev.phone,
        email: searchParams.get('email') || prev.email,
        age: searchParams.get('age') || prev.age,
        notes: searchParams.get('notes') || prev.notes,
      }));
      setEditingStudent(null);
      setShowModal(true);
    }
  }, [searchParams]);

  // 加载机构列表（用于新增/编辑弹窗中的机构选择）；失败显式报错可重试，不静默吞错
  const loadOrgs = useCallback(() => {
    setOrgsError('');
    organizationOps.getAll()
      .then(data => setOrgs(Array.isArray(data) ? data : []))
      .catch((e) => setOrgsError(e.message || '机构列表加载失败'));
  }, []);
  useEffect(() => { loadOrgs(); }, [loadOrgs]);

  // orgId → orgName 映射
  // 未知/未分配机构不掩盖成「总部」
  const getOrgName = (orgId) => {
    if (!orgId) return '未分配机构';
    const org = orgs.find(o => String(o.id) === String(orgId));
    if (org) return org.name;
    return orgsError ? `机构未知（#${orgId}，列表加载失败）` : `未知机构（#${orgId}）`;
  };

  const loadStudents = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError('');
      const params = {};
      if (debouncedSearch) params.search = debouncedSearch;
      // 状态改前端过滤：默认只看学习中时能准确提示暂停/结课人数，不再藏人
      if (selectedOrg) params.org_id = selectedOrg;
      // 分页拉全（原 getPaginated(1,100) 超 100 名静默截断）
      const result = await studentOps.getAll(params);
      setStudents(Array.isArray(result) ? result : []);
    } catch (error) {
      console.error('加载学生失败:', error);
      setStudents([]);
      setLoadError(error.message || '加载学生失败');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, selectedOrg]);

  useEffect(() => {
    loadStudents();
  }, [loadStudents]);

  // 实际提交（查重确认/状态强制确认重发共用）；新错误码在此分流，不静默
  const doSubmitStudent = async (apiData) => {
    try {
      setSubmitting(true);
      setSubmitError('');
      if (editingStudent) {
        await studentOps.update(editingStudent.id, apiData);
      } else {
        const created = await studentOps.add(apiData);
        const leadId = searchParams.get('lead_id');
        if (leadId && created?.id) {
          try {
            await leadOps.update(leadId, { status: 'converted', student_id: created.id });
            showToast('学员已创建，线索已标记已转化', 'success');
          } catch (e) {
            showToast('学员已创建，但线索转化回写失败：' + e.message, 'error');
          }
          setSearchParams({}, { replace: true });
        }
      }
      setDuplicateConfirm(null);
      setStatusForce(null);
      setShowModal(false);
      setEditingStudent(null);
      setFormData(EMPTY_FORM);
      loadStudents();
    } catch (error) {
      console.error('保存学生失败:', error);
      // 软查重 409：弹窗确认后带 confirm_duplicate:true 重发同一份数据
      if (!editingStudent && !apiData.confirm_duplicate && isDuplicateStudentError(error)) {
        setDuplicateConfirm({ apiData, existingId: duplicateExistingStudentId(error), message: error.message || '疑似与已有学员重复' });
        return;
      }
      // 乐观锁 409：资料已被他人修改，提示刷新后重编，不盲写覆盖
      if (editingStudent && isVersionConflictError(error)) {
        setVersionConflict(true);
        const cur = versionConflictCurrentVersion(error);
        const msg = '资料已被他人修改（409）' + (cur != null ? `，当前版本 ${cur}` : '')
          + '，请刷新列表后重新打开编辑，避免覆盖最新资料。';
        setSubmitError(msg);
        showToast(msg, 'error');
        return;
      }
      // 状态流转 409：仅状态确有变更时进入强制确认；org 无强制权限，显式报错不给假入口
      if (editingStudent && error.status === 409 && !apiData.force_status
        && apiData.status !== (editingStudent.status || 'active')) {
        if (role === 'admin') {
          setStatusForce({
            apiData, fromStatus: editingStudent.status || 'active', toStatus: apiData.status,
            message: error.message || '该状态流转被后端拦截', reason: '',
          });
        } else {
          const msg = `状态变更被后端拒绝（409）：${error.message || '不允许的状态流转'}。机构账号无强制变更权限，请联系管理员处理。`;
          setSubmitError(msg);
          showToast(msg, 'error');
        }
        return;
      }
      const msg = (error.status === 403 ? '无权限（403）：' : '保存失败：') + (error.message || '未知错误');
      setSubmitError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canWrite) { showToast('当前角色无学生写权限', 'error'); return; }
    const formError = validateStudentForm(formData);
    if (formError) { setSubmitError(formError); showToast(formError, 'error'); return; }
    // 机构必填：org 角色锁定本机构；admin 必须显式选择，不再兜底 1 号机构
    const orgId = role === 'org'
      ? (editingStudent?.organization_id || selectedOrg || '')
      : formData.organization_id;
    if (!orgId) { setSubmitError('所属机构必填，请选择机构'); showToast('所属机构必填，请选择机构', 'error'); return; }
    if (role !== 'org' && orgsError) { setSubmitError('机构列表加载失败，请重试加载后再保存'); showToast('机构列表加载失败，请重试加载后再保存', 'error'); return; }
    await doSubmitStudent({
      name: formData.name.trim(),
      english_name: formData.english_name?.trim() || null,
      gender: normalizeGender(formData.gender) || null,
      phone: formData.phone || null,
      email: formData.email || null,
      age: formData.age ? parseInt(formData.age) : null,
      grade: formData.grade || null,
      parent_name: formData.parentName || null,
      notes: formData.notes || null,
      status: formData.status || 'active',
      organization_id: parseInt(orgId),
      birth_date: formData.birth_date || null,
      parent_phone: formData.parent_phone?.trim() || null,
      parent_relation: formData.parent_relation?.trim() || null,
      timezone: resolveTimezone(formData) || null,
      ...(editingStudent && editingStudent.version != null ? { version: editingStudent.version } : {}),
    });
  };

  const openAdd = () => {
    setSubmitError(''); setDuplicateConfirm(null); setStatusForce(null); setVersionConflict(false);
    setEditingStudent(null);
    // 新增默认机构只预填当前筛选机构（仍须确认），不兜底 1
    setFormData({ ...EMPTY_FORM, organization_id: role === 'org' ? (selectedOrg || '') : (selectedOrg || '') });
    setShowModal(true);
  };

  const handleEdit = (student) => {
    setSubmitError(''); setDuplicateConfirm(null); setStatusForce(null); setVersionConflict(false);
    setEditingStudent(student);
    setFormData({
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
      organization_id: student.organization_id ? String(student.organization_id) : '',
      birth_date: student.birth_date ? String(student.birth_date).slice(0, 10) : '',
      parent_phone: student.parent_phone || '',
      parent_relation: student.parent_relation || '',
      ...timezoneFormFields(student.timezone),
    });
    setShowModal(true);
  };

  // 删除确认先拉关联数据（课程/付款计数 + 双池余额），看清影响再删；拉取失败不许盲删
  const handleDelete = async (student) => {
    if (!canDelete) { showToast('仅管理员可删除学生', 'error'); return; }
    setDeleteTarget({ student, classes: null, payments: null, error: '', loading: true, confirmText: '', blockers: [], deleteError: '', deleting: false });
    try {
      const [classesData, paymentsData] = await Promise.all([
        classOps.getByStudent(student.id),
        paymentOps.getByStudent(student.id),
      ]);
      setDeleteTarget((prev) => prev && prev.student.id === student.id
        ? { ...prev, classes: Array.isArray(classesData) ? classesData : [], payments: Array.isArray(paymentsData) ? paymentsData : [], loading: false }
        : prev);
    } catch (error) {
      setDeleteTarget((prev) => prev && prev.student.id === student.id
        ? { ...prev, error: error.message || '关联数据加载失败', loading: false }
        : prev);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteTarget.confirmText !== 'DELETE' || deleteTarget.error || deleteTarget.loading || deleteTarget.deleting) return;
    setDeleteTarget((prev) => (prev ? { ...prev, deleting: true, deleteError: '', blockers: [] } : prev));
    try {
      await studentOps.delete(deleteTarget.student.id);
      showToast('学生已删除', 'success');
      setDeleteTarget(null);
      loadStudents();
    } catch (error) {
      // 删除预检 409：blockers 明细留在弹窗内逐条展示，禁止再盲点删除
      const blockers = errorBlockers(error);
      const msg = error.status === 409
        ? `删除被后端预检拦截（409）：${error.message || '仍有关联数据'}`
        : (error.status === 403 ? '无权限删除（403）：' : '删除失败：') + (error.message || '未知错误');
      setDeleteTarget((prev) => (prev ? { ...prev, deleting: false, blockers, deleteError: msg, confirmText: '' } : prev));
      showToast(msg, 'error');
    }
  };

  // 搜索只走后端（防抖后），前端不再二次过滤，避免双重过滤计数错
  const filteredStudents = useMemo(() => {
    const rows = students.filter((st) => {
      const matchesStatus = statusFilter === 'all' || st.status === statusFilter;
      const matchesLow = !lowOnly || isLowHours(st); // 双池合计 ≤3，与标红边界一致
      return matchesStatus && matchesLow;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (sortKey === 'remaining') return dir * (totalRemainingHours(a) - totalRemainingHours(b));
      if (sortKey === 'status') return dir * ((STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9))
        || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
      return dir * String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
    });
    return rows;
  }, [students, statusFilter, lowOnly, sortKey, sortDir]);
  const pausedCount = students.filter((st) => st.status === 'inactive').length;
  const graduatedCount = students.filter((st) => st.status === 'graduated').length;
  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedStudents = filteredStudents.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const getStudentRemaining = (student) => totalRemainingHours(student); // 个人池 + 机构池

  const getGenderBadge = (gender) => {
    const n = normalizeGender(gender);
    if (n === 'male') return <Badge variant="primary">男</Badge>;
    if (n === 'female') return <Badge variant="danger" className="bg-pink-50 text-pink-700">女</Badge>;
    if (gender) return <Badge variant="default">{genderLabel(gender)}</Badge>;
    return null;
  };

  return (
    <PageShell>
      <PageHeader
        title="学生管理"
        subtitle={`筛选后 ${filteredStudents.length} 名（当前范围共 ${students.length} 名）`}
        actions={canWrite ? (
          <Button onClick={openAdd} className="w-full sm:w-auto">
            <Plus size={20} className="mr-2" aria-hidden="true" />
            添加学生
          </Button>
        ) : null}
      />

      {orgsError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700">
          <span>机构列表加载失败：{orgsError}（机构名与新增/编辑的机构选择暂不可用）</span>
          <button type="button" onClick={loadOrgs} className="font-medium underline">重试</button>
        </div>
      )}
      {nextClassError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">
          <span>下节课数据加载失败，列表中「—」不代表没有排课。</span>
          <button type="button" onClick={loadNextClass} className="font-medium underline">重试</button>
        </div>
      )}

      {/* 搜索筛选 */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} aria-hidden="true" />
          <input
            type="text"
            placeholder="搜索学生姓名或电话..." aria-label="搜索学生"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow"
          />
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <OrgFilter 
            selectedOrg={selectedOrg} 
            onChange={(orgId) => { setSelectedOrgState(orgId); setSelectedOrg(orgId); setPage(1); }} 
            className="w-full sm:w-auto focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
          />
          <button type="button" onClick={() => { setLowOnly((v) => !v); setPage(1); }} aria-pressed={lowOnly}
            title={`双池剩余合计 ≤${LOW_HOURS_THRESHOLD}（含 ≤0）`}
            className={`px-4 py-2 rounded-lg border text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${lowOnly ? 'bg-danger-500 text-white border-danger-500' : 'bg-white text-gray-600 border-gray-200 hover:border-danger-300'}`}>
            低课时 ≤{LOW_HOURS_THRESHOLD}
          </button>
          <select aria-label="按状态筛选"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-auto px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow bg-white"
          >
            <option value="all">全部状态</option>
            <option value="active">学习中</option>
            <option value="inactive">已暂停</option>
            <option value="graduated">已结课</option>
          </select>
          <div className="flex gap-2">
            <select aria-label="排序方式" value={sortKey} onChange={(e) => setSortKey(e.target.value)}
              className="flex-1 sm:flex-none px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white">
              <option value="name">按姓名</option>
              <option value="remaining">按剩余课时</option>
              <option value="status">按状态</option>
            </select>
            <button type="button" aria-label={sortDir === 'asc' ? '升序，点按切换降序' : '降序，点按切换升序'}
              onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              className="min-h-[44px] px-3 py-2 rounded-lg border border-gray-200 bg-white text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
              {sortDir === 'asc' ? '↑' : '↓'}
            </button>
          </div>
        </div>
      </div>

      {statusFilter === 'active' && (pausedCount > 0 || graduatedCount > 0) && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm text-gray-600">
          <span>当前只看学习中，另有已暂停 {pausedCount} 名、已结课 {graduatedCount} 名未显示。</span>
          <button type="button" onClick={() => setStatusFilter('all')} className="min-h-[44px] font-medium text-primary-600 underline">查看全部</button>
        </div>
      )}

      <Card className="overflow-hidden">
        <ListState loading={loading} error={loadError} empty={filteredStudents.length === 0}
          emptyText={debouncedSearch ? '未找到匹配的学生' : '暂无学生数据'} onRetry={loadStudents}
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
          {/* 移动端卡片：关键列一屏看全，不横滑，下节课保留 */}
          <ul className="md:hidden divide-y divide-gray-100" aria-label="学生列表">
            {pagedStudents.map((student) => {
              const remaining = getStudentRemaining(student);
              const nc = nextClass[student.id];
              return (
                <li key={student.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <Link to={`/students/${student.id}`} className="min-w-0 font-medium text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded">
                      <span className="truncate block">{student.name}{student.english_name ? ` · ${student.english_name}` : ''}</span>
                      <span className="text-xs font-normal text-gray-500">{getOrgName(student.organization_id)}{student.grade ? ` · ${student.grade}` : ''}</span>
                    </Link>
                    <Badge variant={student.status === 'active' ? 'success' : student.status === 'inactive' ? 'default' : student.status === 'graduated' ? 'primary' : 'danger'}>
                      {studentStatusLabel(student.status)}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600">
                    <span>剩余 <strong className={remaining <= LOW_HOURS_THRESHOLD ? 'text-danger-500' : 'text-gray-800'}>{remaining} 节</strong>
                      <span className="text-xs text-gray-500">（个人 {personalRemaining(student)} · 机构 {orgRemaining(student) ?? '未知'}）</span></span>
                    <span>下节课 {nc ? `${nc.date}${nc.start_time ? ` ${String(nc.start_time).slice(0, 5)}` : ''}${nc.teacher_name ? ` · ${nc.teacher_name}` : ''}` : '—'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {student.phone
                      ? <a href={`tel:${student.phone}`} className="min-h-[44px] inline-flex items-center text-sm text-primary-600 underline">{student.phone}</a>
                      : <span className="text-sm text-gray-400">无电话</span>}
                    <span className="flex gap-1">
                      {canWrite && (
                        <button type="button" onClick={() => handleEdit(student)} aria-label={`编辑 ${student.name}`}
                          className="min-h-[44px] min-w-[44px] p-2 text-gray-500 hover:text-primary-600 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
                          <Edit size={18} aria-hidden="true" />
                        </button>
                      )}
                      {canDelete && (
                        <button type="button" onClick={() => handleDelete(student)} aria-label={`删除 ${student.name}`}
                          className="min-h-[44px] min-w-[44px] p-2 text-gray-500 hover:text-danger-600 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-500">
                          <Trash2 size={18} aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm sm:text-base whitespace-nowrap">
              <thead className="bg-gray-50 border-b border-gray-100">
                <tr>
                  <th className="text-left px-4 md:px-6 py-4 font-medium text-gray-500">学生信息</th>
                  <th className="text-left px-4 md:px-6 py-4 font-medium text-gray-500 hidden md:table-cell">所属机构</th>
                  <th className="text-left px-4 md:px-6 py-4 font-medium text-gray-500">联系方式</th>
                  <th className="text-left px-4 md:px-6 py-4 font-medium text-gray-500">剩余课时</th>
                  <th className="text-left px-4 md:px-6 py-4 font-medium text-gray-500">下节课</th>
                  <th className="text-left px-4 md:px-6 py-4 font-medium text-gray-500">状态</th>
                  <th className="text-right px-4 md:px-6 py-4 font-medium text-gray-500 sticky right-0 bg-gray-50 shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.15)]">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {pagedStudents.map((student) => {
                    const remaining = getStudentRemaining(student);
                    return (
                      <tr key={student.id} className="hover:bg-gray-50/50 transition-colors">
                        <td className="px-4 md:px-6 py-4">
                          <Link 
                            to={`/students/${student.id}`} 
                            className="flex items-center gap-3 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded-lg p-1 -ml-1"
                          >
                            <div className="w-10 h-10 bg-primary-100 rounded-full flex items-center justify-center shrink-0 border border-primary-200/50 group-hover:bg-primary-200 transition-colors">
                              <span className="text-primary-700 font-medium">
                                {student.name?.charAt(0) || '学'}
                              </span>
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-gray-800 flex items-center gap-2 group-hover:text-primary-600 transition-colors">
                                <span className="truncate">{student.name}</span>
                                {getGenderBadge(student.gender)}
                              </div>
                              {student.english_name && <div className="text-sm text-gray-500 truncate">{student.english_name}</div>}
                              <div className="text-xs md:text-sm text-gray-500 flex gap-2">
                                {student.grade && <span>等级: {student.grade}</span>}
                                {student.age && <span>年龄: {student.age}岁</span>}
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td className="px-4 md:px-6 py-4 hidden md:table-cell">
                          <Badge variant="primary" className="bg-indigo-50 text-indigo-700">
                            {getOrgName(student.organization_id)}
                          </Badge>
                        </td>
                        <td className="px-4 md:px-6 py-4">
                          {student.phone
                            ? <a href={`tel:${student.phone}`} className="text-primary-600 underline">{student.phone}</a>
                            : <span className="text-gray-400">—</span>}
                          {student.email && <a href={`mailto:${student.email}`} className="block text-xs text-primary-600 underline truncate max-w-[150px]" title={student.email}>{student.email}</a>}
                          {(student.parent_name || student.parentName) && (
                            <div className="text-xs text-gray-500 mt-0.5">家长: {student.parent_name || student.parentName}</div>
                          )}
                        </td>
                        <td className="px-4 md:px-6 py-4">
                          <span className={`font-semibold ${
                            remaining <= LOW_HOURS_THRESHOLD ? 'text-danger-500' : remaining < 10 ? 'text-warning-500' : 'text-success-600'
                          }`}>
                            {remaining} 节
                          </span>
                          <div className="text-xs text-gray-500">
                            个人 {personalRemaining(student)} · 机构 {orgRemaining(student) ?? '未知'}
                          </div>
                        </td>
                        <td className="px-4 md:px-6 py-4">
                          {nextClass[student.id] ? (
                            <span className="text-gray-700">{nextClass[student.id].date}
                              {nextClass[student.id].start_time ? ` ${String(nextClass[student.id].start_time).slice(0, 5)}` : ''}
                              {nextClass[student.id].teacher_name ? <span className="text-gray-500"> · {nextClass[student.id].teacher_name}</span> : null}
                            </span>
                          ) : (
                            <span className="text-gray-500" title={nextClassError ? '下节课加载失败' : '暂无已排课程'}>—</span>
                          )}
                        </td>
                        <td className="px-4 md:px-6 py-4">
                          <Badge variant={
                            student.status === 'active' ? 'success' :
                            student.status === 'inactive' ? 'default' :
                            student.status === 'graduated' ? 'primary' : 'danger'
                          }>
                            {studentStatusLabel(student.status)}
                          </Badge>
                        </td>
                        <td className="px-4 md:px-6 py-4 text-right sticky right-0 bg-white shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.15)]">
                          <div className="flex items-center justify-end gap-1">
                            {canWrite && (
                            <button
                              onClick={() => handleEdit(student)}
                              className="p-2 text-gray-400 hover:text-primary-600 hover:bg-primary-50 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                              aria-label={`编辑 ${student.name}`}
                            >
                              <Edit size={18} aria-hidden="true" />
                            </button>
                            )}
                            {canDelete && (
                            <button
                              onClick={() => handleDelete(student)}
                              className="p-2 text-gray-400 hover:text-danger-600 hover:bg-danger-50 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-500"
                              aria-label={`删除 ${student.name}`}
                            >
                              <Trash2 size={18} aria-hidden="true" />
                            </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          {filteredStudents.length > 0 && (
            <nav aria-label="学生列表分页" className="flex items-center justify-between gap-3 border-t border-gray-100 px-4 py-3 text-sm text-gray-600">
              <span>第 {currentPage} / {totalPages} 页 · 共 {filteredStudents.length} 名</span>
              <span className="flex gap-2">
                <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}
                  className="min-h-[44px] px-4 rounded-lg border border-gray-200 bg-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">上一页</button>
                <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}
                  className="min-h-[44px] px-4 rounded-lg border border-gray-200 bg-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">下一页</button>
              </span>
            </nav>
          )}
        </ListState>
      </Card>

      {/* 弹窗部分可稍后进一步封装 Modal 组件，此处先优化基础样式 */}
      {showModal && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div ref={studentModalRef} role="dialog" aria-modal="true" aria-label={editingStudent ? '编辑学生' : '添加学生'} tabIndex={-1} className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden outline-none">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
              <h2 className="text-xl font-semibold text-gray-800">
                {editingStudent ? '编辑学生' : '添加学生'}
              </h2>
              <button 
                onClick={() => setShowModal(false)}
                className="text-gray-400 hover:text-gray-600 p-2 rounded-lg hover:bg-gray-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-500"
              >
                关闭
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto">
              {submitError && (
                <div role="alert" className="mb-4 rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700">
                  <p>{submitError}</p>
                  {versionConflict && (
                    <button type="button" className="mt-2 min-h-[44px] font-medium underline"
                      onClick={() => { setShowModal(false); setEditingStudent(null); setVersionConflict(false); loadStudents(); }}>
                      刷新列表
                    </button>
                  )}
                </div>
              )}
              <form id="student-form" onSubmit={handleSubmit} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label htmlFor="student-field-0" className="block text-sm font-medium text-gray-700 mb-1">姓名 *</label>
                    <input id="student-field-0"
                      type="text"
                      required
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow"
                    />
                  </div>
                  <div>
                    <label htmlFor="student-field-1" className="block text-sm font-medium text-gray-700 mb-1">英文名</label>
                      <input id="student-field-1"
                      type="text"
                      value={formData.english_name}
                      onChange={(e) => setFormData({ ...formData, english_name: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow"
                      placeholder="如：Alice"
                    />
                  </div>
                  <div>
                    <label htmlFor="student-field-2" className="block text-sm font-medium text-gray-700 mb-1">性别</label>
                    <select id="student-field-2"
                      value={formData.gender}
                      onChange={(e) => setFormData({ ...formData, gender: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                    >
                      <option value="">请选择性别</option>
                      {GENDER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      {formData.gender && !GENDER_OPTIONS.some((o) => o.value === formData.gender) && (
                        <option value={formData.gender}>未知编码（{formData.gender}）</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="student-field-3" className="block text-sm font-medium text-gray-700 mb-1">年龄</label>
                    <input id="student-field-3"
                      type="number" min="1" max="99" step="1"
                      value={formData.age}
                      onChange={(e) => setFormData({ ...formData, age: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                      placeholder="如：7"
                    />
                  </div>
                  <div>
                    <label htmlFor="student-field-4" className="block text-sm font-medium text-gray-700 mb-1">电话</label>
                    <input id="student-field-4"
                      type="tel"
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="student-field-5" className="block text-sm font-medium text-gray-700 mb-1">邮箱</label>
                    <input id="student-field-5"
                      type="email"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="student-field-6" className="block text-sm font-medium text-gray-700 mb-1">等级</label>
                    <select id="student-field-6"
                      value={formData.grade}
                      onChange={(e) => setFormData({ ...formData, grade: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                    >
                      <option value="">请选择等级</option>
                      <option value="Pre-A1">Pre-A1</option>
                      <option value="A1">A1</option>
                      <option value="A2">A2</option>
                      <option value="B1">B1</option>
                      <option value="B2">B2</option>
                      <option value="C1">C1</option>
                      <option value="C2">C2</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="student-field-7" className="block text-sm font-medium text-gray-700 mb-1">状态</label>
                    <select id="student-field-7"
                      value={formData.status || 'active'}
                      onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                    >
                      {STUDENT_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      {formData.status && !isKnownStudentStatus(formData.status) && (
                        <option value={formData.status}>未知状态（{formData.status}）</option>
                      )}
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="student-field-8" className="block text-sm font-medium text-gray-700 mb-1">家长姓名</label>
                  <input id="student-field-8"
                    type="text"
                    value={formData.parentName}
                    onChange={(e) => setFormData({ ...formData, parentName: e.target.value })}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label htmlFor="student-birth-date" className="block text-sm font-medium text-gray-700 mb-1">出生日期</label>
                    <input id="student-birth-date" type="date" value={formData.birth_date}
                      onChange={(e) => setFormData({ ...formData, birth_date: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div>
                    <label htmlFor="student-timezone" className="block text-sm font-medium text-gray-700 mb-1">时区</label>
                    <select id="student-timezone" value={formData.timezone}
                      onChange={(e) => setFormData({ ...formData, timezone: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white">
                      <option value="">未填写</option>
                      {TIMEZONE_OPTIONS.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                      <option value="__custom">自定义…</option>
                    </select>
                    {formData.timezone === '__custom' && (
                      <input type="text" aria-label="自定义时区（IANA 名称）" placeholder="如 Europe/Paris"
                        value={formData.timezone_custom}
                        onChange={(e) => setFormData({ ...formData, timezone_custom: e.target.value })}
                        className="mt-2 w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                    )}
                  </div>
                  <div>
                    <label htmlFor="student-parent-phone" className="block text-sm font-medium text-gray-700 mb-1">家长电话</label>
                    <input id="student-parent-phone" type="tel" value={formData.parent_phone}
                      onChange={(e) => setFormData({ ...formData, parent_phone: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div>
                    <label htmlFor="student-parent-relation" className="block text-sm font-medium text-gray-700 mb-1">与学员关系</label>
                    <input id="student-parent-relation" type="text" placeholder="如：母亲" value={formData.parent_relation}
                      onChange={(e) => setFormData({ ...formData, parent_relation: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
                  </div>
                </div>
                <div>
                  <label htmlFor="student-field-9" className="block text-sm font-medium text-gray-700 mb-1">备注</label>
                  <textarea id="student-field-9"
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    rows={3}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 resize-none"
                  />
                </div>
                
                <div>
                  <label htmlFor="student-field-10" className="block text-sm font-medium text-gray-700 mb-1">所属机构 *</label>
                  {role === 'org' ? (
                    <p className="w-full px-4 py-2.5 border border-gray-200 rounded-lg bg-gray-50 text-gray-600">
                      {getOrgName(editingStudent?.organization_id || selectedOrg)}（机构账号不可更改所属机构）
                    </p>
                  ) : (
                    <select id="student-field-10" required
                      value={formData.organization_id}
                      onChange={(e) => setFormData({ ...formData, organization_id: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                    >
                      <option value="">请选择机构（必填）</option>
                      {orgs.map(org => (
                        <option key={org.id} value={org.id}>{org.name}</option>
                      ))}
                      {formData.organization_id && !orgs.some((o) => String(o.id) === String(formData.organization_id)) && (
                        <option value={formData.organization_id}>未知机构（#{formData.organization_id}）</option>
                      )}
                    </select>
                  )}
                  {orgsError && role !== 'org' && (
                    <p role="alert" className="mt-1 text-sm text-danger-600">
                      机构列表加载失败：{orgsError}
                      <button type="button" onClick={loadOrgs} className="ml-2 font-medium underline">重试</button>
                    </p>
                  )}
                </div>
              </form>
            </div>
            
            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3 shrink-0">
              <Button 
                variant="outline"
                className="flex-1 bg-white"
                onClick={() => {
                  setShowModal(false);
                  setEditingStudent(null);
                  setFormData(EMPTY_FORM);
                }}
                disabled={submitting}
              >
                取消
              </Button>
              <Button
                type="submit"
                form="student-form"
                className="flex-1"
                disabled={submitting}
              >
                {submitting ? (
                  <span className="flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> 保存中...
                  </span>
                ) : (
                  editingStudent ? '保存' : '添加'
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
      {deleteTarget && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div role="alertdialog" aria-modal="true" aria-label="删除学生确认" className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-lg font-semibold text-danger-700">删除学生「{deleteTarget.student.name}」？</h2>
            <div className="text-sm text-gray-700 space-y-1">
              <p>所属机构：{getOrgName(deleteTarget.student.organization_id)} · 状态：{studentStatusLabel(deleteTarget.student.status)}</p>
              <p>剩余课时：双池合计 {totalRemainingHours(deleteTarget.student)} 节（个人 {personalRemaining(deleteTarget.student)} · 机构 {orgRemaining(deleteTarget.student) ?? '未知'}）</p>
              {deleteTarget.loading && <p>正在加载关联课程与付款记录…</p>}
              {deleteTarget.error && (
                <p role="alert" className="text-danger-600">
                  关联数据加载失败：{deleteTarget.error}。无法确认影响范围，已禁止盲删。
                  <button type="button" onClick={() => handleDelete(deleteTarget.student)} className="ml-2 font-medium underline">重试</button>
                </p>
              )}
              {!deleteTarget.loading && !deleteTarget.error && (
                <>
                  <p>关联上课记录：{deleteTarget.classes?.length ?? 0} 条（其中已完成 {deleteTarget.classes?.filter((c) => c.status === 'completed').length ?? 0} 条，未来已排 {deleteTarget.classes?.filter((c) => c.status === 'scheduled').length ?? 0} 条）</p>
                  <p>关联付款记录：{deleteTarget.payments?.length ?? 0} 条</p>
                  <p className="text-danger-600">删除后学员档案及关联记录将消失、账号绑定可能失效，此操作不可撤销。如仍有余额/未来排课/付款记录，建议先处理再删。</p>
                </>
              )}
            </div>
            {deleteTarget.deleteError && (
              <div role="alert" className="rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700 space-y-2">
                <p className="font-medium">{deleteTarget.deleteError}</p>
                {deleteTarget.blockers?.length > 0 && (
                  <>
                    <p>拦截明细（须先处理以下关联数据才能删除）：</p>
                    <ul className="list-disc pl-5 space-y-1">
                      {deleteTarget.blockers.map((b, i) => <li key={i}>{formatBlocker(b)}</li>)}
                    </ul>
                  </>
                )}
              </div>
            )}
            <div>
              <label htmlFor="delete-confirm-input" className="block text-sm font-medium text-gray-700 mb-1">输入 DELETE 确认</label>
              <input id="delete-confirm-input" type="text" autoComplete="off"
                value={deleteTarget.confirmText}
                onChange={(e) => setDeleteTarget({ ...deleteTarget, confirmText: e.target.value })}
                className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-danger-500" />
            </div>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 bg-white" onClick={() => setDeleteTarget(null)}>取消</Button>
              <Button className="flex-1 bg-danger-600 hover:bg-danger-700 text-white"
                disabled={deleteTarget.loading || deleteTarget.deleting || !!deleteTarget.error || deleteTarget.blockers?.length > 0 || deleteTarget.confirmText !== 'DELETE'}
                onClick={confirmDelete}>
                {deleteTarget.deleting ? '删除中…' : deleteTarget.blockers?.length > 0 ? '已被预检拦截' : '确认删除'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {duplicateConfirm && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div role="alertdialog" aria-modal="true" aria-label="疑似重复学员确认" className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-lg font-semibold text-amber-700">疑似与已有学员重复</h2>
            <div role="alert" className="text-sm text-gray-700 space-y-2">
              <p>{duplicateConfirm.message}</p>
              {duplicateConfirm.existingId != null && (
                <p>已有学员编号：#{duplicateConfirm.existingId}
                  <Link to={`/students/${duplicateConfirm.existingId}`} className="ml-2 font-medium text-primary-600 underline">查看已有学员</Link>
                </p>
              )}
              <p>若确为另一名学员（同名/同电话等），可确认后继续建档；若是同一人，请取消并使用已有档案，避免重复建档。</p>
            </div>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 bg-white" disabled={submitting}
                onClick={() => setDuplicateConfirm(null)}>取消，不建档</Button>
              <Button className="flex-1" disabled={submitting}
                onClick={() => doSubmitStudent({ ...duplicateConfirm.apiData, confirm_duplicate: true })}>
                {submitting ? '建档中…' : '确认是新学员，继续建档'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {statusForce && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div role="alertdialog" aria-modal="true" aria-label="状态流转强制确认" className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-lg font-semibold text-amber-700">状态变更被拦截，确认强制变更？</h2>
            <div role="alert" className="text-sm text-gray-700 space-y-2">
              <p>{statusForce.message}</p>
              <p>拟变更：{studentStatusLabel(statusForce.fromStatus)} → {studentStatusLabel(statusForce.toStatus)}。强制变更将连同本次编辑一并保存，并记录变更原因。</p>
            </div>
            <div>
              <label htmlFor="status-force-reason" className="block text-sm font-medium text-gray-700 mb-1">强制变更原因 *</label>
              <input id="status-force-reason" type="text" autoFocus
                value={statusForce.reason}
                onChange={(e) => setStatusForce({ ...statusForce, reason: e.target.value })}
                placeholder="如：学员已结课但仍有未处理排课，经确认直接结课"
                className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500" />
            </div>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 bg-white" disabled={submitting}
                onClick={() => setStatusForce(null)}>取消</Button>
              <Button className="flex-1" disabled={submitting || !statusForce.reason.trim()}
                onClick={() => doSubmitStudent({ ...statusForce.apiData, force_status: true, status_reason: statusForce.reason.trim() })}>
                {submitting ? '保存中…' : '确认强制变更'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </PageShell>
  );
}
