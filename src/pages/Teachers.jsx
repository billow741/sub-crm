import { useState, useEffect } from 'react';
import { User, Plus, Edit2, Trash2, Phone, Mail, BookOpen, Search, ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { teacherOps, classOps } from '../store';
import { showToast } from '../components/toast';
import { hasFeedback } from '../utils/feedback';
import OrgFilter from '../components/OrgFilter';
import { setSelectedOrg, organizationOps, API_BASE_URL, request } from '../store/api';
import { PageShell, PageHeader } from '../components/PageShell';
import { Card, CardContent } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import PasswordInput from '../components/PasswordInput';
import AccountManager from '../components/AccountManager';
import ListState from '../components/ListState';

const localDateStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
// 已反馈统一口径见 utils/feedback（历史字段/评分/报告任一有内容即已反馈）
const classEnded = (cls) => {
  if (cls.status === 'completed') return true;
  if (!cls.date) return false;
  const end = cls.end_time ? `${cls.date}T${String(cls.end_time).substring(0,5)}:00` : `${cls.date}T23:59:59`;
  return new Date(end).getTime() < Date.now();
};
const isOverdueFeedback = (cls) => !hasFeedback(cls) && cls.status !== 'cancelled' && cls.status !== 'absent' && classEnded(cls);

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
  const [overdueClasses, setOverdueClasses] = useState([]);
  const [ignoredOverdueIds, setIgnoredOverdueIds] = useState([]);
  const [showOverdue, setShowOverdue] = useState(false);
  const [ignoring, setIgnoring] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [accountForm, setAccountForm] = useState({ username: '', password: '' });
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    email: '',
    subjects: '',
    hourly_rate: '',
    status: 'active',
    notes: '',
    organization_ids: []
  });

  const loadAccounts = async () => {
    try { const r = await request('/accounts'); setAccounts(Array.isArray(r.data) ? r.data : []); } catch { setAccounts([]); }
  };
  useEffect(() => {
    loadTeachers();
    loadClassSummary();
    loadAccounts();
    if (orgs.length === 0) {
      organizationOps.getAll().then(data => setOrgs(data)).catch(() => {});
    }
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

  // 卡片摘要 + 跨日欠反馈：拉全课程按教师汇总（今日课/待反馈/未填链接）
  const loadClassSummary = async () => {
    try {
      setSummaryError('');
      const [classes, ignoresRes] = await Promise.all([
        classOps.getAll(),
        request('/dashboard/alert-ignores').catch(() => ({ data: [] })),
      ]);
      // 报错忽略（服务端持久化）：已忽略的课不计未填链接/待反馈/跨日欠反馈，不删课不改状态
      const ignoreRows = Array.isArray(ignoresRes?.data) ? ignoresRes.data : [];
      const ignoredLink = new Set(ignoreRows.filter(r => r.alert_type === 'missing_link').map(r => Number(r.class_id)));
      const ignoredFb = new Set(ignoreRows.filter(r => r.alert_type === 'overdue_feedback').map(r => Number(r.class_id)));
      const today = localDateStr();
      const byTeacher = {};
      const overdue = [];
      (Array.isArray(classes) ? classes : []).forEach(cls => {
        const tid = String(cls.teacher_id ?? '');
        if (!byTeacher[tid]) byTeacher[tid] = { today: 0, pendingFeedback: 0, noLink: 0, noLinkClassIds: [] };
        const sum = byTeacher[tid];
        if (cls.date === today && cls.status !== 'cancelled' && cls.status !== 'absent') {
          sum.today += 1;
          if (!String(cls.class_link || '').trim() && !ignoredLink.has(Number(cls.id))) {
            sum.noLink += 1; sum.noLinkClassIds.push(cls.id);
          }
        }
        if (isOverdueFeedback(cls) && !ignoredFb.has(Number(cls.id))) { sum.pendingFeedback += 1; overdue.push(cls); }
      });
      overdue.sort((a, b) => (`${a.date}${a.start_time || ''}`).localeCompare(`${b.date}${b.start_time || ''}`));
      setSummaryByTeacher(byTeacher);
      setOverdueClasses(overdue);
      setIgnoredOverdueIds([...ignoredFb]);
    } catch (err) {
      console.error('Load class summary error:', err);
      setSummaryError(err.message || '课程摘要加载失败');
    }
  };

  // 忽略报错：只写 alert_ignores，不删课程、不改反馈/链接状态；新发生的照常报
  const ignoreAlerts = async (alertType, classIds, label) => {
    if (!classIds.length || ignoring) return;
    if (!window.confirm(`忽略${label}？课程数据与反馈状态不变，只是不再报错；之后新发生的仍会报。`)) return;
    setIgnoring(true);
    try {
      await request('/dashboard/alert-ignores', { method: 'POST', body: { alert_type: alertType, class_ids: classIds } });
      showToast('已忽略，不再报错', 'success');
      await loadClassSummary();
    } catch (err) {
      showToast('忽略失败：' + err.message, 'error');
    } finally { setIgnoring(false); }
  };
  const restoreOverdueIgnores = async () => {
    if (!ignoredOverdueIds.length || ignoring) return;
    setIgnoring(true);
    try {
      await request('/dashboard/alert-ignores/restore', { method: 'POST', body: { alert_type: 'overdue_feedback', class_ids: ignoredOverdueIds } });
      showToast('已恢复欠反馈提醒', 'success');
      await loadClassSummary();
    } catch (err) {
      showToast('恢复失败：' + err.message, 'error');
    } finally { setIgnoring(false); }
  };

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

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (!formData.organization_ids || formData.organization_ids.length === 0) {
        showToast('请至少选择一个所属机构', 'error');
        return;
      }

      const teacherData = {
        ...formData,
        subjects: formData.subjects.split(',').map(s => s.trim()).filter(Boolean),
        hourly_rate: formData.hourly_rate ? parseFloat(formData.hourly_rate) : null,
        organization_ids: formData.organization_ids.map(id => parseInt(id))
      };

      teacherData.organization_id = teacherData.organization_ids[0];

      if (editingTeacher) {
        await teacherOps.update(editingTeacher.id, teacherData);
      } else {
        const created = await teacherOps.add(teacherData);
        if (accountForm.username.trim() || accountForm.password) {
          try {
            await request('/accounts', { method: 'POST', body: { role: 'teacher', teacher_id: created.id, username: accountForm.username.trim(), password: accountForm.password } });
          } catch (accErr) {
            showToast('教师档案已创建，但登录账号开通失败：' + accErr.message + '\n可在教师卡片上点「开通账号」稍后开通。', 'error');
          }
        }
        setAccountForm({ username: '', password: '' });
        loadAccounts();
      }

      showToast(editingTeacher ? '教师资料已保存' : '教师已添加', 'success');
      setShowModal(false);
      setEditingTeacher(null);
      setFormData({
        name: '', phone: '', email: '', subjects: '', hourly_rate: '',
        status: 'active', notes: '', organization_ids: []
      });
      loadTeachers();
    } catch (err) {
      showToast('保存失败：' + err.message, 'error');
    }
  };

  const handleEdit = (teacher) => {
    setEditingTeacher(teacher);
    const orgIds = teacher.organization_ids || (teacher.organization_id ? [teacher.organization_id] : []);
    setFormData({
      name: teacher.name,
      phone: teacher.phone || '',
      email: teacher.email || '',
      subjects: (teacher.subjects || []).join(', '),
      hourly_rate: teacher.hourly_rate || '',
      status: teacher.status,
      notes: teacher.notes || '',
      organization_ids: orgIds.map(id => parseInt(id))
    });
    setShowModal(true);
  };

  const handleDelete = (teacher) => setDeleteTarget(teacher);
  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await teacherOps.delete(deleteTarget.id);
      showToast(`已删除教师「${deleteTarget.name}」`, 'success');
      setDeleteTarget(null);
      loadTeachers();
    } catch (err) {
      showToast('删除失败：' + err.message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const filteredTeachers = teachers.filter(t =>
    t.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    t.phone?.includes(searchTerm) ||
    t.email?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const activeTeachers = filteredTeachers.filter(t => t.status === 'active');
  const inactiveTeachers = filteredTeachers.filter(t => t.status === 'inactive');

  return (
    <PageShell>
      <PageHeader
        title="教师管理"
        subtitle={`管理中外教教师信息与授课权限 · 共 ${teachers.length} 名教师`}
        actions={(
          <Button
            onClick={() => {
              setEditingTeacher(null);
              setFormData({
                name: '', phone: '', email: '', subjects: '', hourly_rate: '',
                status: 'active', notes: '', organization_ids: []
              });
              setShowModal(true);
            }}
            className="gap-2 shadow-sm"
          >
            <Plus className="w-4 h-4" />
            添加教师
          </Button>
        )}
      />

          {/* 跨日欠反馈（极简） */}
          {summaryError ? (
            <Card className="p-4 border-rose-200 bg-rose-50/60 text-sm text-rose-700 flex items-center justify-between gap-3">
              <span>课程摘要加载失败：{summaryError}（卡片摘要与欠反馈暂不可用）</span>
              <Button variant="outline" size="sm" onClick={loadClassSummary} className="bg-white shrink-0">重试</Button>
            </Card>
          ) : (overdueClasses.length > 0 || ignoredOverdueIds.length > 0) && (
            <Card className={`p-4 ${overdueClasses.length > 0 ? 'border-red-200 bg-red-50/60' : 'border-gray-200 bg-gray-50/60'}`}>
              <div className="flex items-center justify-between gap-3">
                <button type="button" onClick={() => setShowOverdue(v => !v)} className={`flex-1 flex items-center justify-between text-sm font-semibold text-left ${overdueClasses.length > 0 ? 'text-red-700' : 'text-gray-500'}`}>
                  <span>{overdueClasses.length > 0 ? `跨日欠反馈 ${overdueClasses.length} 节（已下课未填反馈）` : '跨日欠反馈已全部忽略'}</span>
                  {overdueClasses.length > 0 && <span className="text-xs font-medium">{showOverdue ? '收起' : '展开'}</span>}
                </button>
                {overdueClasses.length > 0 && (
                  <Button variant="outline" size="sm" disabled={ignoring} className="bg-white shrink-0"
                    onClick={() => ignoreAlerts('overdue_feedback', overdueClasses.map(c => c.id), `这 ${overdueClasses.length} 节欠反馈`)}>
                    全部忽略
                  </Button>
                )}
              </div>
              {showOverdue && overdueClasses.length > 0 && (
                <div className="mt-3 space-y-1.5 text-sm text-gray-700 max-h-64 overflow-y-auto">
                  {overdueClasses.map(cls => (
                    <div key={cls.id} className="flex items-center justify-between gap-3 bg-white rounded-lg px-3 py-2">
                      <span className="truncate">{cls.date} {String(cls.start_time || '').substring(0, 5)} · {cls.teacher_name || teachers.find(t => String(t.id) === String(cls.teacher_id))?.name || `教师#${cls.teacher_id}`} · {cls.student_name || ''}</span>
                      <span className="shrink-0 flex items-center gap-3">
                        <button type="button" disabled={ignoring} onClick={() => ignoreAlerts('overdue_feedback', [cls.id], '这节欠反馈')}
                          className="text-gray-400 hover:text-gray-600 text-xs font-medium">忽略</button>
                        <Link to={`/teacher/${cls.teacher_id}`} className="text-primary-600 hover:underline text-xs font-medium">去门户</Link>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {ignoredOverdueIds.length > 0 && (
                <div className="mt-2 text-xs text-gray-400 flex items-center gap-2">
                  <span>已忽略 {ignoredOverdueIds.length} 节历史欠反馈</span>
                  <button type="button" disabled={ignoring} onClick={restoreOverdueIgnores} className="text-primary-600 hover:underline font-medium">恢复提醒</button>
                </div>
              )}
            </Card>
          )}

          {/* 搜索框 + 机构筛选 */}
          <Card className="p-4">
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
                <input
                  type="text"
                  placeholder="搜索教师姓名、电话、邮箱..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </div>
              <div className="shrink-0">
                <OrgFilter 
                  selectedOrg={selectedOrg} 
                  onChange={(orgId) => { 
                    setSelectedOrgState(orgId); 
                    setSelectedOrg(orgId); 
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
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-gray-900">在职教师</h2>
                  <Badge variant="success">{activeTeachers.length}</Badge>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {activeTeachers.map(teacher => (
                    <TeacherCard key={teacher.id} teacher={teacher} onEdit={handleEdit} onDelete={handleDelete} orgs={orgs} account={accounts.find(a => a.role === 'teacher' && String(a.teacher_id) === String(teacher.id)) || null} onAccountChanged={loadAccounts} summary={summaryByTeacher[String(teacher.id)]} onIgnoreNoLink={(ids) => ignoreAlerts('missing_link', ids, `${teacher.name} 今日未填链接`)} />
                  ))}
                </div>
                {activeTeachers.length === 0 && (
                  <Card className="p-8 text-center text-gray-400">
                    暂无匹配的在职教师
                  </Card>
                )}
              </div>

              {/* 离职教师 */}
              {inactiveTeachers.length > 0 && (
                <div className="space-y-3 pt-4">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-gray-400">离职教师</h2>
                    <Badge variant="default">{inactiveTeachers.length}</Badge>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 opacity-75">
                    {inactiveTeachers.map(teacher => (
                      <TeacherCard key={teacher.id} teacher={teacher} onEdit={handleEdit} onDelete={handleDelete} orgs={orgs} account={accounts.find(a => a.role === 'teacher' && String(a.teacher_id) === String(teacher.id)) || null} onAccountChanged={loadAccounts} summary={summaryByTeacher[String(teacher.id)]} onIgnoreNoLink={(ids) => ignoreAlerts('missing_link', ids, `${teacher.name} 今日未填链接`)} />
                    ))}
                  </div>
                </div>
              )}
            </>
          </ListState>

      {/* 删除教师确认（文案与实际一致：只删教师档案行） */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="p-6 pb-2">
              <h2 className="text-lg font-bold text-gray-900">删除教师「{deleteTarget.name}」？</h2>
              <p className="text-gray-500 text-sm mt-2">
                只删除该教师档案本身；已排课程、历史反馈与薪资结算记录不会随之删除，会保留为无教师归属的历史数据。此操作不可撤销。
              </p>
            </div>
            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3">
              <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleting} className="flex-1 bg-white">取消</Button>
              <Button onClick={confirmDelete} disabled={deleting} className="flex-1 bg-rose-600 hover:bg-rose-700 text-white">
                {deleting ? '删除中...' : '确认删除'}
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
                onClick={() => setShowModal(false)}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
              >
                关闭
              </button>
            </div>

            <form id="teacher-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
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
                <label className="block text-sm font-medium text-gray-700 mb-1">时薪（50 分钟课，₱）</label>
                <input
                  type="number" min="0" step="0.01" inputMode="decimal"
                  value={formData.hourly_rate}
                  onChange={(e) => setFormData({ ...formData, hourly_rate: e.target.value })}
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  placeholder="如：200（留空则结算时为 ₱0）"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">在职状态</label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                >
                  <option value="active">在职</option>
                  <option value="inactive">离职</option>
                </select>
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
                  {orgs.length === 0 && (
                    <span className="text-gray-400 text-xs">加载机构中...</span>
                  )}
                </div>
              </div>
            </form>

            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3 shrink-0">
              <Button
                variant="outline"
                type="button"
                onClick={() => setShowModal(false)}
                className="flex-1 bg-white"
              >
                取消
              </Button>
              <Button
                type="submit"
                form="teacher-form"
                className="flex-1"
              >
                保存教师
              </Button>
            </div>
          </div>
        </div>
      )}
    </PageShell>
  );
}

function TeacherCard({ teacher, onEdit, onDelete, orgs, account, onAccountChanged, summary: summaryProp, onIgnoreNoLink }) {
  const summary = summaryProp || { today: 0, pendingFeedback: 0, noLink: 0 };
  const getOrgNames = () => {
    const ids = teacher.organization_ids || (teacher.organization_id ? [teacher.organization_id] : [1]);
    return ids.map(id => {
      const org = orgs?.find(o => String(o.id) === String(id));
      return org ? org.name : '总部';
    });
  };


  const orgNames = getOrgNames();

  return (
    <Card className="p-4 hover:shadow-md transition-shadow relative group">
      <div className="flex justify-between items-start mb-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-primary-50 text-primary-600 rounded-full flex items-center justify-center font-bold text-sm">
            {teacher.name ? teacher.name.slice(0, 2).toUpperCase() : <User className="w-5 h-5" />}
          </div>
          <div>
            <h3 className="font-bold text-gray-900 text-sm">{teacher.name}</h3>
            <div className="flex items-center gap-1.5 flex-wrap mt-1">
              <Badge variant={teacher.status === 'active' ? 'success' : 'default'} size="sm">
                {teacher.status === 'active' ? '在职' : '离职'}
              </Badge>
              {orgNames.map((name, i) => (
                <Badge key={i} variant="primary" size="sm">
                  {name}
                </Badge>
              ))}
            </div>
          </div>
        </div>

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
      </div>

      <div className="space-y-1.5 text-xs text-gray-500 pt-2 border-t border-gray-100">
        {teacher.phone && (
          <div className="flex items-center gap-2">
            <Phone className="w-3.5 h-3.5 text-gray-400" />
            <span>{teacher.phone}</span>
          </div>
        )}
        {teacher.email && (
          <div className="flex items-center gap-2">
            <Mail className="w-3.5 h-3.5 text-gray-400" />
            <span className="truncate">{teacher.email}</span>
          </div>
        )}
        {teacher.subjects?.length > 0 && (
          <div className="flex items-center gap-2">
            <BookOpen className="w-3.5 h-3.5 text-gray-400" />
            <span className="truncate">{teacher.subjects.join(', ')}</span>
          </div>
        )}
      </div>

      {(
        <div className="mt-3 pt-3 border-t border-gray-100 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-gray-50 py-1.5">
            <div className="text-sm font-bold text-gray-900">{summary.today}</div>
            <div className="text-[11px] text-gray-500">今日课</div>
          </div>
          <div className={`rounded-lg py-1.5 ${summary.pendingFeedback > 0 ? 'bg-red-50' : 'bg-gray-50'}`}>
            <div className={`text-sm font-bold ${summary.pendingFeedback > 0 ? 'text-red-600' : 'text-gray-900'}`}>{summary.pendingFeedback}</div>
            <div className="text-[11px] text-gray-500">待反馈</div>
          </div>
          <div className={`rounded-lg py-1.5 ${summary.noLink > 0 ? 'bg-amber-50' : 'bg-gray-50'}`}>
            <div className={`text-sm font-bold ${summary.noLink > 0 ? 'text-amber-600' : 'text-gray-900'}`}>{summary.noLink}</div>
            <div className="text-[11px] text-gray-500">
              未填链接
              {summary.noLink > 0 && onIgnoreNoLink && (
                <button type="button" onClick={() => onIgnoreNoLink(summary.noLinkClassIds || [])}
                  className="ml-1 text-gray-400 hover:text-gray-600 font-medium" title="忽略今日未填链接报错（不改课程数据）">忽略</button>
              )}
            </div>
          </div>
        </div>
      )}

      <Link
        to={`/teacher/${teacher.id}`}
        className="mt-3 flex items-center justify-center gap-2 w-full py-2.5 rounded-lg bg-gradient-to-r from-primary-600 to-primary-700 text-white text-sm font-semibold shadow-sm hover:from-primary-700 hover:to-primary-800 transition-colors focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
      >
        进入教师门户
        <ExternalLink className="w-4 h-4" aria-hidden="true" />
      </Link>

      <AccountManager role="teacher" ownerId={teacher.id} ownerName={teacher.name} account={account} onChanged={onAccountChanged} />

      {teacher.notes && (
        <p className="mt-2 text-xs text-gray-400 bg-gray-50 p-2 rounded line-clamp-1">
          {teacher.notes}
        </p>
      )}
    </Card>
  );
}
