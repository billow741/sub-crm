import { useState } from 'react';
import { KeyRound, UserCog } from 'lucide-react';
import { request } from '../store/api';
import { Button } from './ui/Button';
import PasswordInput from './PasswordInput';
import { showToast } from './toast';

// 账号管理（管理员）：教师/机构卡片上的登录账号状态与开通/改名/重置
// account 为 null 表示未开通；onChanged 刷新父级账号列表
export default function AccountManager({ role, ownerId, ownerName, account, onChanged }) {
  const [mode, setMode] = useState(null); // create | rename | reset
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const open = (m) => { setMode(m); setUsername(account?.username || ''); setPassword(''); setError(''); };
  const close = () => { setMode(null); setPassword(''); setError(''); };

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      if (mode === 'create') {
        await request('/accounts', { method: 'POST', body: { role, [role === 'teacher' ? 'teacher_id' : 'org_id']: ownerId, username: username.trim(), password } });
      } else if (mode === 'rename') {
        await request(`/accounts/${encodeURIComponent(account.id)}`, { method: 'PATCH', body: { username: username.trim() } });
      } else {
        await request(`/accounts/${encodeURIComponent(account.id)}/reset-password`, { method: 'POST', body: { password } });
      }
      showToast(
        mode === 'create' ? `已为「${ownerName}」开通登录账号 ${username.trim()}`
          : mode === 'rename' ? `「${ownerName}」用户名已改为 ${username.trim()}`
          : `「${ownerName}」密码已重置，现有登录已失效，首次登录须改密`,
        'success'
      );
      close();
      onChanged?.();
    } catch (err) {
      setError(err.message || '操作失败');
    } finally {
      setSaving(false);
    }
  };

  const title = mode === 'create' ? `开通登录账号 · ${ownerName}` : mode === 'rename' ? `改用户名 · ${ownerName}` : `重置密码 · ${ownerName}`;

  return (
    <div className="mt-3 pt-3 border-t border-gray-100">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs text-gray-500 min-w-0">
          <KeyRound className="w-3.5 h-3.5 text-gray-400 shrink-0" />
          {account
            ? <span className="truncate">账号 <b className="text-gray-700">{account.username}</b>{account.must_change_password ? '（待首次改密）' : ''}</span>
            : <span className="text-amber-600">未开通登录账号</span>}
        </span>
        <span className="flex gap-1 shrink-0">
          {account ? (
            <>
              <button onClick={() => open('rename')} className="text-xs px-2 py-1 rounded-md text-gray-500 hover:text-primary-600 hover:bg-primary-50 transition-colors">改用户名</button>
              <button onClick={() => open('reset')} className="text-xs px-2 py-1 rounded-md text-gray-500 hover:text-primary-600 hover:bg-primary-50 transition-colors">重置密码</button>
            </>
          ) : (
            <button onClick={() => open('create')} className="text-xs px-2 py-1 rounded-md font-medium text-primary-600 hover:bg-primary-50 transition-colors flex items-center gap-1">
              <UserCog className="w-3.5 h-3.5" />开通账号
            </button>
          )}
        </span>
      </div>

      {mode && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100">
              <h2 className="text-base font-bold text-gray-800">{title}</h2>
              {mode === 'reset' && <p className="text-xs text-gray-500 mt-1">重置后该账号现有登录全部失效，首次登录须改密。</p>}
              {mode === 'create' && <p className="text-xs text-gray-500 mt-1">初始密码发给本人，首次登录须改密。</p>}
            </div>
            <form onSubmit={submit} className="p-6 space-y-4">
              {mode !== 'reset' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">用户名</label>
                  <input
                    type="text" value={username} autoFocus required
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="3-32 位字母、数字或 ._-"
                  />
                </div>
              )}
              {mode !== 'rename' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{mode === 'create' ? '初始密码' : '新初始密码'}</label>
                  <PasswordInput
                    value={password} required autoComplete="new-password"
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="至少 10 位，含字母和数字"
                  />
                </div>
              )}
              {error && <p className="text-rose-500 text-xs font-medium">{error}</p>}
              <div className="flex gap-3 pt-1">
                <Button type="button" variant="outline" onClick={close} className="flex-1 bg-white">取消</Button>
                <Button type="submit" disabled={saving} className="flex-1">{saving ? '处理中...' : '确认'}</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
