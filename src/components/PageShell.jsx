/*
 * PageShell / PageHeader：主站统一页面壳与页头（包D 页面系统）。
 * 新页面一律用 PageShell 包裹 + PageHeader 出标题/副题/操作区；
 * 存量页面渐进接入（仪表盘/学生/教师/收款/报表已接）。
 * 宽度与边距真源在此：max-w-7xl + p-4 md:p-8，不要在页面里再写一套。
 */
export function PageShell({ children, className = '' }) {
  return (
    <div className={`p-4 md:p-8 max-w-7xl mx-auto space-y-6 ${className}`}>
      {children}
    </div>
  );
}

export function PageHeader({ title, subtitle, icon: Icon, actions, children }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        {Icon && (
          <div className="p-2.5 bg-primary-50 text-primary-600 rounded-xl shadow-sm shrink-0">
            <Icon className="w-6 h-6" aria-hidden="true" />
          </div>
        )}
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">{title}</h1>
          {subtitle && <p className="text-sm text-gray-500 mt-1">{subtitle}</p>}
        </div>
      </div>
      {(actions || children) && (
        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          {actions}
          {children}
        </div>
      )}
    </div>
  );
}

export default PageShell;
