import { useState, useEffect, useCallback, useRef } from 'react';
import { KeyRound, Search, Copy, Check, UserPlus } from 'lucide-react';
import { request } from '../store/api';
import { Card, CardHeader, CardContent } from './ui/Card';
import { Button } from './ui/Button';
import PasswordInput from './PasswordInput';
import { showToast } from './toast';

// 注册账号管理（管理员）：列出 role=parent 账号（注册/老家长），可搜索、可重置密码。
// 每行显示关联学员姓名（中文名+英文名，多孩全列），分页每页 20（Roger 定：学生多了版面不能一直长）。
// 后端契约：GET /accounts?role=parent&search=&page=&page_size=20
//   → {items:[{id, username, student_ids, students:[{id,name,english_name}], has_password,
//      must_change_password, created_at}], total, page, page_size, total_pages}
//   search 可搜用户名/邮箱/学员 id/学员中文名/英文名；旧后端回数组时前端兜底分页。
// POST /accounts/:id/reset-password {password}；未设密影子账号后端返回明确错误。
// 重置后踢全设备 + 强制改密（与教师/机构重置同口径）。

const PAGE_SIZE = 20;

function studentList(a) {
  if (Array.isArray(a?.students) && a.students.length) return a.students;
  // 旧后端无 students 字段：按 student_ids 占位显示学员号，不假装知道姓名
  const v = a?.student_ids;
  let ids = [];
  if (Array.isArray(v)) ids = v;
  else if (typeof v === 'string') {
    try { const p = JSON.parse(v); ids = Array.isArray(p) ? p : []; } catch { ids = v ? v.split(',').filter(Boolean) : []; }
  }
  return ids.map((id) => ({ id: String(id), name: null, english_name: null }));
}

function hasPassword(a) {
  const v = a?.has_password ?? a?.password_set ?? a?.hasPassword;
  if (v !== undefined && v !== null) return v === true || v === 1 || v === '1';
  return !!a?.username; // 无标记时兜底：影子账号无用户名
}

function genTempPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  const digits = '23456789';
  const all = letters + digits;
  const buf = new Uint32Array(12);
  crypto.getRandomValues(buf);
  const chars = [...buf].map((n) => all[n % all.length]);
  chars[0] = letters[buf[0] % letters.length];
  chars[1] = digits[buf[1] % digits.length];
  return chars.join('');
}

// 批量开通临时账号（方案A）：POST /accounts/temp-provision {dry_run:true} 预览待开通名单，
// {confirm:true} 生成并一次展示用户名/临时密码/过期时间，关闭后不再显示（明文不落盘）。
// 响应形状容错解析：data 本体或 items/accounts/candidates/created/results 等数组字段。
function provisionList(r) {
  const d = r?.data ?? r ?? {};
  if (Array.isArray(d)) return d;
  const keys = ['items', 'accounts', 'candidates', 'created', 'provisioned', 'generated', 'results', 'students', 'list', 'data'];
  for (const k of keys) {
    if (Array.isArray(d[k])) return d[k];
    if (d[k] && Array.isArray(d[k].items)) return d[k].items;
  }
  return [];
}
function provisionStudentLabel(a) {
  const name = a?.student_name || a?.name || a?.student?.name || '';
  const en = a?.english_name || a?.student?.english_name || '';
  const sid = a?.student_id ?? a?.student?.id ?? a?.id ?? '';
  if (name) return en ? `${name} ${en}` : name;
  const students = studentList(a);
  if (students.length) return students.map((s) => s.name || `学员 ${s.id}`).join('、');
  return sid !== '' ? `学员 ${sid}` : '—';
}
function provisionExpiry(a) {
  const v = a?.expires_at ?? a?.temp_password_expires_at ?? a?.temporary_password_expires_at ?? a?.expiry ?? a?.expire_at ?? '';
  if (v === '' || v === null || v === undefined) return '—';
  if (typeof v === 'number' || /^\d+$/.test(String(v))) {
    const n = Number(v);
    const dt = new Date(n < 1e12 ? n * 1000 : n);
    return Number.isNaN(dt.getTime()) ? String(v) : dt.toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
  }
  const dt = new Date(v);
  return Number.isNaN(dt.getTime()) ? String(v) : dt.toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
}
function provisionPassword(a) {
  return a?.temp_password || a?.temporary_password || a?.password || '';
}
function provisionStatus(a) {
  return a?.status || a?.reason || a?.note || '';
}

export default function RegisteredAccounts() {
  const [keyword, setKeyword] = useState('');
  const [accounts, setAccounts] = useState([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [target, setTarget] = useState(null); // 待重置账号
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [issued, setIssued] = useState(''); // 重置成功后展示一次的临时密码
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  // 批量开通临时账号：preview=预览名单（dry_run），issued=生成清单（只展示一次）
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [provisionStage, setProvisionStage] = useState('preview');
  const [provisionLoading, setProvisionLoading] = useState(false);
  const [provisionError, setProvisionError] = useState('');
  const [provisionPreview, setProvisionPreview] = useState([]);
  const [provisionIssued, setProvisionIssued] = useState([]);
  const [provisionCopied, setProvisionCopied] = useState(false);

  const load = useCallback(async (kw, pg) => {
    setLoading(true); setLoadError('');
    try {
      const qs = new URLSearchParams({ role: 'parent', page: String(pg), page_size: String(PAGE_SIZE) });
      if (kw) qs.set('search', kw);
      const r = await request(`/accounts?${qs.toString()}`);
      const d = r.data ?? r;
      if (Array.isArray(d)) {
        // 旧后端无分页：前端兜底过滤（用户名/学员名）+ 切页
        const parents = d.filter((a) => !a.role || a.role === 'parent');
        const k = kw.toLowerCase();
        const filtered = kw ? parents.filter((a) => (a.username || '').toLowerCase().includes(k)
          || studentList(a).some((s) => `${s.name || ''} ${s.english_name || ''}`.toLowerCase().includes(k))) : parents;
        const tp = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        const cur = Math.min(pg, tp);
        setAccounts(filtered.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE));
        setTotal(filtered.length); setTotalPages(tp); setPage(cur);
      } else {
        setAccounts(d.items || []);
        setTotal(d.total ?? (d.items || []).length);
        setTotalPages(d.total_pages ?? 1);
        setPage(d.page ?? pg);
      }
    } catch (e) {
      setLoadError(e.message || '加载失败');
      setAccounts([]); setTotal(0); setTotalPages(1);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load('', 1); }, [load]);

  const onSearch = (v) => {
    setKeyword(v);
    clearTimeout(timer.current);
    // 搜索后重置到第 1 页
    timer.current = setTimeout(() => load(v.trim(), 1), 350);
  };

  const goPage = (pg) => { if (pg >= 1 && pg <= totalPages && pg !== page) load(keyword.trim(), pg); };

  const openReset = (a) => { setTarget(a); setPassword(genTempPassword()); setError(''); setIssued(''); setCopied(false); };
  const closeReset = () => { setTarget(null); setPassword(''); setIssued(''); setError(''); };

  const copyText = async (text) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { showToast('复制失败，请手动抄录', 'error'); }
  };

  const submitReset = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const r = await request(`/accounts/${encodeURIComponent(target.id)}/reset-password`, { method: 'POST', body: { password } });
      const d = r?.data || r || {};
      // 后端若回传生成的临时密码以它为准，否则展示管理员确认的这一串（只展示一次）
      setIssued(d.temp_password || d.temporary_password || d.password || password);
      load(keyword.trim(), page);
    } catch (err) {
      setError(err.message || '重置失败');
    } finally {
      setSaving(false);
    }
  };

const openProvision = async () => {
    setProvisionOpen(true); setProvisionStage('preview');
    setProvisionPreview([]); setProvisionIssued([]);
    setProvisionError(''); setProvisionCopied(false);
    setProvisionLoading(true);
    try {
      const r = await request('/accounts/temp-provision', { method: 'POST', body: { dry_run: true } });
      setProvisionPreview(provisionList(r));
    } catch (e) {
      setProvisionError(e.message || '预览失败，请稍后再试');
    } finally {
      setProvisionLoading(false);
    }
  };

  const closeProvision = () => {
    // 关闭即清生成清单：临时密码只展示一次，关掉不再显示
    const wasIssued = provisionStage === 'issued';
    setProvisionOpen(false); setProvisionStage('preview');
    setProvisionPreview([]); setProvisionIssued([]);
    setProvisionError(''); setProvisionCopied(false);
    if (wasIssued) load(keyword.trim(), page);
  };

  const confirmProvision = async () => {
    if (provisionLoading || provisionPreview.length === 0) return;
    setProvisionLoading(true); setProvisionError('');
    try {
      const r = await request('/accounts/temp-provision', { method: 'POST', body: { confirm: true } });
      const issued = provisionList(r);
      if (!issued.length) throw new Error('后端未返回生成清单，请勿重复确认，先刷新注册账号列表核对是否已开通');
      setProvisionIssued(issued);
      setProvisionStage('issued');
    } catch (e) {
      setProvisionError(e.message || '开通失败，请稍后再试');
    } finally {
      setProvisionLoading(false);
    }
  };

  const copyProvision = async () => {
    const lines = provisionIssued.map((a) => [
      provisionStudentLabel(a),
      a.username || '',
      provisionPassword(a) || provisionStatus(a),
      provisionExpiry(a),
    ].join('\t'));
    const text = ['学员\t用户名\t临时密码\t过期时间', ...lines].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setProvisionCopied(true); setTimeout(() => setProvisionCopied(false), 2000);
    } catch { showToast('复制失败，请手动抄录', 'error'); }
  };

  return (
    <Card className="overflow-hidden shadow-sm hover:shadow-md transition-shadow">
      <CardHeader className="bg-gray-50/50 border-b border-gray-100 flex items-center gap-2 px-4 py-3">
        <span className="flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-primary-600" />
          <h2 className="font-bold text-gray-900 text-base">注册账号</h2>
        </span>
        <span className="text-xs text-gray-400">家长/注册账号 · 重置后全设备下线、首次登录须改密</span>
        <button onClick={openProvision} className="ml-auto shrink-0 flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:text-primary-600 hover:border-primary-300 transition-colors">
          <UserPlus className="w-3.5 h-3.5" />
          批量开通临时账号
        </button>
      </CardHeader>
      <CardContent className="!p-4 space-y-3">
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text" value={keyword} onChange={(e) => onSearch(e.target.value)}
            placeholder="搜索用户名 / 学员姓名"
            className="w-full pl-9 pr-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 text-sm"
          />
        </div>

        {loading ? (
          <p className="text-sm text-gray-400 py-6 text-center">加载中…</p>
        ) : loadError ? (
          <p className="text-sm text-rose-500 py-6 text-center">
            {loadError}
            <button onClick={() => load(keyword.trim(), page)} className="ml-2 text-primary-600 hover:underline">重试</button>
          </p>
        ) : accounts.length === 0 ? (
          <p className="text-sm text-gray-400 py-6 text-center">{keyword.trim() ? '无匹配账号' : '暂无注册账号'}</p>
        ) : (
          <>
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-400 border-b border-gray-100">
                <th className="font-semibold py-2 pr-3">用户名</th>
                <th className="font-semibold py-2 pr-3">关联学员</th>
                <th className="font-semibold py-2 pr-3 whitespace-nowrap">状态</th>
                <th className="font-semibold py-2 pr-3 whitespace-nowrap hidden sm:table-cell">注册日期</th>
                <th className="font-semibold py-2 text-right whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
            {accounts.map((a) => {
              const set = hasPassword(a);
              const students = studentList(a);
              return (
                <tr key={a.id}>
                  <td className="py-2 pr-3 font-medium text-gray-800 whitespace-nowrap">
                    {a.username || <span className="text-gray-400">（未设用户名）</span>}
                  </td>
                  <td className="py-2 pr-3">
                    {students.length === 0 ? (
                      <span className="text-gray-400 text-xs">未绑定学员</span>
                    ) : (
                      <span className="flex flex-wrap gap-1.5">
                        {students.map((s) => (
                          <span key={s.id} className="inline-flex items-baseline gap-1 text-[13px] px-2.5 py-0.5 rounded-full bg-primary-50 text-primary-700">
                            {s.name || `学员 ${s.id}`}
                            {s.english_name && <span className="text-[11px] text-primary-400">{s.english_name}</span>}
                          </span>
                        ))}
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">
                    <span className={`text-xs px-2 py-0.5 rounded-full ${!set ? 'bg-gray-100 text-gray-500' : a.must_change_password ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600'}`}>
                      {!set ? '未设密' : a.must_change_password ? '待首次改密' : '已设密'}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-gray-400 text-xs whitespace-nowrap hidden sm:table-cell">{(a.created_at || '').slice(0, 10)}</td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {set ? (
                      <button onClick={() => openReset(a)} className="text-xs px-2 py-1 rounded-md text-gray-500 hover:text-primary-600 hover:bg-primary-50 transition-colors">重置密码</button>
                    ) : (
                      <span className="text-xs text-gray-400" title="未设密的影子账号没有密码可重置，须先绑码开通并设密">未设密，不可重置</span>
                    )}
                  </td>
                </tr>
              );
            })}
            </tbody>
          </table>
          </div>
          <div className="flex items-center justify-end gap-3 pt-1 text-[13px] text-gray-500">
            <span>共 {total} 个账号</span>
            <button onClick={() => goPage(page - 1)} disabled={page <= 1 || loading}
              className="px-3.5 py-1.5 rounded-lg border border-gray-200 text-gray-700 disabled:text-gray-300 disabled:cursor-default hover:border-primary-300 hover:text-primary-600 disabled:hover:border-gray-200 transition-colors">上一页</button>
            <span>第 {page} / {totalPages} 页</span>
            <button onClick={() => goPage(page + 1)} disabled={page >= totalPages || loading}
              className="px-3.5 py-1.5 rounded-lg border border-gray-200 text-gray-700 disabled:text-gray-300 disabled:cursor-default hover:border-primary-300 hover:text-primary-600 disabled:hover:border-gray-200 transition-colors">下一页</button>
          </div>
          </>
        )}
      </CardContent>

      {target && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100">
              <h2 className="text-base font-bold text-gray-800">重置密码 · {target.username}</h2>
              <p className="text-xs text-gray-500 mt-1">重置后该账号现有登录全部失效，首次登录须改密。</p>
            </div>
            {issued ? (
              <div className="p-6 space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">临时密码（只显示一次）</label>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-lg font-mono text-sm select-all">{issued}</code>
                    <button onClick={() => copyText(issued)} className="shrink-0 flex items-center gap-1 text-xs px-2.5 py-2 rounded-lg border border-gray-200 text-gray-600 hover:text-primary-600 hover:border-primary-300 transition-colors">
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? '已复制' : '复制'}
                    </button>
                  </div>
                  <p className="text-xs text-gray-400 mt-2">发给本人登录后立即改密，关掉弹窗不再显示。</p>
                </div>
                <Button type="button" onClick={closeReset} className="w-full">完成</Button>
              </div>
            ) : (
              <form onSubmit={submitReset} className="p-6 space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">临时密码</label>
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <PasswordInput
                        value={password} required autoComplete="new-password"
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                        placeholder="至少 10 位，含字母和数字"
                      />
                    </div>
                    <button type="button" onClick={() => copyText(password)} className="shrink-0 flex items-center gap-1 text-xs px-2.5 py-2 rounded-lg border border-gray-200 text-gray-600 hover:text-primary-600 hover:border-primary-300 transition-colors">
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? '已复制' : '复制'}
                    </button>
                  </div>
                  <p className="text-xs text-gray-400 mt-1.5">已自动生成，可改；确认后只展示一次。</p>
                </div>
                {error && <p className="text-rose-500 text-xs font-medium">{error}</p>}
                <div className="flex gap-3 pt-1">
                  <Button type="button" variant="outline" onClick={closeReset} className="flex-1 bg-white">取消</Button>
                  <Button type="submit" disabled={saving} className="flex-1">{saving ? '处理中...' : '确认重置'}</Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {provisionOpen && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[calc(100dvh-32px)] overflow-y-auto">
            <div className="px-4 py-3 border-b border-gray-100">
              <h2 className="text-base font-bold text-gray-800">
                {provisionStage === 'issued' ? '临时账号已开通（只显示一次）' : '批量开通临时账号 · 预览'}
              </h2>
              <p className="text-xs text-gray-500 mt-1">
                {provisionStage === 'issued'
                  ? '请立即复制保存并逐个私发家长；关掉弹窗后临时密码不再显示。家长首次登录须改用户名和密码。'
                  : '以下为待开通名单，尚未生成账号和密码。确认后一次生成，临时密码只展示一次。'}
              </p>
            </div>
            <div className="p-4 space-y-3">
              {provisionLoading && provisionStage === 'preview' && provisionPreview.length === 0 ? (
                <p className="text-sm text-gray-400 py-6 text-center">加载预览名单…</p>
              ) : provisionError && provisionStage === 'preview' && provisionPreview.length === 0 ? (
                <p className="text-sm text-rose-500 py-6 text-center">
                  {provisionError}
                  <button onClick={openProvision} className="ml-2 text-primary-600 hover:underline">重试</button>
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs text-gray-400 border-b border-gray-100">
                          <th className="font-semibold py-2 pr-3">学员</th>
                          <th className="font-semibold py-2 pr-3 whitespace-nowrap">用户名</th>
                          {provisionStage === 'issued' && <th className="font-semibold py-2 pr-3 whitespace-nowrap">临时密码</th>}
                          {provisionStage === 'issued' && <th className="font-semibold py-2 pr-3 whitespace-nowrap">过期时间</th>}
                          <th className="font-semibold py-2 whitespace-nowrap">状态</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {(provisionStage === 'issued' ? provisionIssued : provisionPreview).map((a, i) => (
                          <tr key={a.account_id ?? a.student_id ?? a.id ?? a.username ?? i}>
                            <td className="py-2 pr-3 font-medium text-gray-800">{provisionStudentLabel(a)}</td>
                            <td className="py-2 pr-3 font-mono text-[13px] text-gray-700 whitespace-nowrap">{a.username || '（确认后生成）'}</td>
                            {provisionStage === 'issued' && (
                              <td className="py-2 pr-3 font-mono text-[13px] text-gray-800 whitespace-nowrap select-all">{provisionPassword(a) || '—'}</td>
                            )}
                            {provisionStage === 'issued' && (
                              <td className="py-2 pr-3 text-gray-500 text-xs whitespace-nowrap">{provisionExpiry(a)}</td>
                            )}
                            <td className="py-2 text-gray-500 text-xs whitespace-nowrap">{provisionStatus(a) || (provisionStage === 'issued' ? '已开通' : '待开通')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {(provisionStage === 'issued' ? provisionIssued : provisionPreview).length === 0 && (
                    <p className="text-sm text-gray-400 py-4 text-center">暂无待开通学员（在读学员均已有已设密账号，或后端名单为空）</p>
                  )}
                  {provisionError && <p className="text-rose-500 text-xs font-medium">{provisionError}</p>}
                </>
              )}
              <div className="flex gap-3 pt-1">
                {provisionStage === 'issued' ? (
                  <>
                    <button onClick={copyProvision} className="flex-1 flex items-center justify-center gap-1 text-sm px-3 py-2 rounded-lg border border-gray-200 text-gray-600 hover:text-primary-600 hover:border-primary-300 transition-colors">
                      {provisionCopied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                      {provisionCopied ? '已复制' : '复制全部清单'}
                    </button>
                    <Button type="button" onClick={closeProvision} className="flex-1">完成，关闭后不再显示</Button>
                  </>
                ) : (
                  <>
                    <Button type="button" variant="outline" onClick={closeProvision} className="flex-1 bg-white">取消</Button>
                    <Button type="button" onClick={confirmProvision} disabled={provisionLoading || provisionPreview.length === 0} className="flex-1">
                      {provisionLoading ? '处理中...' : `确认开通 ${provisionPreview.length} 个临时账号`}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
