import { useState, useEffect } from 'react';
import { Database, Settings, Calculator, Sparkles, AlertTriangle } from 'lucide-react';
import { adminOps, request } from '../store/api';
import { Card, CardHeader, CardContent } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import RegisteredAccounts from '../components/RegisteredAccounts';
import AlertCenter from '../components/AlertCenter';
import { useSearchParams } from 'react-router-dom';

export default function SettingsPage() {
  const [searchParams] = useSearchParams();
  const [message, setMessage] = useState({ type: '', text: '' });
  const [stats, setStats] = useState({ students: 0, packages: 0, classes: 0, payments: 0 });
  const [coefficient, setCoefficient] = useState('0.66');

  // 加载课时系数
  useEffect(() => {
    async function loadCoefficient() {
      try {
        const res = await request('/settings/short_class_coefficient');
        const val = res?.data?.value || res?.value || '0.66';
        setCoefficient(val);
      } catch(e) { /* 可能还没配置 */ }
    }
    loadCoefficient();
  }, []);

  const handleSaveCoefficient = async () => {
    try {
      await request('/settings', {
        method: 'PATCH',
        body: { short_class_coefficient: coefficient },
      });
      setMessage({ type: 'success', text: `课时系数已保存为 ${coefficient}` });
      setTimeout(() => setMessage({ type: '', text: '' }), 3000);
    } catch(e) {
      setMessage({ type: 'error', text: '保存失败：' + (e.message || '未知错误') });
    }
  };

  // 加载数据统计
  useEffect(() => {
    async function loadStats() {
      try {
        const data = await adminOps.getStats();
        if (data) {
          setStats({
            students: data.students || 0,
            packages: data.packages || 0,
            classes: data.classes || 0,
            payments: data.payments || 0,
          });
        }
      } catch (err) {
        console.error('加载统计失败:', err);
      }
    }
    loadStats();
  }, []);




  return (
    <div className="p-8 max-w-6xl mx-auto space-y-8 font-sans">
      <div className="flex items-center gap-4 border-b border-gray-200 pb-6">
        <div className="w-12 h-12 bg-gradient-to-br from-primary-100 to-primary-200 rounded-xl flex items-center justify-center text-primary-600 shadow-inner">
          <Settings className="w-6 h-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">系统设置</h1>
          <p className="text-sm text-gray-500 font-medium">全局配置 · 数据备份与统计信息</p>
        </div>
      </div>

      {/* 消息提示 */}
      {message.text && (
        <div className={`p-4 rounded-xl flex items-center gap-3 animate-in fade-in slide-in-from-top-2 font-bold ${
          message.type === 'success' ? 'bg-success-50 text-success-700 border border-success-200' : 'bg-danger-50 text-danger-700 border border-danger-200'
        }`}>
          {message.type === 'success' ? <Sparkles className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="space-y-8">
          {/* 数据统计 */}
          <Card className="overflow-hidden shadow-sm hover:shadow-md transition-shadow">
            <CardHeader className="bg-gray-50/50 border-b border-gray-100 flex items-center gap-2 px-6 py-4">
              <Database className="w-5 h-5 text-indigo-500" />
              <h2 className="font-bold text-gray-900 text-base">系统数据概览</h2>
            </CardHeader>
            <CardContent className="p-6">
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col justify-center items-center p-4 bg-white border border-gray-100 rounded-xl shadow-sm hover:border-indigo-200 transition-colors">
                  <div className="text-3xl font-black text-indigo-600 mb-1">{stats.students}</div>
                  <div className="text-xs font-bold text-gray-500 uppercase tracking-wider">入库学生</div>
                </div>
                <div className="flex flex-col justify-center items-center p-4 bg-white border border-gray-100 rounded-xl shadow-sm hover:border-primary-200 transition-colors">
                  <div className="text-3xl font-black text-primary-600 mb-1">{stats.packages}</div>
                  <div className="text-xs font-bold text-gray-500 uppercase tracking-wider">售出课时包</div>
                </div>
                <div className="flex flex-col justify-center items-center p-4 bg-white border border-gray-100 rounded-xl shadow-sm hover:border-blue-200 transition-colors">
                  <div className="text-3xl font-black text-blue-600 mb-1">{stats.classes}</div>
                  <div className="text-xs font-bold text-gray-500 uppercase tracking-wider">消课记录</div>
                </div>
                <div className="flex flex-col justify-center items-center p-4 bg-white border border-gray-100 rounded-xl shadow-sm hover:border-green-200 transition-colors">
                  <div className="text-3xl font-black text-green-600 mb-1">{stats.payments}</div>
                  <div className="text-xs font-bold text-gray-500 uppercase tracking-wider">财务流水</div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* 课时系数配置 */}
          <Card className="overflow-hidden shadow-sm hover:shadow-md transition-shadow">
            <CardHeader className="bg-primary-50/30 border-b border-primary-100 flex items-center gap-2 px-6 py-4">
              <Calculator className="w-5 h-5 text-primary-600" />
              <h2 className="font-bold text-gray-900 text-base">课时与计费基准配置</h2>
            </CardHeader>
            <CardContent className="p-6 space-y-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 justify-between">
                <div>
                  <label className="block text-sm font-bold text-gray-900 mb-1">25 分钟短课时折算系数</label>
                  <p className="text-xs text-gray-500">影响学生消课及购买。基准: 50分钟 = 1 课时</p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number" step="0.01" min="0.01" max="1"
                    value={coefficient}
                    onChange={(e) => setCoefficient(e.target.value)}
                    className="w-24 px-4 py-2 text-center font-bold text-gray-900 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary-500 focus:outline-none transition-shadow"
                  />
                  <Button variant="primary" onClick={handleSaveCoefficient}>
                    保存设置
                  </Button>
                </div>
              </div>
              
              <div className="bg-primary-50 border border-primary-100 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-2">
                  <Badge variant="secondary" className="bg-primary-200 text-primary-800 font-bold">试算示例</Badge>
                  <span className="text-xs text-gray-500">按当前系数 {coefficient || 0.66} 计算</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm text-gray-700 font-medium mt-3">
                  <div className="flex items-center justify-between border-b border-primary-200/50 pb-1">
                    <span>25分钟单次消课：</span>
                    <span className="font-bold text-gray-900">{coefficient || 0.66} 课时</span>
                  </div>
                  <div className="flex items-center justify-between border-b border-primary-200/50 pb-1">
                    <span>充值 25分钟 10节：</span>
                    <span className="font-bold text-gray-900">{((parseFloat(coefficient) || 0.66) * 10).toFixed(2)} 课时</span>
                  </div>
                  <div className="flex items-center justify-between border-b border-primary-200/50 pb-1">
                    <span>50分钟单次消课：</span>
                    <span className="font-bold text-gray-900">1.00 课时</span>
                  </div>
                  <div className="flex items-center justify-between border-b border-primary-200/50 pb-1">
                    <span>充值 50分钟 10节：</span>
                    <span className="font-bold text-gray-900">10.00 课时</span>
                  </div>
                </div>
                <p className="text-[10px] text-primary-600/80 mt-3 font-bold">* 注：教师薪酬结算按实际上课次数独立计费，不受此系数影响。</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 注册账号管理：搜索 + 管理员重置 */}
      <RegisteredAccounts />

      {/* 报错中心：九类分组忽略/恢复，待办格深链 ?type= 直达分组 */}
      <AlertCenter focusType={searchParams.get('type') || ''} />

      <div className="pt-8 pb-4 text-center">
        <Badge variant="secondary" className="bg-gray-100 text-gray-400 font-mono text-[10px]">
          SunnyBridge CRM System v1.0 • Built with React & Tailwind
        </Badge>
      </div>
    </div>
  );
}
