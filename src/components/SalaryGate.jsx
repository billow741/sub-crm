import { useState, useEffect, useCallback } from 'react';
import { Lock } from 'lucide-react';
import { request, setSalaryToken, isSalaryUnlocked } from '../store/api';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import PasswordInput from './PasswordInput';
import { showToast } from './toast';

/*
 * SalaryGate：薪资结算密码门（原教师管理页内逻辑抽出，包D 迁入收付管理）。
 * 未解锁时只渲染锁定卡、不挂载 children、不发任何薪资请求，锁定态不露数；
 * 解锁后才渲染 children（TeacherPayments）。
 * 后端 403 SALARY_LOCKED 广播 crm:salary-locked 时自动回锁并卸载 children。
 */
export default function SalaryGate({ children, title = '薪资结算已锁定', description = '教师薪资属于敏感财务信息，验证授权密码后才能查看。' }) {
  const [unlocked, setUnlocked] = useState(() => isSalaryUnlocked());
  const [showModal, setShowModal] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    const onLocked = () => {
      setUnlocked(false);
      showToast('薪资验证已过期，请重新验证', 'error');
    };
    window.addEventListener('crm:salary-locked', onLocked);
    return () => window.removeEventListener('crm:salary-locked', onLocked);
  }, []);

  const closeModal = useCallback(() => {
    setShowModal(false);
    document.body.style.overflow = '';
    setPassword('');
    setPasswordError('');
  }, []);

  const verifyPassword = async () => {
    if (verifying) return;
    setVerifying(true);
    try {
      const data = await request('/settings/verify-teacher-payment-password', {
        method: 'POST',
        body: { password },
      });
      const result = data.data || data;
      if (result?.valid && result?.salary_token) {
        setSalaryToken(result.salary_token, result.expires_in);
        setUnlocked(true);
        window.dispatchEvent(new Event('crm:salary-unlocked'));
        closeModal();
      } else if (result?.valid) {
        setPasswordError('验证未返回薪资凭证，请重试');
      } else {
        setPasswordError('密码错误，请重试');
      }
    } catch (err) {
      setPasswordError('验证失败：' + err.message);
    } finally {
      setVerifying(false);
    }
  };

  if (unlocked) return children;

  return (
    <>
      <Card className="p-10 flex flex-col items-center text-center gap-3">
        <div className="p-3 bg-primary-50 text-primary-600 rounded-full">
          <Lock className="w-6 h-6" aria-hidden="true" />
        </div>
        <h2 className="text-lg font-bold text-gray-900">{title}</h2>
        <p className="text-sm text-gray-500 max-w-sm">
          {description}
        </p>
        <Button
          onClick={() => { setShowModal(true); document.body.style.overflow = 'hidden'; }}
          className="mt-1"
        >
          输入密码解锁
        </Button>
      </Card>

      {showModal && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="p-6 pb-2">
              <div className="flex items-center gap-2 mb-2 text-primary-600">
                <div className="p-2 bg-primary-50 rounded-lg">
                  <Lock className="w-5 h-5" aria-hidden="true" />
                </div>
                <h2 className="text-lg font-bold text-gray-900">薪资权限验证</h2>
              </div>
              <p className="text-gray-500 text-xs mt-1">
                查看教师薪资结算记录属于敏感财务操作，请输入授权密码：
              </p>
            </div>

            <div className="p-6 pt-3 space-y-3">
              <PasswordInput
                value={password}
                onChange={(e) => { setPassword(e.target.value); setPasswordError(''); }}
                onKeyDown={(e) => e.key === 'Enter' && verifyPassword()}
                placeholder="请输入授权密码"
                className="w-full px-3.5 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 text-sm"
                autoFocus
              />
              {passwordError && (
                <p className="text-rose-500 text-xs font-medium">{passwordError}</p>
              )}
            </div>

            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex gap-3 shrink-0">
              <Button variant="outline" onClick={closeModal} className="flex-1 bg-white">
                取消
              </Button>
              <Button onClick={verifyPassword} disabled={verifying} className="flex-1">
                {verifying ? '验证中…' : '确认验证'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
