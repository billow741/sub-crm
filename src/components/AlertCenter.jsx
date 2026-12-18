import { useState, useEffect, useCallback, useRef } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { request } from '../store/api';
import { Card, CardContent } from '../components/ui/Card';

// 报错中心（2026-12-18 Roger 改定）：统一报错列表放系统设置页内，不做侧栏入口。
// 九类逐条含未填链接；忽略只隐藏报错不改数据，可恢复；新发生的照常报。
// 深链 /settings?type=<alert_type>：仪表盘待办格点击跳设置页报错区对应分组并高亮。
const GROUP_ORDER = [
  ['new_lead', '新线索'],
  ['comms_pending_forward', '家校待转交'],
  ['comms_pending_publish', '家校待放行'],
  ['comms_forward_overdue', '转交超时'],
  ['overdue_feedback', '欠反馈'],
  ['missing_link', '今日未填会议链接'],
  ['low_hours', '课时 ≤3'],
  ['org_settlement_pending', '机构待结算'],
  ['teacher_unsettled', '教师未结课'],
];

export default function AlertCenter({ focusType = '' }) {
  const [alerts, setAlerts] = useState(null);
  const [alertsError, setAlertsError] = useState('');
  const [alertBusy, setAlertBusy] = useState(false);
  const [openOverride, setOpenOverride] = useState({}); // 分组折叠手动覆盖；默认有报错展开、零报错收起一行
  const groupRefs = useRef({});

  const loadAlerts = useCallback(async () => {
    try { setAlertsError(''); const r = await request('/dashboard/alerts'); setAlerts(r.data || r); }
    catch (err) { setAlerts(null); setAlertsError(err.message || '报错列表加载失败'); }
  }, []);
  useEffect(() => { loadAlerts(); }, [loadAlerts]);

  // 深链分组滚动定位（数据回来后再滚，组不存在则停在顶部）
  useEffect(() => {
    if (!alerts || !focusType) return;
    const el = groupRefs.current[focusType] || document.getElementById('alert-center');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [alerts, focusType]);

  const actAlerts = async (alertType, entityIds, label, restore = false) => {
    if (!entityIds.length || alertBusy) return;
    if (!restore && !window.confirm(`忽略${label}？数据不变，只是不再报错；新发生的仍会报。`)) return;
    setAlertBusy(true);
    try {
      await request(`/dashboard/alert-ignores${restore ? '/restore' : ''}`,
        { method: 'POST', body: { alert_type: alertType, entity_ids: entityIds } });
      await loadAlerts();
    } catch (err) { setAlertsError(err.message || '操作失败'); }
    finally { setAlertBusy(false); }
  };

  const grouped = {};
  (alerts?.items || []).forEach((it) => { (grouped[it.alert_type] ||= []).push(it); });
  const groups = [...GROUP_ORDER];
  // 后端将来新增类型也不丢：不在固定顺序里的分组追加在后
  Object.keys(grouped).forEach((type) => {
    if (!GROUP_ORDER.some(([t]) => t === type)) groups.push([type, grouped[type][0].title || type]);
  });

  return (
    <section id="alert-center" className="scroll-mt-6">
      <div className="flex items-center gap-2.5 mb-2">
        <div className="p-1.5 bg-danger-100 rounded-lg">
          <AlertTriangle className="w-5 h-5 text-danger-600" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-base font-bold text-gray-900">报错中心</h2>
          <p className="text-xs text-gray-500">
            {alerts
              ? `${alerts.total} 条未忽略${alerts.ignored_total ? ` · 已忽略 ${alerts.ignored_total}` : ''} · 忽略只隐藏报错，不改数据`
              : '九类报错逐条处理，忽略只隐藏报错，不改数据'}
          </p>
        </div>
      </div>
      <Card>
        <CardContent className="!p-3 sm:!p-4">
          {alertsError ? (
            <div className="flex items-center justify-between gap-3 p-4 bg-danger-50 border border-danger-200 rounded-lg" role="alert">
              <span className="text-sm text-danger-700">报错列表加载失败：{alertsError}（不是没有报错）</span>
              <button onClick={loadAlerts} className="px-3 py-1.5 text-sm bg-danger-500 text-white rounded-lg hover:bg-danger-600 focus-visible:ring-2 focus-visible:ring-danger-500 focus-visible:outline-none">重试</button>
            </div>
          ) : !alerts ? (
            <div className="space-y-2" aria-busy="true">
              {[...Array(4)].map((_, i) => <div key={i} className="h-10 bg-gray-100 rounded-lg animate-pulse" />)}
            </div>
          ) : (
            <div className="space-y-1.5">
              {focusType && !grouped[focusType]?.length && (
                <p className="text-xs text-gray-500">该类报错当前为 0 条。</p>
              )}
              {groups.map(([type, fallbackTitle]) => {
                const rows = grouped[type] || [];
                const active = rows.filter((r) => !r.ignored);
                const ignored = rows.filter((r) => r.ignored);
                const focused = type === focusType;
                const title = rows[0]?.title || fallbackTitle;
                // 默认：有未忽略报错展开；零报错（含只有已忽略）收起一行。深链组默认展开。手动点按覆盖。
                const open = openOverride[type] ?? (focused || active.length > 0);
                return (
                  <div
                    key={type}
                    ref={(el) => { groupRefs.current[type] = el; }}
                    className={`scroll-mt-6 rounded-lg border border-gray-100 bg-white ${focused ? 'ring-2 ring-danger-300 bg-danger-50/50' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2 px-3 py-1.5">
                      <button type="button" aria-expanded={open}
                        onClick={() => setOpenOverride((m) => ({ ...m, [type]: !open }))}
                        className="flex items-center gap-1.5 min-w-0 text-left focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none rounded">
                        {open ? <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" /> : <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />}
                        <span className={`text-sm font-semibold truncate ${active.length ? 'text-gray-800' : 'text-gray-400'}`}>
                          {title} {active.length} 条{ignored.length ? ` · 已忽略 ${ignored.length}` : ''}
                        </span>
                      </button>
                      {open && active.length > 1 && (
                        <button type="button" disabled={alertBusy}
                          onClick={() => actAlerts(type, active.map((r) => r.entity_id), `这 ${active.length} 条${title}`)}
                          className="text-xs shrink-0 px-2.5 py-1 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50">全部忽略</button>
                      )}
                    </div>
                    {open && (rows.length ? (
                      <ul className="divide-y divide-gray-100 border-t border-gray-100">
                        {rows.map((r) => (
                          <li key={`${type}-${r.entity_id}`} className={`flex items-center justify-between gap-3 px-3 py-1.5 ${r.ignored ? 'opacity-50 bg-gray-50' : ''}`}>
                            <span className="text-sm text-gray-700 min-w-0 truncate" title={r.detail}>
                              {r.date && <span className="text-gray-500 mr-2">{r.date}</span>}{r.detail}
                            </span>
                            {r.ignored ? (
                              <button type="button" disabled={alertBusy}
                                onClick={() => actAlerts(type, [r.entity_id], '', true)}
                                className="text-xs shrink-0 px-2.5 py-1 rounded-lg border border-gray-200 text-gray-600 hover:bg-white disabled:opacity-50">恢复提醒</button>
                            ) : (
                              <button type="button" disabled={alertBusy}
                                onClick={() => actAlerts(type, [r.entity_id], `这条${r.title || fallbackTitle}`)}
                                className="text-xs shrink-0 px-2.5 py-1 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50">忽略</button>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-gray-400 px-3 pb-2">该类当前无报错。</p>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
