import { useState, useEffect, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, NavLink, Navigate, useLocation } from 'react-router-dom';
import SessionGate from './components/SessionGate';
import ChangePasswordModal from './components/ChangePasswordModal';
import { ToastHost } from './components/toast';
import { LayoutDashboard, BarChart2, Users, CreditCard, Settings, Calendar, GraduationCap, CalendarDays, Building2, Receipt, Package, Book, Menu, X, Inbox, MessageSquare, KeyRound, LogOut, Sparkles } from 'lucide-react';

const Dashboard = lazy(() => import('./pages/Dashboard')); // P0 路由代码分割
const Leads = lazy(() => import('./pages/Leads')); // P0 路由代码分割
const Comms = lazy(() => import('./pages/Comms')); // P0 路由代码分割
const Students = lazy(() => import('./pages/Students')); // P0 路由代码分割
const StudentDetail = lazy(() => import('./pages/StudentDetail')); // P0 路由代码分割
const Payments = lazy(() => import('./pages/Payments')); // P0 路由代码分割
const SettingsPage = lazy(() => import('./pages/Settings')); // P0 路由代码分割
const Classes = lazy(() => import('./pages/Classes')); // P0 路由代码分割
const Teachers = lazy(() => import('./pages/Teachers')); // P0 路由代码分割
const StageReports = lazy(() => import('./pages/StageReports')); // P0 路由代码分割
const Schedule = lazy(() => import('./pages/Schedule')); // P0 路由代码分割
const TeacherPortal = lazy(() => import('./pages/TeacherPortal')); // P0 路由代码分割
const Organizations = lazy(() => import('./pages/Organizations')); // P0 路由代码分割
const OrgLogin = lazy(() => import('./pages/OrgLogin')); // P0 路由代码分割
const OrgPortal = lazy(() => import('./pages/OrgPortal')); // P0 路由代码分割
const OrgSettlements = lazy(() => import('./pages/OrgSettlements')); // P0 路由代码分割
const OrgPackages = lazy(() => import('./pages/OrgPackages')); // P0 路由代码分割
const Textbooks = lazy(() => import('./pages/Textbooks')); // P0 路由代码分割
const Reports = lazy(() => import('./pages/Reports')); // P0 路由代码分割
import { getUserRole, logout, getTodos } from './store';

// 侧栏六域分组（包D）：现有路由全保留，学员详情 /students/:id 与
// 教师巡检 /teacher/:teacherId 为隐藏路由，不进侧栏。
// 薪资结算已从教师管理迁入收付管理双子 Tab（收款记录｜薪资结算）。
const NAV_GROUPS = [
  { label: '工作台', items: [
    { to: '/', label: '仪表盘', icon: LayoutDashboard, end: true },
  ] },
  { label: '招生与学员', items: [
    { to: '/leads', label: '预约线索', icon: Inbox, badge: 'leads' },
    { to: '/students', label: '学生管理', icon: Users },
    { to: '/comms', label: '家校沟通', icon: MessageSquare, badge: 'comms' },
  ] },
  { label: '教学运营', items: [
    { to: '/schedule', label: '排课管理', icon: CalendarDays },
    { to: '/classes', label: '上课记录', icon: Calendar },
    { to: '/teachers', label: '教师管理', icon: GraduationCap, badge: 'teachersMgmt', teachersOnly: true },
    { to: '/stage-reports', label: '智能教研', icon: Sparkles, adminOnly: true },
    { to: '/textbooks', label: '教材库', icon: Book, textbooksOnly: true },
  ] },
  { label: '财务', items: [
    { to: '/payments', label: '收付管理', icon: CreditCard, badge: 'payments' },
    { to: '/org-settlements', label: '机构结算', icon: Receipt },
  ] },
  { label: '机构合作', items: [
    { to: '/organizations', label: '机构管理', icon: Building2 },
    { to: '/org-packages', label: '课时包', icon: Package },
  ] },
  { label: '内容与系统', items: [
    { to: '/reports', label: '数据报表', icon: BarChart2, reportsOnly: true },
    { to: '/settings', label: '设置', icon: Settings },
  ] },
];

function Sidebar({ isOpen, setIsOpen }) {
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [badges, setBadges] = useState(null); // 包E 待办角标：失败保持 null 不显示假数
  const location = useLocation();
  useEffect(() => {
    let alive = true;
    getTodos().then((d) => {
      if (!alive || !d) { if (alive) setBadges(null); return; }
      // 未结课人数(badges.teachers)是结算的事,角标挂收付管理;
      // 教师管理角标=欠反馈+今日未填链接(均已排除已忽略),无则不显示。
      const items = d.items || {};
      setBadges({
        ...(d.badges || {}),
        payments: d.badges?.teachers || 0,
        teachersMgmt: (items.overdue_feedback?.count ?? 0) + (items.today_missing_link?.count ?? items.missing_link?.count ?? 0),
      });
    })
      .catch(() => { if (alive) setBadges(null); });
    return () => { alive = false; };
  }, [location.pathname]);
  const userRole = getUserRole() || '';
  const canViewReports = userRole === 'admin' || userRole === 'org';
  const canViewTeachers = userRole === 'admin' || userRole === 'org';
  const canViewTextbooks = userRole === 'admin' || userRole === 'org';
  const isAdmin = userRole === 'admin';

  // Close sidebar on route change on mobile
  useEffect(() => {
    setIsOpen(false);
  }, [location, setIsOpen]);

  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div 
          className="fixed inset-0 bg-gray-800/50 z-20 md:hidden transition-opacity" 
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Sidebar container */}
      <div 
        className={`fixed inset-y-0 left-0 w-64 bg-white border-r border-gray-200 z-30 flex flex-col transition-transform duration-300 ease-in-out md:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
          <div className="min-w-0">
            <img src="/sunblogo-wide.webp" alt="SunnyBridge" className="h-9 w-auto max-w-[190px] object-contain" />
            <p className="text-xs text-gray-500 mt-1">阳光桥少儿英语 CRM</p>
          </div>
          <button 
            className="md:hidden p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg"
            onClick={() => setIsOpen(false)}
            aria-label="关闭菜单"
          >
            <X size={20} />
          </button>
        </div>

        <nav className="flex-1 px-3 py-3 overflow-y-auto" aria-label="主导航">
          {NAV_GROUPS.map((group) => {
            const items = group.items.filter((item) => (!item.reportsOnly || canViewReports) && (!item.teachersOnly || canViewTeachers) && (!item.textbooksOnly || canViewTextbooks) && (!item.adminOnly || isAdmin));
            if (items.length === 0) return null;
            return (
              <div key={group.label} className="mb-3 last:mb-0">
                <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-wider text-gray-500">{group.label}</p>
                <div className="space-y-0.5">
                  {items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) => `flex items-center gap-3 px-3 py-2 rounded-lg text-[15px] transition-colors focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none ${isActive ? 'bg-gradient-to-r from-primary-600 to-primary-700 text-white font-semibold shadow-sm' : 'text-gray-600 hover:bg-primary-50 hover:text-primary-700'}`}
                    >
                      <item.icon size={19} aria-hidden="true" className="shrink-0" />
                      <span className="flex-1">{item.label}</span>
                      {item.badge && badges?.[item.badge] > 0 && (
                        <span aria-label={`${badges[item.badge]} 项待办`}
                          className="min-w-[20px] px-1.5 py-0.5 text-xs font-semibold text-center text-white bg-danger-500 rounded-full">
                          {badges[item.badge] > 99 ? '99+' : badges[item.badge]}
                        </span>
                      )}
                    </NavLink>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="p-4 border-t border-gray-200">
          <button type="button" onClick={() => setShowChangePassword(true)} className="w-full flex items-center justify-center gap-2 px-4 py-2 mb-2 text-sm text-gray-500 hover:text-primary-600 hover:bg-primary-50 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
            <KeyRound size={16} aria-hidden="true" />
            <span>修改密码</span>
          </button>
          <NavLink to="/org-login" className="flex items-center justify-center gap-2 px-4 py-2 mb-2 text-sm text-gray-500 hover:text-primary-600 hover:bg-primary-50 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
            <Building2 size={16} aria-hidden="true" />
            <span>机构端入口</span>
          </NavLink>
          <button type="button" onClick={() => { if (window.confirm('确定要退出登录吗？')) logout(); }} className="w-full flex items-center justify-center gap-2 px-4 py-2 mb-2 text-sm text-gray-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none">
            <LogOut size={16} aria-hidden="true" />
            <span>退出登录</span>
          </button>
          <div className="text-xs text-gray-500 text-center">
            © 2024 阳光桥在线英语
          </div>
        </div>
      </div>
      <ChangePasswordModal open={showChangePassword} onClose={() => setShowChangePassword(false)} />
    </>
  );
}

function MainLayout({ children }) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  return (
    <div className="flex min-h-screen bg-gray-50 font-sans">
      <Sidebar isOpen={isSidebarOpen} setIsOpen={setIsSidebarOpen} />
      
      <div className="flex-1 flex flex-col w-full md:ml-64 min-h-screen overflow-hidden">
        {/* Mobile Header */}
        <header className="md:hidden flex items-center justify-between h-16 px-4 bg-white border-b border-gray-200 shrink-0 z-10 shadow-sm">
          <img src="/sunblogo-wide.webp" alt="SunnyBridge" className="h-8 w-auto max-w-[180px] object-contain" />
          <button 
            className="p-2 text-gray-600 hover:bg-gray-100 rounded-lg focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
            onClick={() => setIsSidebarOpen(true)}
            aria-label="打开菜单"
          >
            <Menu size={24} aria-hidden="true" />
          </button>
        </header>
        
        <main className="flex-1 overflow-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

// 数据报表路由守卫：角色名与后端对齐（admin/org），其余角色直达 URL 弹回仪表盘
function ReportsRoute() {
  const role = getUserRole() || '';
  if (role !== 'admin' && role !== 'org') return <Navigate to="/" replace />;
  return <Reports />;
}

// 教师管理路由守卫（2026-12-22 教师审核 B）：admin 全通、org 只读，
// parent/teacher 直达 URL 弹回仪表盘（页面内写操作再按 admin 显隐）。
function TeachersRoute() {
  const role = getUserRole() || '';
  if (role !== 'admin' && role !== 'org') return <Navigate to="/" replace />;
  return <Teachers />;
}

// 教师门户巡检仅 admin（教师本人走独立教师端，不经管理端路由）；
// 管理员观察模式：内嵌门户是管理员巡检/代填面，不是教师入口（审核 D 口径）。
function TeacherPortalRoute() {
  const role = getUserRole() || '';
  if (role !== 'admin') return <Navigate to="/" replace />;
  return <TeacherPortal />;
}

// 智能教研（阶段评估报告）仅 admin：org/teacher 直达 URL 弹回仪表盘
function StageReportsRoute() {
  const role = getUserRole() || '';
  if (role !== 'admin') return <Navigate to="/" replace />;
  return <StageReports />;
}

// 教材库路由守卫（2026-12-22 教材 A+C）：admin 全通、org 只读（页面内隐藏全部
// 写操作与 AI 设置），parent/teacher 直达 URL 弹回仪表盘。
function TextbooksRoute() {
  const role = getUserRole() || '';
  if (role !== 'admin' && role !== 'org') return <Navigate to="/" replace />;
  return <Textbooks />;
}

function App() {
  return (
    <BrowserRouter>
      <ToastHost />
      <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-gray-500">加载中…</div>}>
      <Routes>
        {/* ─── 机构端：独立路由，不经 SessionGate/Sidebar ─── */}
        <Route path="/org-login" element={<OrgLogin />} />
        <Route path="/portal/:orgId/*" element={<OrgPortal />} />

        {/* ─── 主 CRM 系统路由 ─── */}
        <Route
          path="/*"
          element={
            <SessionGate>
              <MainLayout>
                <Routes>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/reports" element={<ReportsRoute />} />
                  <Route path="/leads" element={<Leads />} />
                  <Route path="/comms" element={<Comms />} />
                  <Route path="/students" element={<Students />} />
                  <Route path="/students/:id" element={<StudentDetail />} />
                  <Route path="/payments" element={<Payments />} />
                  <Route path="/classes" element={<Classes />} />
                  <Route path="/teachers" element={<TeachersRoute />} />
                  <Route path="/stage-reports" element={<StageReportsRoute />} />
                  <Route path="/teacher-share" element={<Navigate to="/stage-reports" replace />} />
                  <Route path="/schedule" element={<Schedule />} />
                  <Route path="/teacher/:teacherId" element={<TeacherPortalRoute />} />
                  <Route path="/organizations" element={<Organizations />} />
                  <Route path="/org-settlements" element={<OrgSettlements />} />
                  <Route path="/org-packages" element={<OrgPackages />} />
                  <Route path="/textbooks" element={<TextbooksRoute />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </MainLayout>
            </SessionGate>
          }
        />
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
