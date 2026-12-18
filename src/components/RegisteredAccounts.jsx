import { useState, useEffect, useCallback, useRef } from 'react';
import { KeyRound, Search, Copy, Check } from 'lucide-react';
import { request } from '../store/api';
import { Card, CardHeader, CardContent } from './ui/Card';
import { Button } from './ui/Button';
import PasswordInput from './PasswordInput';
import { showToast } from './toast';

// 注册账号管理（管理员）：列出 role=parent 账号（注册/老家长），按用户名搜索，可重置密码。
// 后端契约：GET /accounts?role=parent&search=用户名 → [{id, username, student_ids, has_password, must_change_password, created_at}]
// POST /accounts/:id/reset-password {password}；未设密影子账号后端返回明确错误。
// 重置后踢全设备 + 强制改密（与教师/机构重置同口径）。

function studentCount(a) {
  const v = a?.student_ids;
  if (Array.isArray(v)) return v.length;
  if (typeof v === 'string') {
    try { const p = JSON.parse(v); return Array.isArray(p) ? p.length : 0; } catch { return v ? v.split(',').filter(Boolean).length : 0; }
  }
  return Number(a?.student_count) || 0;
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

export default function RegisteredAccounts() {
  const [keyword, setKeyword] = useState('');
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [target, setTarget] = useState(null); // 待重置账号
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [issued, setIssued] = useState(''); // 重置成功后展示一次的临时密码
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);

  const load = useCallback(async (kw) => {
    setLoading(true); setLoadError('');
    try {
      const qs = new URLSearchParams({ role: 'parent' });
      if (kw) { qs.set('search', kw); qs.set('q', kw); }
      const r = await request(`/accounts?${qs.toString()}`);
      const list = Array.isArray(r.data) ? r.data : (r.data?.items || r.items || []);
      const parents = list.filter((a) => !a.role || a.role === 'parent');
      // 后端若未实现搜索参数，前端按用户名兜底过滤，保证搜索框行为一致
      setAccounts(kw ? parents.filter((a) => (a.username || '').toLowerCase().includes(kw.toLowerCase())) : parents);
    } catch (e) {
      setLoadError(e.message || '加载失败');
      setAccounts([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(''); }, [load]);

  const onSearch = (v) => {
    setKeyword(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => load(v.trim()), 350);
  };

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
      load(keyword.trim());
    } catch (err) {
      setError(err.message || '重置失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="overflow-hidden shadow-sm hover:shadow-md transition-shadow">
      <CardHeader className="bg-gray-50/50 border-b border-gray-100 flex items-center gap-2 px-6 py-4">
        <span className="flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-primary-600" />
          <h2 className="font-bold text-gray-900 text-base">注册账号</h2>
        </span>
        <span className="text-xs text-gray-400">家长/注册账号 · 重置后全设备下线、首次登录须改密</span>
      </CardHeader>
      <CardContent className="p-6 space-y-4">
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text" value={keyword} onChange={(e) => onSearch(e.target.value)}
            placeholder="搜索用户名"
            className="w-full pl-9 pr-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 text-sm"
          />
        </div>

        {loading ? (
          <p className="text-sm text-gray-400 py-6 text-center">加载中…</p>
        ) : loadError ? (
          <p className="text-sm text-rose-500 py-6 text-center">
            {loadError}
            <button onClick={() => load(keyword.trim())} className="ml-2 text-primary-600 hover:underline">重试</button>
          </p>
        ) : accounts.length === 0 ? (
          <p className="text-sm text-gray-400 py-6 text-center">{keyword.trim() ? '无匹配账号' : '暂无注册账号'}</p>
        ) : (
          <div className="divide-y divide-gray-100">
            {accounts.map((a) => {
              const set = hasPassword(a);
              return (
                <div key={a.id} className="flex items-center gap-3 py-3 text-sm">
                  <span className="font-medium text-gray-800 min-w-0 truncate flex-1">
                    {a.username || <span className="text-gray-400">（未设用户名）</span>}
                  </span>
                  <span className="text-gray-500 shrink-0">绑定学员 {studentCount(a)} 人</span>
                  <span className={`shrink-0 text-xs px-2 py-0.5 rounded-full ${!set ? 'bg-gray-100 text-gray-500' : a.must_change_password ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600'}`}>
                    {!set ? '未设密' : a.must_change_password ? '待首次改密' : '已设密'}
                  </span>
                  <span className="text-gray-400 text-xs shrink-0 hidden sm:inline">{(a.created_at || '').slice(0, 10)}</span>
                  {set ? (
                    <button onClick={() => openReset(a)} className="shrink-0 text-xs px-2 py-1 rounded-md text-gray-500 hover:text-primary-600 hover:bg-primary-50 transition-colors">重置密码</button>
                  ) : (
                    <span className="shrink-0 text-xs text-gray-400" title="未设密的影子账号没有密码可重置，须先绑码开通并设密">未设密，不可重置</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      {target && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100">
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
    </Card>
  );
}
