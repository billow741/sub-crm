import { useState, useRef, useCallback } from 'react';
import { KeyRound, X } from 'lucide-react';
import { changePassword } from '../store/api';
import PasswordInput from './PasswordInput';
import { useDialogA11y } from './Modal';

// A方案改密弹窗（管理端/机构端共用）：POST /auth/change-password
// forcedPrompt=true 为首次登录强提示：可「稍后再说」关闭，下次登录仍会提醒（不强制拦截，避免改密端点异常时锁死账号）。
export default function ChangePasswordModal({ open, onClose, forcedPrompt = false, token = '' }) {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const panelRef = useRef(null);
  const reset = () => {
    setOldPassword(''); setNewPassword(''); setConfirmPassword('');
    setError(''); setDone(false); setSubmitting(false);
  };
  const handleClose = useCallback(() => { reset(); onClose(); }, [onClose]);
  useDialogA11y(open, handleClose, panelRef);
  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!oldPassword) { setError('请输入旧密码'); return; }
    if (newPassword.length < 10 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError('新密码至少 10 位，且须同时包含字母和数字'); return;
    }
    if (newPassword === oldPassword) { setError('新密码不能与旧密码相同'); return; }
    if (newPassword !== confirmPassword) { setError('两次输入的新密码不一致'); return; }
    setSubmitting(true);
    try {
      await changePassword(oldPassword, newPassword, token);
      setDone(true);
    } catch (err) {
      // 后端错误信息原样展示（旧密码错误/新密码太弱/绑定码账号无密码等）
      setError(err.message || '修改失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls = 'w-full px-4 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-800/50 p-4">
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="修改密码" tabIndex={-1} className="bg-white rounded-2xl shadow-xl max-w-md w-full p-8 relative outline-none">
        <button type="button" onClick={handleClose} aria-label="关闭"
          className="absolute top-4 right-4 p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg">
          <X size={18} />
        </button>
        <div className="text-center mb-6">
          <div className="w-14 h-14 bg-primary-100 rounded-full flex items-center justify-center mx-auto mb-3">
            <KeyRound className="w-7 h-7 text-primary-600" />
          </div>
          <h2 className="text-xl font-bold text-gray-800">修改密码</h2>
          {forcedPrompt && !done && (
            <p className="text-sm text-amber-600 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 mt-3">
              首次登录请立即把初始密码改成自己的密码，下次登录仍会提醒。
            </p>
          )}
        </div>

        {done ? (
          <div className="space-y-4">
            <p className="text-green-600 text-sm text-center bg-green-50 border border-green-100 rounded-lg py-3">
              ✓ 密码已修改，下次登录请使用新密码。
            </p>
            <button type="button" onClick={handleClose}
              className="w-full bg-primary-600 text-white py-3 rounded-lg font-medium hover:bg-primary-700 transition-colors">
              完成
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <PasswordInput  value={oldPassword} onChange={(e) => setOldPassword(e.target.value)}
              placeholder="旧密码" autoComplete="current-password" autoFocus className={inputCls} />
            <PasswordInput  value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
              placeholder="新密码（至少 10 位，含字母和数字）" autoComplete="new-password" className={inputCls} />
            <PasswordInput  value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="确认新密码" autoComplete="new-password" className={inputCls} />
            {error && <p className="text-red-500 text-sm text-center bg-red-50 rounded-lg py-2 px-3">{error}</p>}
            <button type="submit" disabled={submitting}
              className="w-full bg-primary-600 text-white py-3 rounded-lg font-medium hover:bg-primary-700 transition-colors disabled:opacity-60">
              {submitting ? '提交中...' : '确认修改'}
            </button>
            {forcedPrompt && (
              <button type="button" onClick={handleClose}
                className="w-full py-2 text-sm text-gray-500 hover:text-gray-700">
                稍后再说
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
