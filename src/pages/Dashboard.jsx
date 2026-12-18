import { useState, useEffect, useCallback } from 'react';
import { Users, Package, CreditCard, Calendar, AlertTriangle, ArrowRight, Loader2, Clock, Receipt } from 'lucide-react';
import { getStats, getTodayClasses, getTodos } from '../store';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { PageShell, PageHeader } from '../components/PageShell';

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [todayClasses, setTodayClasses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [todos, setTodos] = useState(null);
  const [todosError, setTodosError] = useState('');
  const loadTodos = useCallback(async () => {
    try { setTodosError(''); setTodos(await getTodos()); }
    catch (err) { setTodos(null); setTodosError(err.message || '待办加载失败'); }
  }, []);
  useEffect(() => { loadTodos(); }, [loadTodos]);

  const loadStats = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [data, classes] = await Promise.all([getStats(), getTodayClasses()]);
      setStats(data);
      setTodayClasses(classes);
    } catch (err) {
      console.error('加载统计失败:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  if (loading) {
    return (
      <div className="p-4 md:p-8 space-y-6">
        <div className="animate-pulse">
          <div className="h-8 bg-gray-200 rounded w-48 mb-2"></div>
          <div className="h-4 bg-gray-200 rounded w-64"></div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 md:gap-6">
          {[...Array(6)].map((_, i) => (
            <Card key={i} className="animate-pulse">
              <CardContent>
                <div className="h-10 w-10 bg-gray-200 rounded-lg mb-4"></div>
                <div className="h-8 bg-gray-200 rounded w-16 mb-2"></div>
                <div className="h-4 bg-gray-200 rounded w-24"></div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 md:p-8">
        <Card className="border-danger-200 bg-danger-50">
          <CardContent className="text-center py-8">
            <AlertTriangle className="w-12 h-12 mx-auto mb-3 text-danger-500" aria-hidden="true" />
            <h3 className="text-lg font-medium text-danger-800 mb-2">加载失败</h3>
            <p className="text-danger-600 mb-4">{error}</p>
            <button
              onClick={loadStats}
              className="px-4 py-2 bg-danger-500 text-white rounded-lg hover:bg-danger-600 transition-colors focus-visible:ring-2 focus-visible:ring-danger-500 focus-visible:outline-none"
            >
              重试
            </button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const statCards = [
    {
      title: '今日课程',
      value: stats?.todayClasses || 0,
      icon: Calendar,
      color: 'bg-primary-500',
    },
    {
      title: '本月新增学生',
      value: stats?.newStudentsThisMonth || 0,
      icon: Users,
      color: 'bg-success-500',
    },
    {
      title: '活跃学生',
      value: stats?.activeStudents || 0,
      icon: Users,
      color: 'bg-indigo-500',
    },
    {
      title: '本月消课数',
      value: stats?.classesThisMonth || 0,
      icon: Package,
      color: 'bg-warning-500',
    },
    {
      title: '本月收入',
      value: `¥${(stats?.revenueThisMonth || 0).toLocaleString()}`,
      // 包B三线合并：个人充值+机构包实收+机构结算实收
      sub: stats?.revenueBreakdown
        ? `个人 ¥${(stats.revenueBreakdown.personal || 0).toLocaleString()} · 机构 ¥${((stats.revenueBreakdown.org_package || 0) + (stats.revenueBreakdown.org_settlement || 0)).toLocaleString()}`
        : undefined,
      icon: CreditCard,
      color: 'bg-emerald-500',
    },
    {
      title: '待收账款',
      value: `¥${(stats?.pendingReceivables || 0).toLocaleString()}`,
      sub: stats?.pendingBreakdown
        ? `结算 ¥${(stats.pendingBreakdown.org_settlements || 0).toLocaleString()} · 历史包 ¥${(stats.pendingBreakdown.org_packages || 0).toLocaleString()}`
        : undefined,
      icon: Receipt,
      color: 'bg-danger-500',
    },
  ];

  return (
    <PageShell>
      <PageHeader title="仪表盘" subtitle="欢迎使用阳光桥 CRM 系统" />


      {/* 今日待办（包E）：真实计数，0 弱化，点击直达对应页带筛选；失败显错误不假空 */}
      <Card>
        <CardContent>
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-primary-100 rounded-lg">
              <Clock className="w-5 h-5 text-primary-600" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-semibold text-gray-800">今日待办</h2>
            {todos?.date && <span className="text-sm text-gray-500">{todos.date}</span>}
          </div>
          {todosError ? (
            <div className="flex items-center justify-between gap-3 p-4 bg-danger-50 border border-danger-200 rounded-lg" role="alert">
              <span className="text-sm text-danger-700">待办加载失败：{todosError}（不是没有待办）</span>
              <button onClick={loadTodos} className="px-3 py-1.5 text-sm bg-danger-500 text-white rounded-lg hover:bg-danger-600 focus-visible:ring-2 focus-visible:ring-danger-500 focus-visible:outline-none">重试</button>
            </div>
          ) : !todos ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3" aria-busy="true">
              {[...Array(10)].map((_, i) => <div key={i} className="h-[72px] bg-gray-100 rounded-lg animate-pulse" />)}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {[
                { key: 'new_leads', label: '新线索', to: '/settings?type=new_lead' },
                { key: 'comms_pending_forward', label: '家校待转交', to: '/settings?type=comms_pending_forward' },
                { key: 'comms_pending_publish', label: '家校待放行', to: '/settings?type=comms_pending_publish' },
                { key: 'comms_forward_overdue', label: '转交超时', to: '/settings?type=comms_forward_overdue', hint: `超 ${todos.forward_overdue_hours || 24} 小时未回` },
                { key: 'overdue_feedback', label: '欠反馈', to: '/settings?type=overdue_feedback', hint: todos.items.overdue_feedback?.oldest_date ? `最早 ${todos.items.overdue_feedback.oldest_date}` : '昨日及更早' },
                { key: 'today_missing_link', label: '今日未填会议链接', to: '/settings?type=missing_link' },
                { key: 'low_hours', label: '课时 ≤3', to: '/settings?type=low_hours', hint: todos.items.low_hours?.depleted_count ? `含 ≤0 共 ${todos.items.low_hours.depleted_count} 人` : undefined },
                { key: 'org_settlements_pending', label: '机构待结算', to: '/settings?type=org_settlement_pending', hint: todos.items.org_settlements_pending?.balance_due ? `待收 ¥${todos.items.org_settlements_pending.balance_due.toLocaleString()}` : undefined },
                { key: 'teacher_unsettled', label: '教师未结课', to: '/settings?type=teacher_unsettled', hint: todos.items.teacher_unsettled?.teachers ? `${todos.items.teacher_unsettled.teachers} 位教师` : undefined },
              ].filter((it) => todos.items[it.key]).map((it) => {
                const count = todos.items[it.key].count;
                const active = count > 0;
                return (
                  <Link key={it.key} to={it.to} title={it.hint || it.label}
                    className={`block p-3 rounded-lg border transition-colors focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none ${active ? 'bg-primary-50 border-primary-200 hover:bg-primary-100' : 'bg-gray-50 border-gray-100 opacity-60 hover:opacity-100'}`}>
                    <div className={`text-2xl font-bold ${active ? 'text-primary-700' : 'text-gray-500'}`}>{count}</div>
                    <div className={`text-sm mt-0.5 ${active ? 'text-gray-800' : 'text-gray-500'}`}>{it.label}</div>
                    {it.hint && active && <div className="text-xs text-gray-500 mt-0.5 truncate">{it.hint}</div>}
                  </Link>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 统计卡片 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 md:gap-6">
        {statCards.map((card, index) => (
          <Card key={index}>
            <CardContent>
              <div className="flex items-center justify-between mb-4">
                <div className={`${card.color} p-3 rounded-lg shadow-sm`}>
                  <card.icon className="w-5 h-5 md:w-6 md:h-6 text-white" aria-hidden="true" />
                </div>
              </div>
              <div className="text-2xl md:text-3xl font-bold text-gray-800">{card.value}</div>
              <div className="text-sm text-gray-500 mt-1">{card.title}</div>
              {card.sub && <div className="text-xs text-gray-400 mt-0.5">{card.sub}</div>}
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 md:gap-8">
        {/* 主要内容区 (占 2 栏) */}
        <div className="xl:col-span-2 space-y-6 md:space-y-8">
          {/* 今日课程 */}
          {todayClasses.length > 0 && (
            <Card>
              <CardContent>
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-2 bg-primary-100 rounded-lg">
                    <Clock className="w-5 h-5 text-primary-600" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-gray-800">今日课程</h2>
                    <p className="text-sm text-gray-500">即将上课的安排</p>
                  </div>
                  <Badge variant="primary" className="ml-auto">
                    {todayClasses.length} 节
                  </Badge>
                </div>
                <div className="space-y-3">
                  {todayClasses.map((cls) => (
                    <div key={cls.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-gray-50 rounded-lg border border-gray-100 gap-4">
                      <div className="flex items-center gap-4">
                        <div className="text-center min-w-[70px]">
                          <div className="text-xl md:text-2xl font-bold text-primary-600">
                            {cls.start_time?.substring(0, 5) || '--:--'}
                          </div>
                          <div className="text-xs text-gray-500">-{cls.end_time?.substring(0, 5) || '--:--'}</div>
                        </div>
                        <div className="hidden sm:block w-px h-10 bg-gray-200"></div>
                        <div>
                          <div className="font-medium text-gray-800">{cls.student_name || '未知学生'}</div>
                          <div className="text-sm text-gray-500 mt-0.5 flex items-center gap-1">
                            <span className="truncate max-w-[120px]" title={cls.teacher}>{cls.teacher || '未指定老师'}</span>
                            <span>·</span>
                            <span className="truncate max-w-[120px]" title={cls.subject}>{cls.subject || '未指定科目'}</span>
                          </div>
                        </div>
                      </div>
                      <div className="text-left sm:text-right flex items-center justify-between sm:block">
                        <span className="sm:hidden text-sm text-gray-500">状态：</span>
                        <Badge variant={cls.status === 'scheduled' ? 'success' : 'default'}>
                          {cls.status === 'scheduled' ? '已预约' : cls.status}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* 快捷操作 */}
          <Card>
            <CardContent>
              <h2 className="text-lg font-semibold text-gray-800 mb-4">快捷操作</h2>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3 md:gap-4">
                <Link
                  to="/students?action=add"
                  className="flex flex-col items-center justify-center p-4 md:p-6 bg-primary-50 rounded-lg hover:bg-primary-100 transition-colors focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none group"
                >
                  <Users className="w-6 h-6 md:w-8 md:h-8 mb-2 md:mb-3 text-primary-500 group-hover:scale-110 transition-transform duration-200" aria-hidden="true" />
                  <span className="text-sm md:text-base text-primary-700 font-medium">添加学生</span>
                </Link>
                <Link
                  to="/settings"
                  className="flex flex-col items-center justify-center p-4 md:p-6 bg-gray-50 rounded-lg hover:bg-gray-100 transition-colors focus-visible:ring-2 focus-visible:ring-gray-500 focus-visible:outline-none group col-span-2 md:col-span-1"
                >
                  <Package className="w-6 h-6 md:w-8 md:h-8 mb-2 md:mb-3 text-gray-500 group-hover:scale-110 transition-transform duration-200" aria-hidden="true" />
                  <span className="text-sm md:text-base text-gray-700 font-medium">数据管理</span>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* 侧边栏 (占 1 栏) */}
        <div className="space-y-6 md:space-y-8">
          {/* 课时预警 */}
          <Card>
            <CardContent>
              <div className="flex items-center gap-3 mb-6">
                <div className="p-2 bg-danger-100 rounded-lg">
                  <AlertTriangle className="w-5 h-5 text-danger-600" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-gray-800">课时预警</h2>
                </div>
                {stats?.warningStudents > 0 && (
                  <Badge variant="danger" className="ml-auto">
                    {stats.warningStudents} 人
                  </Badge>
                )}
              </div>
              <p className="text-sm text-gray-500 mb-4">剩余课时 ≤3 节的在读学生</p>

              {stats?.warningStudentDetails?.length > 0 ? (
                <div className="space-y-3">
                  {stats.warningStudentDetails.map((student) => (
                    <Link
                      key={student.id}
                      to={`/students/${student.id}`}
                      className="flex items-center justify-between p-3 md:p-4 bg-danger-50 rounded-lg hover:bg-danger-100 transition-colors focus-visible:ring-2 focus-visible:ring-danger-500 focus-visible:outline-none group"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-white shadow-sm border border-danger-100 rounded-full flex items-center justify-center shrink-0">
                          <span className="text-danger-600 font-medium">
                            {student.name?.charAt(0) || '学'}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <div className="font-medium text-gray-800 truncate">{student.name}</div>
                          <div className="text-xs md:text-sm text-gray-500 truncate">{student.phone}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-danger-600 shrink-0">
                        <span className="font-semibold text-sm">剩 {student.remaining_hours || 0} 节</span>
                        <ArrowRight size={16} className="group-hover:translate-x-1 transition-transform" aria-hidden="true" />
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8 text-gray-500 bg-gray-50 rounded-lg border border-dashed border-gray-200">
                  <AlertTriangle className="w-10 h-10 mx-auto mb-2 opacity-50" aria-hidden="true" />
                  <p className="text-sm">暂无课时预警</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}
