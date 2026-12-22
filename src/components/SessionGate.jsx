import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { login, me, getSessionToken, setUserRole, mustChangePassword, clearSessionToken } from '../store/api';
import ChangePasswordModal from './ChangePasswordModal';
import PasswordInput from './PasswordInput';

// A方案：服务端账号密码登录（替代前端写死密码门 PasswordProtect）
export default function SessionGate({ children }) {
  const [state, setState] = useState(getSessionToken() ? 'checking' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  // 首次登录强提示改密：must_change_password 为真时登录/恢复会话后弹出，可关闭、每次登录再提醒
  const [showChangePassword, setShowChangePassword] = useState(false);

  // 后端 must_change 强制拦截（403 MUST_CHANGE_PASSWORD）时引导改密
  useEffect(() => {
    const onMustChange = () => setShowChangePassword(true);
    window.addEventListener('crm:must-change-password', onMustChange);
    return () => window.removeEventListener('crm:must-change-password', onMustChange);
  }, []);

  // 401 统一处理（包C）：api.js 清 token 后广播，此处回登录页（机构端 scope 不归这里管）
  useEffect(() => {
    const onUnauthorized = (e) => {
      if (e.detail?.scope === 'org') return;
      setPassword('');
      setShowChangePassword(false);
      if (e.detail?.message) setError(e.detail.message);
      setState('login');
    };
    window.addEventListener('crm:unauthorized', onUnauthorized);
    return () => window.removeEventListener('crm:unauthorized', onUnauthorized);
  }, []);

  // A1：管理端只认 admin/org。教师/家长账号（或带 teacher_id 的账号）弹回登录并清会话，
  // 不进管理端壳；薪资等管理功能更不经教师门户暴露。role 缺失时不误锁（后端 portal=crm 兜底）。
  const rejectNonCrmRole = (acc) => {
    const role = acc?.role || acc?.account?.role || '';
    const teacherId = acc?.teacher_id ?? acc?.account?.teacher_id;
    if ((role && role !== 'admin' && role !== 'org') || (teacherId != null && role !== 'admin')) {
      clearSessionToken();
      setUserRole('');
      setPassword('');
      setShowChangePassword(false);
      setError(role === 'teacher' || teacherId != null
        ? '教师账号请使用教师门户登录，不能进入管理端。'
        : '该账号无管理端权限，请使用对应门户登录。');
      setState('login');
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (state !== 'checking') return;
    me().then((acc) => {
      if (rejectNonCrmRole(acc)) return;
      setUserRole(acc.role || '');
      if (mustChangePassword(acc)) setShowChangePassword(true);
      setState('in');
    }).catch((err) => {
      if (err?.code === 'MUST_CHANGE_PASSWORD') { setShowChangePassword(true); setState('in'); }
      else setState('login');
    });
  }, [state]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const loginResult = await login(username.trim(), password, 'crm');
      const acc = await me();
      if (rejectNonCrmRole(acc)) return;
      setUserRole(acc.role || '');
      if (mustChangePassword(loginResult) || mustChangePassword(acc)) setShowChangePassword(true);
      setState('in');
    } catch (err) {
      if (err?.code === 'MUST_CHANGE_PASSWORD') {
        // 初始密码未改被后端拦截：先进系统并弹出改密引导
        setShowChangePassword(true);
        setState('in');
      } else if (err?.status === 429 || err?.code === 'RATE_LIMITED') {
        // 登录统一一期：失败锁定改 429（旧口径 401），不再误报密码错误
        setError('登录失败次数过多，账号已暂时锁定，请稍后再试（约 10 分钟后）');
      } else {
        setError('账号或密码错误，请重试');
      }
    }
  };

  if (state === 'in') return (
    <>
      {children}
      <ChangePasswordModal open={showChangePassword} forcedPrompt
        onClose={() => setShowChangePassword(false)} />
    </>
  );
  if (state === 'checking') return null;

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100">
      <div className="bg-white p-8 rounded-2xl shadow-xl max-w-md w-full mx-4">
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-primary-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <Lock className="w-8 h-8 text-primary-600" />
          </div>
          <h1 className="text-2xl font-bold text-gray-800">阳光桥 CRM</h1>
          <p className="text-gray-500 mt-2">请登录访问系统</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <input type="text" value={username} onChange={(e) => setUsername(e.target.value)}
            placeholder="账号" autoComplete="username" autoFocus
            className="w-full px-4 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
          <PasswordInput  value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder="密码" autoComplete="current-password"
            className="w-full px-4 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500" />
          {error && <p className="text-red-500 text-sm text-center">{error}</p>}
          <button type="submit" className="w-full bg-primary-600 text-white py-3 rounded-lg font-medium hover:bg-primary-700 transition-colors">
            进入系统
          </button>
        </form>
      </div>
    </div>
  );
}
