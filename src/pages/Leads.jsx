import { useState, useEffect, useCallback } from 'react';
import { Search, Phone, UserPlus, RefreshCw, Mail, Trash2, Plus, NotebookPen } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { leadOps } from '../store';
import { Card, CardContent } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import ListState from '../components/ListState';
import { showToast } from '../components/toast';
import Modal from '../components/Modal';
import { useLeadsTable } from '../components/leads/useLeadsTable.js';
import { SortableTh, TablePagination } from '../components/leads/LeadsTableChrome.jsx';

const LEAD_STATUS = [
  { key: 'new', label: '新线索' },
  { key: 'contacted', label: '已联系' },
  { key: 'trial_scheduled', label: '已约体验' },
  { key: 'converted', label: '已转化' },
  { key: 'invalid', label: '无效' },
];
const leadStatusOf = (l) => l.status || 'new';

export default function Leads() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState(
    LEAD_STATUS.some((x) => x.key === searchParams.get('status')) ? searchParams.get('status') : 'all');
  const [copiedId, setCopiedId] = useState(null);
  const [followUp, setFollowUp] = useState(null); // {lead, notes, next_contact_at}
  const [manual, setManual] = useState(null); // 手动添加表单
  const [saving, setSaving] = useState(false);

  const patchLead = async (lead, data) => {
    const res = await leadOps.update(lead.id, data);
    const updated = res?.data || {};
    setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, ...updated } : l)));
    if (updated.duplicate_student) {
      showToast(`同手机号已有学员：${updated.duplicate_student.name}，转化前请确认勿重复建档`, 'error');
    }
    return updated;
  };
  const handleStatusChange = async (lead, status) => {
    if (status === 'converted') { handleConvertToStudent(lead); return; }
    try { await patchLead(lead, { status }); showToast('状态已更新', 'success'); }
    catch (err) { showToast('状态更新失败：' + err.message, 'error'); fetchLeads(); }
  };
  const handleFollowUpSave = async () => {
    if (!followUp || saving) return;
    setSaving(true);
    try {
      await patchLead(followUp.lead, { notes: followUp.notes, next_contact_at: followUp.next_contact_at });
      setFollowUp(null); showToast('跟进已保存', 'success');
    } catch (err) { showToast('保存失败：' + err.message, 'error'); }
    finally { setSaving(false); }
  };
  const handleManualSave = async () => {
    if (!manual || saving) return;
    setSaving(true);
    try {
      await leadOps.createManual(manual);
      setManual(null); showToast('线索已添加', 'success'); fetchLeads();
    } catch (err) { showToast('添加失败：' + err.message, 'error'); }
    finally { setSaving(false); }
  };

  const fetchLeads = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await leadOps.getAll();
      setLeads(data || []);
    } catch (err) {
      console.error('获取线索失败:', err);
      setLeads([]);
      setLoadError(err.message || '获取线索失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLeads();
  }, [fetchLeads]);

  const handleCopy = (text, id) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // 格式化为马尼拉时间 (GMT+8)
  const formatManilaTime = (dateStr) => {
    if (!dateStr) return '—';
    let isoStr = dateStr;
    if (!isoStr.endsWith('Z') && !isoStr.includes('+')) {
      isoStr = isoStr.replace(' ', 'T') + 'Z';
    }
    try {
      const date = new Date(isoStr);
      return date.toLocaleString('zh-CN', {
        timeZone: 'Asia/Manila',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
    } catch {
      return dateStr;
    }
  };

  const handleConvertToStudent = (lead) => {
    // 自动带入参数跳转到学生添加页面（对齐姓名、英文名、性别、年龄、电话、邮箱等）
    const params = new URLSearchParams({
      action: 'add',
      lead_id: String(lead.id),
      name: lead.name || lead.parent_name || '',
      english_name: lead.english_name || '',
      gender: lead.gender || '',
      age: lead.child_age ? String(lead.child_age) : (lead.age ? String(lead.age).replace(/[^0-9]/g, '') : ''),
      phone: lead.phone || '',
      email: lead.email || '',
      notes: `来源: ${lead.source || '留资'} | 意向: ${lead.course || ''} | 备注: ${lead.message || ''}`,
    });
    navigate(`/students?${params.toString()}`);
  };

  const handleDelete = async (lead) => {
    if (!window.confirm(`确定要删除客户【${lead.name}】的预约线索吗？此操作不可撤销。`)) {
      return;
    }
    try {
      await leadOps.delete(lead.id);
      setLeads(prev => prev.filter(l => l.id !== lead.id));
    } catch {
      showToast('删除失败，请稍后重试', 'error');
    }
  };

  const handleClearTestLeads = async () => {
    if (!window.confirm('确定要清除所有测试线索吗？\n（将清除姓名或来源中带有“测试 / Test / 联调”的记录）')) {
      return;
    }
    try {
      await leadOps.clear();
      fetchLeads();
    } catch {
      showToast('清除失败，请稍后重试', 'error');
    }
  };

  // 统计数据
  const totalCount = leads.length;
  const weappCount = leads.filter(l => (l.source || '').includes('小程序')).length;
  const webCount = leads.filter(l => (l.source || '').includes('官网') || (l.source || '').includes('website')).length;

  // 过滤
  const filteredLeads = leads.filter(lead => {
    const matchesSearch =
      (lead.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (lead.phone || '').includes(searchTerm) ||
      (lead.message || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (lead.course || '').toLowerCase().includes(searchTerm.toLowerCase());

    const matchesSource =
      sourceFilter === 'all' ||
      (sourceFilter === 'weapp' && (lead.source || '').includes('小程序')) ||
      (sourceFilter === 'web' && ((lead.source || '').includes('官网') || (lead.source || '').includes('website')));
    const matchesStatus = statusFilter === 'all' || leadStatusOf(lead) === statusFilter;

    return matchesSearch && matchesSource && matchesStatus;
  });

  // TanStack Table 单页试点（HUB-016）：排序+分页只进 Leads 路由 chunk
  const { pageRows, toggleSort, sortState, pageIndex, pageCount, total, setPageIndex, resetPage } = useLeadsTable(filteredLeads);
  useEffect(() => { resetPage(); }, [searchTerm, sourceFilter, statusFilter, resetPage]);

  return (
    <div className="space-y-6">
      {/* 顶部标题区 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">全渠道预约与咨询线索</h1>
          <p className="text-sm text-gray-500 mt-1">
            实时归集来自【微信小程序】与【官方网站】的客户留资申请，支持即时跟进与一键转正
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => setManual({ name: '', phone: '', wechat: '', source: '手动添加', message: '' })}
            className="flex items-center gap-1.5">
            <Plus size={15} aria-hidden="true" />手动添加
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleClearTestLeads}
            disabled={loading}
            className="flex items-center gap-1.5 text-gray-500 hover:text-red-600 hover:border-red-200"
            title="一键清除包含测试/Test字样的线索"
          >
            <Trash2 size={14} />
            清除测试数据
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchLeads}
            disabled={loading}
            className="flex items-center gap-1.5"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            刷新数据
          </Button>
        </div>
      </div>

      {/* 核心指标统计卡 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-l-4 border-l-primary-500">
          <CardContent className="p-4">
            <div className="text-sm font-medium text-gray-500">全部预约线索</div>
            <div className="mt-1 flex items-baseline justify-between">
              <div className="text-2xl font-bold text-gray-900">{totalCount}</div>
              <Badge variant="outline" className="text-xs">全量沉淀</Badge>
            </div>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-emerald-500">
          <CardContent className="p-4">
            <div className="text-sm font-medium text-gray-500">微信小程序来源</div>
            <div className="mt-1 flex items-baseline justify-between">
              <div className="text-2xl font-bold text-emerald-600">{weappCount}</div>
              <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-xs">小程序端</Badge>
            </div>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-blue-500">
          <CardContent className="p-4">
            <div className="text-sm font-medium text-gray-500">官方网站来源</div>
            <div className="mt-1 flex items-baseline justify-between">
              <div className="text-2xl font-bold text-blue-600">{webCount}</div>
              <Badge className="bg-blue-50 text-blue-700 border-blue-200 text-xs">官网端</Badge>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 搜索与筛选工具栏 */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="搜索客户姓名、联系电话、微信或意向内容..." aria-label="搜索线索"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent bg-white"
          />
        </div>

        <div className="flex items-center gap-2">
          <select aria-label="按渠道筛选"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
          >
            <option value="all">所有渠道来源</option>
            <option value="weapp">微信小程序</option>
            <option value="web">官方网站</option>
          </select>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="按状态筛选">
        {[{ key: 'all', label: '全部状态' }, ...LEAD_STATUS].map((st) => {
          const n = st.key === 'all' ? leads.length : leads.filter((l) => leadStatusOf(l) === st.key).length;
          return (
            <button key={st.key} onClick={() => setStatusFilter(st.key)} aria-pressed={statusFilter === st.key}
              className={`px-3 py-1.5 text-sm rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${statusFilter === st.key ? 'bg-primary-600 text-white border-primary-600' : 'bg-white text-gray-600 border-gray-200 hover:border-primary-300'}`}>
              {st.label} {n}
            </button>
          );
        })}
      </div>

      {/* 线索列表展示 */}
      <Card>
        <CardContent className="p-0">
          <ListState loading={loading} error={loadError} empty={filteredLeads.length === 0}
            emptyText="暂无匹配的预约申请记录" loadingText="正在加载最新线索..." onRetry={fetchLeads}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-medium">
                  <tr>
                    <SortableTh label="客户信息" state={sortState('name')} onToggle={() => toggleSort('name')} />
                    <th className="py-3.5 px-4">联系方式</th>
                    <th className="py-3.5 px-4">意向课程 / 交流</th>
                    <SortableTh label="渠道来源" state={sortState('source')} onToggle={() => toggleSort('source')} />
                    <SortableTh label="状态 / 跟进" state={sortState('status')} onToggle={() => toggleSort('status')} />
                    <th className="py-3.5 px-4">需求留言</th>
                    <SortableTh label="提交时间 (马尼拉)" state={sortState('created_at')} onToggle={() => toggleSort('created_at')} />
                    <th className="py-3.5 px-4 text-right sticky right-0 bg-gray-50 shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.15)]">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {pageRows.map((lead) => {
                    const isWeapp = (lead.source || '').includes('小程序');
                    return (
                      <tr key={lead.id} className="hover:bg-gray-50/70 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-gray-900">{lead.name}</span>
                            {lead.english_name && (
                              <span className="text-gray-500 font-normal text-xs">({lead.english_name})</span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            {lead.gender && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[11px] font-medium leading-none ${
                                  lead.gender === '男'
                                    ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                    : lead.gender === '女'
                                    ? 'bg-pink-50 text-pink-700 border border-pink-200'
                                    : 'bg-gray-50 text-gray-600 border border-gray-200'
                                }`}
                              >
                                {lead.gender}
                              </span>
                            )}
                            {lead.age && (
                              <span className="text-xs text-gray-500">{lead.age}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <a
                              href={`tel:${lead.phone}`}
                              className="text-primary-600 font-medium hover:underline flex items-center gap-1"
                              title="点击直拨"
                            >
                              <Phone size={13} />
                              {lead.phone}
                            </a>
                            <button
                              onClick={() => handleCopy(lead.phone, `phone-${lead.id}`)}
                              className="text-xs text-gray-500 hover:text-gray-700"
                              title="复制号码"
                            >
                              {copiedId === `phone-${lead.id}` ? '✓ 已复制' : '复制'}
                            </button>
                          </div>
                          {lead.email && (
                            <div className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                              <Mail size={12} />
                              {lead.email}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-gray-800 line-clamp-1 max-w-[200px]" title={lead.course}>
                            {lead.course || '未指定'}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <Badge
                            className={
                              isWeapp
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }
                          >
                            {lead.source || '官网'}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4">
                          <select aria-label={`线索状态 ${lead.name || ''}`} value={leadStatusOf(lead)}
                            onChange={(e) => handleStatusChange(lead, e.target.value)}
                            className="px-2 py-1.5 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-500">
                            {LEAD_STATUS.map((st) => <option key={st.key} value={st.key}>{st.label}</option>)}
                          </select>
                          {(lead.notes || lead.next_contact_at) && (
                            <div className="text-xs text-gray-500 mt-1 max-w-[180px] truncate" title={lead.notes || ''}>
                              {lead.next_contact_at ? `下次联系 ${String(lead.next_contact_at).slice(0, 10)}` : lead.notes}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 max-w-[240px]">
                          <div className="text-xs text-gray-600 line-clamp-2" title={lead.message}>
                            {lead.message || '—'}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-gray-500 font-medium whitespace-nowrap">
                          {formatManilaTime(lead.created_at)}
                        </td>
                        <td className="py-3.5 px-4 text-right sticky right-0 bg-white shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.15)]">
                          <div className="flex items-center justify-end gap-1.5">
                            <button onClick={() => setFollowUp({ lead, notes: lead.notes || '', next_contact_at: lead.next_contact_at ? String(lead.next_contact_at).slice(0, 10) : '' })}
                              className="p-1.5 text-gray-500 hover:text-primary-600 hover:bg-primary-50 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                              title="跟进备注" aria-label={`跟进备注 ${lead.name || ''}`}>
                              <NotebookPen size={15} aria-hidden="true" />
                            </button>
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => handleConvertToStudent(lead)}
                              className="inline-flex items-center gap-1 text-xs"
                            >
                              <UserPlus size={13} />
                              转为学员
                            </Button>
                            <button
                              onClick={() => handleDelete(lead)}
                              className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                              title="删除此线索" aria-label={`删除线索 ${lead.name || ''}`}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination pageIndex={pageIndex} pageCount={pageCount} total={total} onPage={setPageIndex} />
          </ListState>
        </CardContent>
      </Card>

      <Modal open={!!followUp} onClose={() => setFollowUp(null)} title={`跟进 · ${followUp?.lead?.name || ''}`}>
        {followUp && (
          <div className="space-y-4">
            <div>
              <label htmlFor="lead-notes" className="block text-sm font-medium text-gray-700 mb-1">跟进备注</label>
              <textarea id="lead-notes" rows={3} value={followUp.notes}
                onChange={(e) => setFollowUp({ ...followUp, notes: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            </div>
            <div>
              <label htmlFor="lead-next" className="block text-sm font-medium text-gray-700 mb-1">下次联系日期</label>
              <input id="lead-next" type="date" value={followUp.next_contact_at}
                onChange={(e) => setFollowUp({ ...followUp, next_contact_at: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setFollowUp(null)}>取消</Button>
              <Button onClick={handleFollowUpSave} disabled={saving}>{saving ? '保存中…' : '保存'}</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!manual} onClose={() => setManual(null)} title="手动添加线索">
        {manual && (
          <div className="space-y-4">
            {[['name', '姓名 *', 'text'], ['phone', '电话 *', 'tel'], ['wechat', '微信', 'text'], ['source', '来源', 'text']].map(([k, label, type]) => (
              <div key={k}>
                <label htmlFor={`manual-${k}`} className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
                <input id={`manual-${k}`} type={type} value={manual[k]}
                  onChange={(e) => setManual({ ...manual, [k]: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
              </div>
            ))}
            <div>
              <label htmlFor="manual-message" className="block text-sm font-medium text-gray-700 mb-1">备注</label>
              <textarea id="manual-message" rows={2} value={manual.message}
                onChange={(e) => setManual({ ...manual, message: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setManual(null)}>取消</Button>
              <Button onClick={handleManualSave} disabled={saving || !manual.name || !manual.phone}>{saving ? '添加中…' : '添加'}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
