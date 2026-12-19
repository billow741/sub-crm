import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  BarChart2, 
  Calendar, 
  Building2, 
  AlertTriangle, 
  BookOpen, 
  Award, 
  Users, 
  Clock, 
  TrendingUp, 
  ChevronLeft, 
  ChevronRight, 
  RefreshCw, 
  CheckCircle2, 
  Info,
  DollarSign,
  GraduationCap,
  Video,
  Star,
  UserCheck,
  XCircle,
  Coins,
  X,
  HelpCircle,
  CreditCard,
  Edit2,
  Plus,
  Receipt
} from 'lucide-react';
// 包3：报表 GET 直调 request() 以透传 AbortController signal（reportOps 包装层不接 signal，
// 且本单只改本文件）；request() 对 /reports/financial* 与 /reports/overview 自动带 X-Salary-Token。
import { reportOps, organizationOps, getUserRole, isSalaryUnlocked, request } from '../store';
import SalaryGate from '../components/SalaryGate';
import { Card, CardHeader, CardContent } from '../components/ui/Card';
import { PageShell, PageHeader } from '../components/PageShell';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { showToast } from '../components/toast';

// 格式化日期为 YYYY-MM-DD
function formatDate(d) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// 获取常用时间范围
function getDateRangePresets() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();

  // 本月
  const thisMonthStart = new Date(year, month, 1);
  const thisMonthEnd = new Date(year, month + 1, 0);

  // 上月
  const lastMonthStart = new Date(year, month - 1, 1);
  const lastMonthEnd = new Date(year, month, 0);

  // 近3月
  const threeMonthsAgoStart = new Date(year, month - 2, 1);

  return {
    this_month: {
      label: '本月',
      from: formatDate(thisMonthStart),
      to: formatDate(thisMonthEnd)
    },
    last_month: {
      label: '上月',
      from: formatDate(lastMonthStart),
      to: formatDate(lastMonthEnd)
    },
    last_3_months: {
      label: '近3月',
      from: formatDate(threeMonthsAgoStart),
      to: formatDate(thisMonthEnd)
    }
  };
}

// ─── 生成平滑三阶贝塞尔曲线 SVG 路径 ───
function getSmoothCurvePath(points) {
  if (!points || points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length === 2) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`;
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(i - 1, 0)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(i + 2, points.length - 1)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

// ─── 生成曲线下方的半透明渐变区域填充路径 ───
function getSmoothAreaPath(points, zeroY) {
  if (!points || points.length === 0) return '';
  if (points.length === 1) {
    return `M ${(points[0].x - 14).toFixed(1)} ${zeroY.toFixed(1)} L ${(points[0].x - 14).toFixed(1)} ${points[0].y.toFixed(1)} L ${(points[0].x + 14).toFixed(1)} ${points[0].y.toFixed(1)} L ${(points[0].x + 14).toFixed(1)} ${zeroY.toFixed(1)} Z`;
  }
  const curveD = getSmoothCurvePath(points);
  const first = points[0];
  const last = points[points.length - 1];
  return `${curveD} L ${last.x.toFixed(1)} ${zeroY.toFixed(1)} L ${first.x.toFixed(1)} ${zeroY.toFixed(1)} Z`;
}

// 百分比契约（包0定版）：后端百分比字段统一 0–100（如 completion_rate=85 表示 85%），
// 录像 coverage_rate、固定教师 rate/single_teacher_rate、试听 conversion_rate、月度 coverage_rate 均为 0–100；
// 唯一例外是五维 period.coverage_rate 为 0–1，调用时传 { ratio: true }。全页只走 fmtPct，禁止再 *100。
function fmtPct(value, { ratio = false, digits = 1 } = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const n = ratio ? Number(value) * 100 : Number(value);
  return `${n.toFixed(digits)}%`;
}

// 金额格式化（包3统一）：全页单一 fmtMoney，¥/₱、千分位、负数符号在币符前、null/NaN 显「—」不冒充 0。
// digits 默认 2（概览口径）；原本整数展示的 KPI 传 { digits: 0 }，只换函数不改精度口径。
function fmtMoney(value, { currency = '¥', digits = 2 } = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const n = Number(value);
  const abs = Math.abs(n).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n < 0 ? '-' : ''}${currency}${abs}`;
}

// 时点值徽章（包3）：待收/课时负债/剩余课时/课时健康等存量指标统一标注，区别于期间发生额。
function SnapshotBadge() {
  return (
    <span
      className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-medium align-middle"
      title="时点值：当前存量快照，不随所选期间增减，勿与期间发生额直接相加"
    >
      时点值
    </span>
  );
}

// 趋势断线补月（包3）：按月份连续补齐，缺月整行 null（__missing 标记），图表断线不补 0、
// tooltip/月卡显「无数据」。已有行字段为 null（如 fx_missing 的成本/毛利）原样保留 null。
function fillTrendMonths(trend) {
  if (!Array.isArray(trend) || trend.length === 0) return [];
  const byMonth = new Map();
  for (const t of trend) {
    if (t && typeof t.month === 'string' && /^\d{4}-\d{2}$/.test(t.month)) byMonth.set(t.month, t);
  }
  if (byMonth.size === 0) return trend;
  const months = [...byMonth.keys()].sort();
  const [sy, sm] = months[0].split('-').map(Number);
  const [ey, em] = months[months.length - 1].split('-').map(Number);
  const total = (ey - sy) * 12 + (em - sm) + 1;
  if (total <= 0 || total > 60) return months.map((m) => byMonth.get(m)); // 异常跨度不硬补
  const out = [];
  for (let i = 0; i < total; i++) {
    const d = new Date(sy, sm - 1 + i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    out.push(byMonth.get(key) || {
      month: key, __missing: true,
      recharge_cny: null, consumption_revenue_cny: null,
      teacher_cost_cny: null, gross_profit_cny: null, rate: null,
    });
  }
  return out;
}

// 包2披露字段容错读取：后端并行施工中，字段名以候选清单兜底，缺失返回 undefined（不渲染）。
function pickField(obj, keys) {
  if (!obj) return undefined;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
}

// 教师成本分摊标注（包2）：allocation_basis 存在才注；share 可能是 0–1 或 0–100，容错换算。
function allocationNote(tc) {
  if (!tc || !tc.allocation_basis) return null;
  const share = tc.share;
  const shareText = (share === null || share === undefined || Number.isNaN(Number(share)))
    ? ''
    : `（机构课时占比 ${fmtPct(Number(share) <= 1 ? share : Number(share) / 100, { ratio: true })}）`;
  return `教师成本按机构课时占比分摊估算${shareText}`;
}

// 退款单列（包2）：recharge.refund / cash_flow.refund = {amount,count,hours}，存在才显；现金为净额。
function RefundLine({ refund }) {
  if (!refund) return null;
  return (
    <div className="flex justify-between text-[11px] text-red-700">
      <span>退款单列: {fmtMoney(refund.amount, { digits: 0 })}</span>
      <span>{refund.count ?? 0} 笔{refund.hours !== undefined && refund.hours !== null ? ` · ${refund.hours} 课时` : ''}，现金为净额（已扣除退款）</span>
    </div>
  );
}

// 报表财务区与薪资页同门（Roger 定）：管理员未解锁薪资门时财务区只显示锁定提示、不露数；
// 机构账号看本机构结算、无教师成本/毛利，不经薪资门。
function ReportFinancialGate({ enabled, locked = false, children }) {
  if (!enabled) return <>{children}</>;
  // 包3无障碍：锁定区 aria-live，解锁/回锁状态变化可被读屏感知
  if (locked) {
    return (
      <div aria-live="polite" role="status" aria-label="报表财务区锁定状态">
        <SalaryGate
          title="报表财务区已锁定"
          description="现金流、消课收入、教师成本与毛利属于敏感财务信息，与薪资结算共用同一道门，验证授权密码后才能查看。"
        >
          {children}
        </SalaryGate>
      </div>
    );
  }
  return (
    <SalaryGate
      title="报表财务区已锁定"
      description="现金流、消课收入、教师成本与毛利属于敏感财务信息，与薪资结算共用同一道门，验证授权密码后才能查看。"
    >
      {children}
    </SalaryGate>
  );
}

// unimplemented 守卫（兼容旧后端）：六个区块后端已接真数据；旧后端字段为 null 并在
// unimplemented[] 列名时，前端整块标「未接入」，不渲染成 0 / 空表装真实。
function isUnimplemented(list, name) {
  return Array.isArray(list) && list.includes(name);
}

// 直营毛利（真数据，概览与财务卡共用）：个人轨收入−教师成本按课时轨道分摊。
// direct 为 null 时区分 fx_missing（汇率未设置）与旧后端 unimplemented（未接入）；
// 字段整体缺失且未列 unimplemented 时不渲染（旧后端无此字段）。
function DirectGrossProfitLine({ grossProfit, unimplemented, fxMissing = false, digits = 2 }) {
  const direct = grossProfit?.direct_gross_profit_cny;
  const unimpl = isUnimplemented(unimplemented, 'gross_profit.direct_gross_profit_cny')
    || isUnimplemented(unimplemented, 'gross_profit');
  if (!unimpl && direct === undefined) return null;
  const caliber = '个人轨收入−教师成本按课时轨道分摊';
  if (unimpl) {
    return <p className="text-xs text-gray-500">直营毛利：未接入</p>;
  }
  if (direct === null) {
    const fx = fxMissing || grossProfit?.fx_missing;
    return (
      <div className="space-y-0.5">
        <p className={`text-xs ${fx ? 'text-amber-700' : 'text-gray-500'}`}>
          直营毛利：{fx ? '汇率未设置' : '—（暂不可核算）'}
        </p>
        <p className="text-[11px] text-gray-500">{caliber}</p>
      </div>
    );
  }
  const revenue = grossProfit.direct_revenue_cny;
  const cost = grossProfit.direct_teacher_cost_cny;
  const unallocated = grossProfit.unallocated_teacher_cost_cny;
  const unpriced = grossProfit.direct_unpriced_hours;
  return (
    <div className="space-y-0.5">
      <p className="text-xs text-gray-600">
        直营毛利：{' '}
        <span className={`font-semibold ${Number(direct) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
          {fmtMoney(direct, { digits })}
        </span>
      </p>
      {((revenue !== undefined && revenue !== null) || (cost !== undefined && cost !== null)) && (
        <p className="text-[11px] text-gray-500">
          个人轨收入 {fmtMoney(revenue, { digits })} − 教师成本 {fmtMoney(cost, { digits })}
        </p>
      )}
      <p className="text-[11px] text-gray-500">{caliber}</p>
      {unallocated !== undefined && unallocated !== null && Number(unallocated) !== 0 && (
        <p className="text-[11px] text-gray-500">
          未分摊教师成本 {fmtMoney(unallocated, { digits })}（不计入直营毛利）
        </p>
      )}
      {unpriced !== undefined && unpriced !== null && Number(unpriced) > 0 && (
        <p className="text-[11px] text-amber-700">直营未定价课时 {unpriced}h（收入记 0）</p>
      )}
    </div>
  );
}

// 试听转化（真数据）：试听学员 / 转化人数 / 转化率 / 平均转化天数。
// conversion_rate 为 0–100，走 fmtPct 不二次乘 100；无试听学员时转化率显「—」不画 0%。
function TrialCohortStats({ cohort }) {
  const trialStudents = cohort.trial_students ?? 0;
  const converted = cohort.converted_students ?? 0;
  const avgDays = cohort.avg_days_to_convert;
  const followupUntil = typeof cohort.followup_until === 'string'
    ? cohort.followup_until.slice(0, 10)
    : null;
  const stats = [
    { label: '试听学员', value: `${trialStudents} 人`, sub: `试听课 ${cohort.trial_classes ?? 0} 节` },
    { label: '转化人数', value: `${converted} 人`, sub: '试听后上正课' },
    {
      label: '转化率',
      value: trialStudents > 0 ? fmtPct(cohort.conversion_rate) : '—',
      sub: `${converted} / ${trialStudents} 人`,
    },
    {
      label: '平均转化天数',
      value: avgDays === null || avgDays === undefined || Number.isNaN(Number(avgDays))
        ? '—'
        : `${Number(Number(avgDays).toFixed(1))} 天`,
      sub: converted > 0 ? '试听至首节正课' : '暂无转化',
    },
  ];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-xl bg-gray-50 border border-gray-100 px-3 py-3">
            <div className="text-[11px] text-gray-500">{stat.label}</div>
            <div className="text-xl font-bold text-gray-900 mt-0.5">{stat.value}</div>
            <div className="text-[11px] text-gray-500 mt-0.5">{stat.sub}</div>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-gray-500">
        口径：期间试听学员，试听后上正课算转化{followupUntil ? `；跟进截至 ${followupUntil}` : ''}。
      </p>
    </div>
  );
}

// 月度评分趋势（真数据）：每月 overall 均分条（满分 5）+ 月份 + 已评分节数；
// overall 为 null 显「暂无评分」、不画 0 条。空数组为真实空，显「暂无记录」。
function MonthlyTrendBars({ trend }) {
  if (!Array.isArray(trend) || trend.length === 0) {
    return <div className="text-xs text-gray-500 py-6 text-center">暂无记录</div>;
  }
  const rows = [...trend].sort((a, b) => String(a?.month || '').localeCompare(String(b?.month || '')));
  return (
    <div className="space-y-2.5">
      {rows.map((row, idx) => {
        const overall = row?.dimensions?.overall;
        const hasScore = overall !== null && overall !== undefined && !Number.isNaN(Number(overall));
        const pct = hasScore ? Math.min(100, Math.max(0, (Number(overall) / 5) * 100)) : 0;
        const completed = row?.completed_classes;
        return (
          <div key={row?.month ?? idx} className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
              <span className="font-mono text-gray-600">{row?.month || '—'}</span>
              <span className="text-gray-700">
                {hasScore ? (
                  <><span className="font-semibold text-gray-900">{overall} 分</span>{' · '}</>
                ) : '暂无评分 · '}
                已评分 {row?.scored_count ?? 0} 节
                {completed !== undefined && completed !== null ? ` / 完课 ${completed} 节` : ''}
              </span>
            </div>
            <div className="h-2.5 w-full bg-gray-100 rounded-full overflow-hidden">
              {hasScore && (
                <div className="h-full rounded-full bg-amber-500 transition-all" style={{ width: `${pct}%` }} />
              )}
            </div>
          </div>
        );
      })}
      <p className="text-[11px] text-gray-500 pt-1">条形为当月五维综合均分 overall（满分 5 分）；无评分月份不画 0。</p>
    </div>
  );
}

// gift 真统计（包0 §4）：recharge.gift / cash_flow.gift = {hours,count,payment_*,ledger_*}，
// 赠送 payment + add-hours ledger 两渠道分列、不双计。字段缺失（旧后端）才标未接入。
function giftSummaryText(gift) {
  if (!gift) return '未接入';
  return `${gift.hours ?? 0} 课时 · ${gift.count ?? 0} 笔`;
}
function giftChannelText(gift) {
  if (!gift) return '赠送课时未接入';
  return `赠送单 ${gift.payment_hours ?? 0}h/${gift.payment_count ?? 0} 笔 · 手工赠送 ${gift.ledger_hours ?? 0}h/${gift.ledger_count ?? 0} 笔；不计现金收入，课时计入分母摊薄学员级单价`;
}

// 汇率回传（包0 §8 + 包C快照）：teacher_cost.rate/rate_month 为实际折算汇率；
// 单一汇率给值，多汇率 rate=null + fx_rates_used[] 清单，缺失 fx_missing=true。
// 包C：逐单优先建单汇率快照，fx_snapshot_count/fx_live_count 分列，fallback 标参考并告警。
function fmtFxRate(tc) {
  if (!tc) return '—';
  if (tc.fx_missing) return '汇率未设置（成本未折算）';
  const snapNote = (tc.fx_snapshot_count || tc.fx_live_count)
    ? ` · 快照${tc.fx_snapshot_count || 0}单/现行${tc.fx_live_count || 0}单` : '';
  if (tc.rate !== null && tc.rate !== undefined) {
    return `汇率 1 PHP = ¥${tc.rate}（${tc.rate_month || ''}${tc.rate_is_fallback ? ' 参考' : ''}）${snapNote}`;
  }
  const used = Array.isArray(tc.fx_rates_used) ? tc.fx_rates_used : null;
  if (used && used.length > 1) {
    return `多汇率逐单折算：${used.map((u) => `${u.month} ¥${u.rate ?? '—'}${u.rate_is_fallback ? '(参考)' : ''}${u.fx_source === 'snapshot' ? '(快照)' : ''}`).join(' · ')}${snapNote}`;
  }
  if (used && used.length === 1 && used[0].rate !== null && used[0].rate !== undefined) {
    return `汇率 1 PHP = ¥${used[0].rate}（${used[0].rate_month || used[0].month}${used[0].rate_is_fallback ? ' 参考' : ''}）${snapNote}`;
  }
  if (used) return '期间无教师结算，无折算汇率';
  return '按结算月逐单折算（多汇率或期间无结算）';
}

// 待收三列（Roger 定，包0 §6）：已出单 billed / 未出单估算 unbilled_estimate / 历史包 historical_packages。
// 未出单含未定价课时时 unbilled_estimate=null、total=null：分列展示 + 未定价提示，不拿 0 冒充。
function ReceivablesThreeColumns({ receivables }) {
  if (!receivables) return null;
  const billed = receivables.billed ?? receivables.billed_unpaid ?? receivables.org_settlements;
  const unbilledDetail = receivables.unbilled && typeof receivables.unbilled === 'object' ? receivables.unbilled : null;
  const unbilled = 'unbilled_estimate' in receivables
    ? receivables.unbilled_estimate
    : (receivables.unbilled_amount_cny ?? (typeof receivables.unbilled === 'number' ? receivables.unbilled : unbilledDetail?.amount_cny));
  const historical = receivables.historical_packages ?? receivables.historical_packages_unpaid ?? receivables.org_packages;
  const money = (v) => (v === null || v === undefined ? '未接入' : fmtMoney(v, { digits: 0 }));
  const unbilledText = unbilled !== null && unbilled !== undefined
    ? money(unbilled)
    : (unbilledDetail ? '含未定价课时' : '未接入');
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-amber-50 border border-amber-100 px-2 py-2">
          <div className="text-[11px] text-amber-700">已出单待收</div>
          <div className="text-sm font-bold text-gray-900">{money(billed)}</div>
        </div>
        <div className="rounded-lg bg-amber-50 border border-amber-100 px-2 py-2">
          <div className="text-[11px] text-amber-700">未出单应收估算</div>
          <div className="text-sm font-bold text-gray-900">{unbilledText}</div>
          {unbilledDetail && (
            <div className="text-[10px] text-amber-800">
              {unbilledDetail.classes ?? 0} 节 · {unbilledDetail.hours ?? 0}h
              {unbilledDetail.unpriced_hours > 0 ? ` · 未定价 ${unbilledDetail.unpriced_hours}h` : ''}
            </div>
          )}
        </div>
        <div className="rounded-lg bg-amber-50 border border-amber-100 px-2 py-2">
          <div className="text-[11px] text-amber-700">历史包未付</div>
          <div className="text-sm font-bold text-gray-900">{money(historical)}</div>
        </div>
      </div>
      {receivables.total === null && (
        <div className="text-[11px] text-amber-700">
          待收合计暂不可信（未出单含未定价课时）；已出单+历史包小计 {fmtMoney(receivables.subtotal_billed_historical ?? 0, { digits: 0 })}
        </div>
      )}
      {receivables.total_excludes_unbilled && receivables.total !== null && receivables.total !== undefined && (
        <div className="text-[11px] text-amber-800">合计 {fmtMoney(receivables.total, { digits: 0 })} 不含未出单估算</div>
      )}
    </div>
  );
}

// 报表 GET 统一入口（包3）：直调 request() 透传 AbortSignal，解包 result.data 与旧 reportOps 一致。
async function reportGet(path, params = {}, signal) {
  const query = new URLSearchParams(params).toString();
  const result = await request(query ? `${path}?${query}` : path, { signal });
  return result?.data;
}

function isAbortError(err) {
  return err?.name === 'AbortError';
}

// 趋势期间（包3）：6m/12m 按自然月往前推，sync 跟随 KPI 时间筛选。
function trendRange(scope, fromDate, toDate) {
  if (scope !== '6m' && scope !== '12m') return { from_date: fromDate, to_date: toDate };
  const now = new Date();
  const monthsBack = scope === '6m' ? 5 : 11;
  const startD = new Date(now.getFullYear(), now.getMonth() - monthsBack, 1);
  const endD = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return {
    from_date: `${startD.getFullYear()}-${pad(startD.getMonth() + 1)}-01`,
    to_date: `${endD.getFullYear()}-${pad(endD.getMonth() + 1)}-${pad(endD.getDate())}`,
  };
}

export default function Reports() {
  const userRole = getUserRole() || '';
  // 角色名与后端对齐：admin / org（旧 super_admin / org_admin 已废弃）
  const isAdmin = userRole === 'admin';
  const isOrg = userRole === 'org';

  // 顶部筛选状态
  const presets = getDateRangePresets();
  const [activeTab, setActiveTab] = useState('overview'); // overview | learning | financial | teaching

  // ─── 阶段 D：概览大盘与导出/口径状态 ───
  const [overviewData, setOverviewData] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState(null);
  const [showCaliberModal, setShowCaliberModal] = useState(false);
  const [rangePreset, setRangePreset] = useState('this_month');
  const [fromDate, setFromDate] = useState(presets.this_month.from);
  const [toDate, setToDate] = useState(presets.this_month.to);
  const [selectedOrgId, setSelectedOrgId] = useState('all');
  const [organizations, setOrganizations] = useState([]);
  const [salaryUnlocked, setSalaryUnlocked] = useState(() => isSalaryUnlocked());
  useEffect(() => {
    const sync = () => setSalaryUnlocked(isSalaryUnlocked());
    window.addEventListener('crm:salary-unlocked', sync);
    window.addEventListener('crm:salary-locked', sync);
    return () => {
      window.removeEventListener('crm:salary-unlocked', sync);
      window.removeEventListener('crm:salary-locked', sync);
    };
  }, []);

  // 学习分析数据状态
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState(null);

  // 流失预警列表状态
  const [riskData, setRiskData] = useState({ students: [], pagination: {}, summary: {} });
  const [riskLoading, setRiskLoading] = useState(true);
  const [riskError, setRiskError] = useState(null);
  const [riskPageState, setRiskPageState] = useState({ filterKey: '', page: 1 });

  // ─── 阶段 B：财务经营数据状态 ───
  const [finSummary, setFinSummary] = useState(null);
  const [finLoading, setFinLoading] = useState(false);
  const [finError, setFinError] = useState(null);

  const [finTrend, setFinTrend] = useState([]);
  const [finTrendLoading, setFinTrendLoading] = useState(false);
  const [trendScope, setTrendScope] = useState('6m'); // '6m' (近6月) | '12m' (近12月) | 'sync' (跟随时间筛选)
  const [hoveredTrendIdx, setHoveredTrendIdx] = useState(null);

  const [fxRates, setFxRates] = useState([]);
  const [fxModalOpen, setFxModalOpen] = useState(false);
  const [fxForm, setFxForm] = useState({ month: '', rate: '', source: '' });
  const [fxSubmitting, setFxSubmitting] = useState(false);
  const [fxPage, setFxPage] = useState(1);

  // ─── 阶段 C：教学交付数据状态 ───
  const [teachingSummary, setTeachingSummary] = useState(null);
  const [teachingLoading, setTeachingLoading] = useState(false);
  const [teachingError, setTeachingError] = useState(null);
  // ─── 请求守卫（包3）：每类请求序号递增 + AbortController 取消上一发，
  // 旧响应不覆盖新（isCurrent 校验），被取消的请求不报错、不关新请求的 loading。
  const reqSeqRef = useRef({});
  const reqAbortRef = useRef({});
  const beginReq = useCallback((key) => {
    const seq = (reqSeqRef.current[key] || 0) + 1;
    reqSeqRef.current[key] = seq;
    reqAbortRef.current[key]?.abort();
    const controller = new AbortController();
    reqAbortRef.current[key] = controller;
    return { signal: controller.signal, isCurrent: () => reqSeqRef.current[key] === seq };
  }, []);

  const orgParams = useCallback((params) => {
    if (isAdmin && selectedOrgId !== 'all') params.org_id = selectedOrgId;
    return params;
  }, [isAdmin, selectedOrgId]);

  // ─── 阶段 D：概览大盘数据拉取 ───
  const fetchOverview = useCallback(async () => {
    // 概览含现金流/损益，后端与薪资门同门：管理员未解锁不发请求，避免 403 报错刷屏
    if (isAdmin && !isSalaryUnlocked()) return;
    const { signal, isCurrent } = beginReq('overview');
    try {
      setOverviewLoading(true);
      setOverviewError(null);
      const data = await reportGet('/reports/overview', orgParams({ from_date: fromDate, to_date: toDate }), signal);
      if (!isCurrent()) return;
      setOverviewData(data);
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      if (err.code === 'SALARY_LOCKED') return; // 凭证过期竞态：回锁广播已处理，不报概览失败
      console.error('获取报表概览失败:', err);
      setOverviewError(err.message || '获取报表概览失败');
    } finally {
      if (isCurrent()) setOverviewLoading(false);
    }
  }, [fromDate, toDate, orgParams, beginReq, isAdmin]);

  useEffect(() => {
    if (activeTab === 'overview') fetchOverview();
  }, [fetchOverview, activeTab, salaryUnlocked]);

  const [workloadData, setWorkloadData] = useState({ list: [], pagination: {} });
  const [workloadLoading, setWorkloadLoading] = useState(false);
  const [workloadError, setWorkloadError] = useState(null);
  // 分页派生（包3去双发）：筛选变化时页码自动回 1，不再靠 effect 里 setPage(1) 触发第二发
  const [workloadPageState, setWorkloadPageState] = useState({ filterKey: '', page: 1 });
  const workloadFilterKey = `${fromDate}|${toDate}|${selectedOrgId}`;
  const workloadPage = workloadPageState.filterKey === workloadFilterKey ? workloadPageState.page : 1;
  const setWorkloadPage = (updater) => setWorkloadPageState((prev) => {
    const cur = prev.filterKey === workloadFilterKey ? prev.page : 1;
    return { filterKey: workloadFilterKey, page: typeof updater === 'function' ? updater(cur) : updater };
  });

  // 加载机构列表 (仅超管可见)
  useEffect(() => {
    if (isAdmin) {
      organizationOps.getAll()
        .then(orgs => setOrganizations(orgs || []))
        .catch(err => console.warn('加载机构列表失败:', err));
    }
  }, [isAdmin]);

  // 处理预设时间切换
  const handlePresetChange = (presetKey) => {
    setRangePreset(presetKey);
    if (presetKey !== 'custom' && presets[presetKey]) {
      setFromDate(presets[presetKey].from);
      setToDate(presets[presetKey].to);
    }
  };

  // 加载学习分析总览
  const fetchSummary = useCallback(async () => {
    const { signal, isCurrent } = beginReq('summary');
    try {
      setSummaryLoading(true);
      setSummaryError(null);
      const data = await reportGet('/reports/learning/summary', orgParams({ from_date: fromDate, to_date: toDate }), signal);
      if (!isCurrent()) return;
      setSummary(data);
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      console.error('加载学习总览失败:', err);
      setSummaryError(err.message || '加载学习报表失败');
    } finally {
      if (isCurrent()) setSummaryLoading(false);
    }
  }, [fromDate, toDate, orgParams, beginReq]);

  // 流失预警分页同派生口径：机构筛选变化自动回第 1 页
  const riskFilterKey = selectedOrgId;
  const riskPage = riskPageState.filterKey === riskFilterKey ? riskPageState.page : 1;
  const setRiskPage = (updater) => setRiskPageState((prev) => {
    const cur = prev.filterKey === riskFilterKey ? prev.page : 1;
    return { filterKey: riskFilterKey, page: typeof updater === 'function' ? updater(cur) : updater };
  });

  // 加载流失预警名单
  const fetchRiskStudents = useCallback(async () => {
    const { signal, isCurrent } = beginReq('risk');
    try {
      setRiskLoading(true);
      setRiskError(null);
      const data = await reportGet('/reports/learning/risk-students', orgParams({ page: riskPage, page_size: 10 }), signal);
      if (!isCurrent()) return;
      setRiskData(data || { students: [], pagination: {}, summary: {} });
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      console.error('加载预警名单失败:', err);
      setRiskError(err.message || '加载预警名单失败');
    } finally {
      if (isCurrent()) setRiskLoading(false);
    }
  }, [riskPage, orgParams, beginReq]);

  // ─── 财务经营加载（包3合端点）：优先单请求 GET /reports/financial 拿 {period,summary,trend}
  // （request() 自动带 X-Salary-Token；KPI 期间 from/to + 趋势期间 trend_from/trend_to + trend_scope），
  // 404（旧后端无合端点）回退旧双端点 summary+trend；org 原本不拉趋势，回退时保持只拉 summary，
  // 合端点若给 org 返回 trend 则存入展示（只渲染充值/消课，成本毛利不渲染）。
  const finSummaryKeyRef = useRef(null);
  const fetchFinancial = useCallback(async (scope = trendScope) => {
    if (isAdmin && !isSalaryUnlocked()) return;
    const { signal, isCurrent } = beginReq('financial');
    const summaryParams = orgParams({ from_date: fromDate, to_date: toDate });
    const tRange = trendRange(scope, fromDate, toDate);
    const trendParams = { ...tRange };
    if (isAdmin && selectedOrgId !== 'all') trendParams.org_id = selectedOrgId;
    const summaryKey = JSON.stringify(summaryParams);
    // 仅切趋势 scope 时 KPI 参数未变：不整页 loading 闪烁，只转趋势区
    const silentSummary = finSummaryKeyRef.current === summaryKey;
    try {
      if (!silentSummary) setFinLoading(true);
      setFinTrendLoading(true);
      setFinError(null);
      let summary = null;
      let trend = null;
      let combinedOk = false;
      try {
        const data = await reportGet('/reports/financial', {
          ...summaryParams,
          trend_from_date: tRange.from_date,
          trend_to_date: tRange.to_date,
          trend_scope: scope,
        }, signal);
        summary = data?.summary
          ?? (data && (data.recharge || data.org_settlements || data.receivables) ? data : null);
        const rawTrend = data?.trend;
        trend = Array.isArray(rawTrend) ? rawTrend : (Array.isArray(rawTrend?.trend) ? rawTrend.trend : null);
        combinedOk = !!summary;
        if (!combinedOk) {
          // 响应形状不对按无合端点处理，走旧双端点兜底
          const shapeErr = new Error('合端点响应无 summary');
          shapeErr.status = 404;
          throw shapeErr;
        }
      } catch (err) {
        if (!isCurrent() || isAbortError(err)) return;
        if (err.status !== 404) throw err;
        summary = await reportGet('/reports/financial/summary', summaryParams, signal);
        if (isAdmin) {
          try {
            const res = await reportGet('/reports/financial/trend', trendParams, signal);
            trend = res?.trend || [];
          } catch (trendErr) {
            if (!isCurrent() || isAbortError(trendErr)) return;
            console.warn('加载财务趋势失败:', trendErr);
            trend = [];
          }
        }
      }
      if (!isCurrent()) return;
      if (summary) {
        setFinSummary(summary);
        finSummaryKeyRef.current = summaryKey;
      }
      if (trend) {
        setFinTrend(trend);
      } else if (isAdmin && combinedOk) {
        // 合端点没带 trend：只补拉旧趋势端点
        try {
          const res = await reportGet('/reports/financial/trend', trendParams, signal);
          if (!isCurrent()) return;
          setFinTrend(res?.trend || []);
        } catch (trendErr) {
          if (!isCurrent() || isAbortError(trendErr)) return;
          console.warn('加载财务趋势失败:', trendErr);
          setFinTrend([]);
        }
      }
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      console.error('加载财务总览失败:', err);
      setFinError(err.message || '加载财务报表失败');
    } finally {
      if (isCurrent()) {
        setFinLoading(false);
        setFinTrendLoading(false);
      }
    }
  }, [fromDate, toDate, selectedOrgId, isAdmin, trendScope, orgParams, beginReq]);

  // 趋势切换只改 state，由下方 effect 单发（旧版 onClick 直调 + effect 依赖双发，已去重）
  const handleTrendScopeChange = (newScope) => {
    setTrendScope(newScope);
  };

  // fx-rates 只在财务 Tab 首次进入（管理员）或手动刷新/保存汇率后拉，不随趋势 scope/期间重拉
  const fxLoadedRef = useRef(false);
  const fetchFxRates = useCallback(async () => {
    const { signal, isCurrent } = beginReq('fxRates');
    try {
      const res = await reportGet('/reports/fx-rates', {}, signal);
      if (!isCurrent()) return;
      setFxRates(res?.rates || []);
      fxLoadedRef.current = true;
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      console.warn('加载汇率列表失败:', err);
    }
  }, [beginReq]);

  const handleOpenFxModal = (item = null) => {
    if (item) {
      setFxForm({ month: item.month, rate: String(item.rate), source: item.source || '' });
    } else {
      const defaultMonth = toDate ? toDate.slice(0, 7) : new Date().toISOString().slice(0, 7);
      setFxForm({ month: defaultMonth, rate: '0.1240', source: 'Wise 实际汇款' });
    }
    setFxModalOpen(true);
  };

  const handleSaveFxRate = async (e) => {
    e.preventDefault();
    try {
      setFxSubmitting(true);
      await reportOps.updateFxRate(fxForm.month, {
        rate: parseFloat(fxForm.rate),
        source: fxForm.source
      });
      setFxModalOpen(false);
      fetchFxRates();
      fetchFinancial(trendScope);
    } catch (err) {
      showToast('保存汇率失败: ' + err.message, 'error');
    } finally {
      setFxSubmitting(false);
    }
  };

  useEffect(() => {
    // 财务区与薪资门同门：管理员未解锁时不发财务请求（机构账号看本机构结算，不经门）
    if (activeTab !== 'financial') return;
    if (isAdmin && !salaryUnlocked) return;
    fetchFinancial(trendScope);
    if (isAdmin && !fxLoadedRef.current) fetchFxRates();
  }, [fetchFinancial, fetchFxRates, activeTab, isAdmin, trendScope, salaryUnlocked]);

  // 教学交付数据加载 (阶段 C)
  const fetchTeachingSummary = useCallback(async () => {
    const { signal, isCurrent } = beginReq('teaching');
    try {
      setTeachingLoading(true);
      setTeachingError(null);
      const data = await reportGet('/reports/teaching/summary', orgParams({ from_date: fromDate, to_date: toDate }), signal);
      if (!isCurrent()) return;
      setTeachingSummary(data);
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      console.error('加载教学总览失败:', err);
      setTeachingError(err.message || '加载教学交付报表失败');
    } finally {
      if (isCurrent()) setTeachingLoading(false);
    }
  }, [fromDate, toDate, orgParams, beginReq]);

  const fetchTeachingWorkload = useCallback(async () => {
    const { signal, isCurrent } = beginReq('workload');
    try {
      setWorkloadLoading(true);
      setWorkloadError(null);
      const data = await reportGet('/reports/teaching/workload',
        orgParams({ from_date: fromDate, to_date: toDate, page: workloadPage, page_size: 10 }), signal);
      if (!isCurrent()) return;
      setWorkloadData(data || { list: [], pagination: {} });
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      console.error('加载教师负荷失败:', err);
      setWorkloadError(err.message || '加载教师负荷报表失败');
    } finally {
      if (isCurrent()) setWorkloadLoading(false);
    }
  }, [fromDate, toDate, workloadPage, orgParams, beginReq]);

  useEffect(() => {
    if (activeTab === 'teaching') fetchTeachingSummary();
  }, [fetchTeachingSummary, activeTab]);

  useEffect(() => {
    if (activeTab === 'teaching') fetchTeachingWorkload();
  }, [fetchTeachingWorkload, activeTab]);

  useEffect(() => {
    if (activeTab === 'learning') fetchSummary();
  }, [fetchSummary, activeTab]);

  useEffect(() => {
    if (activeTab === 'learning') fetchRiskStudents();
  }, [fetchRiskStudents, activeTab]);

  // 趋势补月派生（包3）：缺月 null 断线；趋势期间与 KPI 期间不一致时明示
  const filledTrend = useMemo(() => fillTrendMonths(finTrend), [finTrend]);
  const trendMissingCount = filledTrend.filter((t) => t.__missing).length;
  const trendPeriodLabel = filledTrend.length > 0
    ? `${filledTrend[0].month} 至 ${filledTrend[filledTrend.length - 1].month}` : '';
  const trendKpiMismatch = filledTrend.length > 0
    && (filledTrend[0].month !== fromDate.slice(0, 7) || filledTrend[filledTrend.length - 1].month !== toDate.slice(0, 7));

  return (
    <PageShell>
      <PageHeader
        title="数据报表中心"
        subtitle="基于真实 D1 消课与课时流水的数据运营指标核算系统"
        icon={BarChart2}
        actions={(
          <>
            <span className="text-xs text-gray-500">当前身份:</span>
            <Badge variant={isAdmin ? 'primary' : 'warning'}>
              {isAdmin ? '总部管理员' : isOrg ? '合作机构管理员' : userRole || '未知角色'}
            </Badge>
          </>
        )}
      />

      {/* ─── 顶部通用控制栏骨架 ─── */}
      <Card className="border-gray-200 bg-white shadow-sm">
        <CardContent className="p-4 md:p-5 space-y-4">
          {/* Tab 导航 */}
          <div className="flex items-center justify-between border-b border-gray-100 pb-3 overflow-x-auto gap-4">
            <div className="flex items-center gap-2 shrink-0" role="tablist" aria-label="报表分类">
              <button
                type="button" role="tab" aria-selected={activeTab === 'overview'} onClick={() => setActiveTab('overview')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                  activeTab === 'overview'
                    ? 'bg-primary-600 text-white shadow-sm'
                    : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                }`}
              >
                <TrendingUp className="w-4 h-4" />
                <span>概览大盘</span>
                <span className="text-xs px-1.5 py-0.2 bg-white/20 rounded font-normal">首屏</span>
              </button>

              <button
                type="button" role="tab" aria-selected={activeTab === 'learning'} onClick={() => setActiveTab('learning')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                  activeTab === 'learning'
                    ? 'bg-primary-600 text-white shadow-sm'
                    : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                }`}
              >
                <BookOpen className="w-4 h-4" />
                <span>学习分析</span>
                <span className="text-xs px-1.5 py-0.2 bg-white/20 rounded font-normal">已就绪</span>
              </button>

              <button
                type="button" role="tab" aria-selected={activeTab === 'financial'} onClick={() => setActiveTab('financial')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                  activeTab === 'financial'
                    ? 'bg-primary-600 text-white shadow-sm'
                    : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                }`}
              >
                <DollarSign className="w-4 h-4" />
                <span>财务经营</span>
                <span className="text-xs px-1.5 py-0.2 bg-white/20 rounded font-normal">已就绪</span>
              </button>

              <button
                type="button" role="tab" aria-selected={activeTab === 'teaching'} onClick={() => setActiveTab('teaching')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                  activeTab === 'teaching'
                    ? 'bg-primary-600 text-white shadow-sm'
                    : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                }`}
              >
                <GraduationCap className="w-4 h-4" />
                <span>教学交付</span>
                <span className="text-xs px-1.5 py-0.2 bg-white/20 rounded font-normal">已就绪</span>
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowCaliberModal(true)}
                className="flex items-center gap-1.5 text-xs text-primary-700 border-primary-200 hover:bg-primary-50"
              >
                <HelpCircle className="w-3.5 h-3.5 text-primary-600" />
                <span>口径说明</span>
              </Button>

            </div>
          </div>

          {/* 筛选参数控制条 */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            {/* 时间预设与起止选择 */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-gray-500 mr-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" /> 时间范围:
              </span>
              {['this_month', 'last_month', 'last_3_months', 'custom'].map((key) => {
                const isSelected = rangePreset === key;
                const label = key === 'custom' ? '自定义' : presets[key].label;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handlePresetChange(key)} aria-pressed={isSelected}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      isSelected
                        ? 'bg-primary-50 text-primary-700 border border-primary-200'
                        : 'bg-gray-50 text-gray-600 border border-gray-200 hover:bg-gray-100'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}

              {/* 日期选择输入框 */}
              <div className="flex items-center gap-1.5 ml-2 text-xs text-gray-600">
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setRangePreset('custom');
                  }}
                  className="px-2 py-1 bg-white border border-gray-300 rounded text-xs focus:ring-1 focus:ring-primary-500 focus:outline-none"
                />
                <span>至</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setRangePreset('custom');
                  }}
                  className="px-2 py-1 bg-white border border-gray-300 rounded text-xs focus:ring-1 focus:ring-primary-500 focus:outline-none"
                />
              </div>
            </div>

            {/* 机构切换器 (仅管理员显示) */}
            {isAdmin && (
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-gray-500 flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5" /> 机构过滤:
                </span>
                <select
                  value={selectedOrgId}
                  onChange={(e) => setSelectedOrgId(e.target.value)}
                  className="px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-medium text-gray-700 focus:ring-1 focus:ring-primary-500 focus:outline-none"
                >
                  <option value="all">全部合作机构 (含总部)</option>
                  {organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name || `机构 #${org.id}`}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-gray-500">
                  当前口径：{selectedOrgId === 'all' ? '全部机构' : (organizations.find((o) => String(o.id) === String(selectedOrgId))?.name || selectedOrgId)}
                </span>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ─── 阶段 D：概览大盘核心内容 ─── */}
      {activeTab === 'overview' && (
        <div className="space-y-6" role="tabpanel" aria-label="概览大盘">
          {/* 管理员未解锁薪资门：整页只显示锁定卡，不发概览请求、不露数 */}
          {isAdmin && !salaryUnlocked && (
            <ReportFinancialGate enabled locked>{null}</ReportFinancialGate>
          )}
          {/* 加载中与错误提示 */}
          {!(isAdmin && !salaryUnlocked) && overviewLoading && (
            <div className="py-16 text-center text-gray-500 space-y-2" role="status" aria-live="polite">
              <RefreshCw className="w-8 h-8 animate-spin mx-auto text-primary-500" />
              <p className="text-sm">正在加载全站运营与经营概览数据...</p>
            </div>
          )}

          {!(isAdmin && !salaryUnlocked) && overviewError && (
            <Card className="border-red-200 bg-red-50 text-red-800">
              <CardContent className="p-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-red-500 shrink-0" />
                  <span className="text-sm">{overviewError}</span>
                </div>
                <Button variant="outline" size="sm" onClick={fetchOverview} aria-label="重试加载报表概览">重试</Button>
              </CardContent>
            </Card>
          )}

          {!(isAdmin && !salaryUnlocked) && !overviewLoading && !overviewError && overviewData && (
            <div className="space-y-6">
              {/* 1-2. 财务区（现金流+损益）：管理员与薪资门同门 */}
              <ReportFinancialGate enabled={isAdmin} locked={!salaryUnlocked}>
              {(overviewData.profit_and_loss?.fx_stale || overviewData.cash_flow?.teacher_payments?.fx_stale) && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-2.5 text-amber-800 text-xs sm:text-sm" role="alert">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span><strong>汇率已过期（fx_stale）：</strong>当前折算汇率非最新月份，人民币成本与毛利为参考值，请维护最新汇率后复核。</span>
                </div>
              )}
              {/* 1. 现金流看板 */}
              <Card className="border-gray-200 bg-white shadow-sm overflow-hidden">
                <CardHeader className="bg-gradient-to-r from-emerald-50/60 to-white border-b border-gray-100 py-4 px-5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 bg-emerald-100/80 text-emerald-700 rounded-lg">
                        <Coins className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-gray-900">现金流看板</h2>
                        <p className="text-xs text-gray-500 mt-0.5">
                          期间现金充值实收、赠送课时、退费课时调整与外教课酬支出
                        </p>
                      </div>
                    </div>
                    <Badge variant="outline" className="text-xs text-emerald-700 border-emerald-200 bg-emerald-50">
                      收付实现口径
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {/* 现金收款总额 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">期间收款总额</span>
                        <Badge variant="success" className="text-[10px] px-1.5 py-0">实收非gift</Badge>
                      </div>
                      <div className="text-2xl font-black text-gray-900">
                        {fmtMoney(overviewData.cash_flow?.cash_income)}
                      </div>
                      <p className="text-xs text-gray-500">
                        共 {overviewData.cash_flow?.cash_count || 0} 笔有效现金收款
                      </p>
                      <RefundLine refund={overviewData.cash_flow?.refund} />
                    </div>

                    {/* 赠送课时 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">赠送课时 (gift)</span>
                        <Badge variant="secondary" className="text-[10px] px-1.5 py-0">不计现金收入</Badge>
                      </div>
                      {overviewData.cash_flow?.gift ? (
                        <div className="text-2xl font-black text-gray-900">
                          {overviewData.cash_flow.gift.hours ?? 0} <span className="text-sm font-normal text-gray-500">课时 · {overviewData.cash_flow.gift.count ?? 0} 笔</span>
                        </div>
                      ) : (
                        <div className="text-2xl font-black text-gray-500">未接入</div>
                      )}
                      <p className="text-xs text-gray-500">
                        {giftChannelText(overviewData.cash_flow?.gift)}
                      </p>
                    </div>

                    {/* 课时调整与退费估算 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">课时调整流水 (D5)</span>
                        <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded font-medium">估算</span>
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-sm font-bold text-emerald-600">+{overviewData.cash_flow?.hour_adjustments?.positive_hours || 0}h</span>
                        <span className="text-xs text-gray-500">/</span>
                        <span className="text-sm font-bold text-red-600">-{overviewData.cash_flow?.hour_adjustments?.negative_hours || 0}h</span>
                      </div>
                      <div className="text-xs text-gray-600">
                        退款估算: <span className="font-semibold text-gray-900">{fmtMoney(overviewData.cash_flow?.hour_adjustments?.negative_estimated_amount)}</span>
                      </div>
                    </div>

                    {/* 教师结算 (仅管理员) */}
                    {overviewData.cash_flow?.teacher_payments ? (
                      <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-gray-500">教师结算已付/待付</span>
                          {overviewData.cash_flow.teacher_payments.fx_missing ? (
                            <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded">汇率未设置</span>
                          ) : (
                            <span className="text-[10px] px-1.5 py-0.5 bg-blue-100 text-blue-800 rounded">PHP折算</span>
                          )}
                        </div>
                        {overviewData.cash_flow.teacher_payments.fx_missing ? (
                          <div className="text-sm font-bold text-amber-600 py-1">
                            汇率未设置（成本未折算）
                          </div>
                        ) : (
                          <div>
                            <div className="text-lg font-black text-gray-900">
                              {fmtMoney(overviewData.cash_flow.teacher_payments.total_php, { currency: '₱', digits: 0 })}
                              <span className="text-xs font-normal text-gray-500 ml-1">
                                ≈ {fmtMoney(overviewData.cash_flow.teacher_payments.total_cny)}
                              </span>
                            </div>
                            <div className="text-[11px] text-gray-500 flex items-center justify-between mt-1">
                              <span>已付: {fmtMoney(overviewData.cash_flow.teacher_payments.paid_php, { currency: '₱', digits: 0 })}</span>
                              <span>待付: {fmtMoney(overviewData.cash_flow.teacher_payments.pending_php, { currency: '₱', digits: 0 })}</span>
                            </div>
                          </div>
                        )}
                        <p className="text-[11px] text-gray-500">
                          {fmtFxRate(overviewData.cash_flow.teacher_payments)}
                        </p>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2 flex flex-col justify-center">
                        <span className="text-xs font-medium text-gray-500">教师结算与成本</span>
                        <p className="text-xs text-gray-500">仅总部超管可见（机构端已隔离）</p>
                      </div>
                    )}
                  </div>

                  {/* 现金流注脚 */}
                  {overviewData.cash_flow?.hour_adjustments?.note && (
                    <div className="mt-4 pt-3 border-t border-gray-100 text-xs text-gray-500 flex items-center gap-1.5">
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      <span>{overviewData.cash_flow.hour_adjustments.note}</span>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* 2. 损益大盘 (仅管理员) */}
              {isAdmin && overviewData.profit_and_loss && (
                <Card className="border-gray-200 bg-white shadow-sm overflow-hidden">
                  <CardHeader className="bg-gradient-to-r from-blue-50/60 to-white border-b border-gray-100 py-4 px-5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 bg-blue-100/80 text-blue-700 rounded-lg">
                          <DollarSign className="w-5 h-5" />
                        </div>
                        <div>
                          <h2 className="text-base font-bold text-gray-900">损益核算大盘</h2>
                          <p className="text-xs text-gray-500 mt-0.5">
                            消课收入估算、教师成本 CNY 折算与全站综合毛利
                          </p>
                        </div>
                      </div>
                      <Badge variant="outline" className="text-xs text-blue-700 border-blue-200 bg-blue-50">
                        权责发生估算口径
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="p-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {/* 消课收入估算 */}
                      <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-gray-500">消课收入估算</span>
                          <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded font-medium">估算</span>
                        </div>
                        <div className="text-2xl font-black text-gray-900">
                          {fmtMoney(overviewData.profit_and_loss.consumption_revenue)}
                        </div>
                        <p className="text-xs text-gray-500">
                          按学员级单价现算（该学员累计实付÷累计课时，机构轨按机构结算单价；课时含0.66系数）
                        </p>
                      </div>

                      {/* 消课课时与无单价课时 */}
                      <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-gray-500">期间消课课时</span>
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">classes实耗</Badge>
                        </div>
                        <div className="text-2xl font-black text-gray-900">
                          {overviewData.profit_and_loss.consumption_hours || 0} <span className="text-sm font-normal text-gray-500">课时</span>
                        </div>
                        <p className="text-xs text-amber-600">
                          无单价课时: {overviewData.profit_and_loss.unpriced_hours || 0}h (收入记0不顶替)
                        </p>
                      </div>

                      {/* 教师成本 CNY */}
                      <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-gray-500">教师成本 (CNY)</span>
                          {overviewData.profit_and_loss.fx_missing ? (
                            <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded">汇率未设置</span>
                          ) : (
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0">月度汇率折算</Badge>
                          )}
                        </div>
                        {overviewData.profit_and_loss.fx_missing ? (
                          <div className="text-lg font-bold text-amber-600 py-1">汇率未设置</div>
                        ) : (
                          <div className="text-2xl font-black text-red-600">
                            {fmtMoney(overviewData.profit_and_loss.teacher_cost_cny)}
                          </div>
                        )}
                        <p className="text-xs text-gray-500">
                          {overviewData.profit_and_loss.fx_missing
                            ? '需维护汇率后方能计算成本'
                            : fmtFxRate(overviewData.profit_and_loss)}
                        </p>
                        {allocationNote(overviewData.profit_and_loss) && (
                          <p className="text-xs text-indigo-700">{allocationNote(overviewData.profit_and_loss)}</p>
                        )}
                      </div>

                      {/* 全站毛利 */}
                      <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-gray-500">全站综合毛利</span>
                          <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded font-medium">估算</span>
                        </div>
                        {overviewData.profit_and_loss.fx_missing || overviewData.profit_and_loss.overall_gross_profit_cny === null ? (
                          <div className="text-lg font-bold text-amber-600 py-1">汇率未设置</div>
                        ) : (
                          <div className={`text-2xl font-black ${overviewData.profit_and_loss.overall_gross_profit_cny >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                            {fmtMoney(overviewData.profit_and_loss.overall_gross_profit_cny)}
                          </div>
                        )}
                        <p className="text-xs text-gray-500">
                          消课收入估算 − 教师成本
                        </p>
                        <DirectGrossProfitLine
                          grossProfit={overviewData.financial?.gross_profit}
                          unimplemented={overviewData.financial?.unimplemented}
                          fxMissing={overviewData.profit_and_loss.fx_missing || overviewData.financial?.fx_missing || overviewData.financial?.gross_profit?.fx_missing}
                        />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              </ReportFinancialGate>

              {/* 3. 运营大盘 */}
              <Card className="border-gray-200 bg-white shadow-sm overflow-hidden">
                <CardHeader className="bg-gradient-to-r from-purple-50/60 to-white border-b border-gray-100 py-4 px-5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 bg-purple-100/80 text-purple-700 rounded-lg">
                        <Users className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-gray-900">教学运营大盘</h2>
                        <p className="text-xs text-gray-500 mt-0.5">
                          学员活跃度、课时存量、流失风险预警与交付履约质量
                        </p>
                      </div>
                    </div>
                    <Badge variant="outline" className="text-xs text-purple-700 border-purple-200 bg-purple-50">
                      业务监控口径
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {/* 活跃学员与剩余课时 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">活跃在读学员</span>
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">active状态</Badge>
                      </div>
                      <div className="text-2xl font-black text-gray-900">
                        {overviewData.operations?.active_students_count || 0} <span className="text-sm font-normal text-gray-500">人</span>
                      </div>
                      <p className="text-xs text-gray-500">
                        在读学员总剩余课时: <span className="font-semibold text-gray-800">{overviewData.operations?.total_remaining_hours || 0}h</span> <SnapshotBadge />
                      </p>
                    </div>

                    {/* 流失预警人数 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">流失预警人数</span>
                        <Badge variant="warning" className="text-[10px] px-1.5 py-0">三项风险命中</Badge>
                      </div>
                      <div className="text-2xl font-black text-amber-600">
                        {overviewData.operations?.risk_students?.total_risk_count || 0} <span className="text-sm font-normal text-gray-500">人</span>
                      </div>
                      <div className="text-xs text-gray-500 flex items-center justify-between">
                        <span className="text-red-600 font-medium">高危(命中≥2项): {overviewData.operations?.risk_students?.urgent_count || 0}人</span>
                        <span className="text-amber-700">关注(命中1项): {overviewData.operations?.risk_students?.warning_count || 0}人</span>
                      </div>
                    </div>

                    {/* 期间试听人数 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">期间试听人次</span>
                        <Badge variant="secondary" className="text-[10px] px-1.5 py-0">is_trial=1计数</Badge>
                      </div>
                      <div className="text-2xl font-black text-indigo-600">
                        {overviewData.operations?.trial_students_count || 0} <span className="text-sm font-normal text-gray-500">人次</span>
                      </div>
                      <p className="text-xs text-gray-500">
                        试听课不消耗正课课时，纳入转化观察期
                      </p>
                    </div>

                    {/* 期间完课率 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">期间完课率</span>
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">含待上课</Badge>
                      </div>
                      <div className="text-2xl font-black text-emerald-600">
                        {fmtPct(overviewData.operations?.completion_rate)}
                      </div>
                      <p className="text-xs text-gray-500">
                        分母含正课 completed、absent、cancelled、scheduled
                      </p>
                    </div>

                    {/* 反馈填报率 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">教师反馈填报率</span>
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">完课课程</Badge>
                      </div>
                      <div className="text-2xl font-black text-blue-600">
                        {fmtPct(overviewData.operations?.feedback_rate)}
                      </div>
                      <p className="text-xs text-gray-500">
                        外教评语或词汇表有效填写占比
                      </p>
                    </div>

                    {/* 快捷跳转指引 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2 flex flex-col justify-center">
                      <span className="text-xs font-medium text-gray-500">深入专项报表分析</span>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button variant="outline" size="sm" onClick={() => setActiveTab('learning')} className="text-xs py-1 px-2.5">
                          学习分析
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setActiveTab('financial')} className="text-xs py-1 px-2.5">
                          财务经营
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setActiveTab('teaching')} className="text-xs py-1 px-2.5">
                          教学交付
                        </Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* ─── 阶段 C：教学交付报表核心内容 ─── */}
      {activeTab === 'teaching' && (
        <div className="space-y-6" role="tabpanel" aria-label="教学交付">
          {/* 加载中与错误提示 */}
          {teachingLoading && (
            <div className="py-12 text-center text-gray-500 space-y-2" role="status" aria-live="polite">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary-500" />
              <p className="text-sm">正在核算教学交付数据...</p>
            </div>
          )}

          {teachingError && (
            <Card className="border-danger-200 bg-danger-50">
              <CardContent className="p-4 text-sm text-danger-700 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                  <span>{teachingError}</span>
                </div>
                <Button size="sm" variant="outline" onClick={fetchTeachingSummary} aria-label="重试加载教学交付报表">重试</Button>
              </CardContent>
            </Card>
          )}

          {!teachingLoading && !teachingError && teachingSummary && (
            <>
              {/* 1. 核心 KPI 6 卡片网格 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {/* 完课率 */}
                <Card className="hover:shadow-md transition-shadow">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">完课率</span>
                        <div className="text-2xl font-bold text-gray-900">
                          {fmtPct(teachingSummary.attendance?.completion_rate)}
                        </div>
                      </div>
                      <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl">
                        <CheckCircle2 className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>已完 {teachingSummary.attendance?.completed_count || 0} / 总排 {teachingSummary.attendance?.total_classes || 0} 节</span>
                      <span className="text-gray-500">待上 {teachingSummary.attendance?.scheduled_count || 0} 节</span>
                    </div>
                  </CardContent>
                </Card>

                {/* 缺勤率 */}
                <Card className="hover:shadow-md transition-shadow">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">缺勤率</span>
                        <div className="text-2xl font-bold text-rose-600">
                          {fmtPct(teachingSummary.attendance?.absence_rate)}
                        </div>
                      </div>
                      <div className="p-3 bg-rose-50 text-rose-600 rounded-xl">
                        <XCircle className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>缺课 {teachingSummary.attendance?.absent_count || 0} / 总排 {teachingSummary.attendance?.total_classes || 0} 节</span>
                      <span className="text-gray-500">期间试听 {teachingSummary.attendance?.trial_summary?.trial_classes || 0} 节</span>
                    </div>
                  </CardContent>
                </Card>

                {/* 取消率 */}
                <Card className="hover:shadow-md transition-shadow">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">取消率</span>
                        <div className="text-2xl font-bold text-amber-600">
                          {fmtPct(teachingSummary.attendance?.cancellation_rate)}
                        </div>
                      </div>
                      <div className="p-3 bg-amber-50 text-amber-600 rounded-xl">
                        <AlertTriangle className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>取消 {teachingSummary.attendance?.cancelled_count || 0} / 总排 {teachingSummary.attendance?.total_classes || 0} 节</span>
                      <span className="text-gray-500">试听不计入正课分母</span>
                    </div>
                  </CardContent>
                </Card>

                {/* 反馈填报率 */}
                <Card className="hover:shadow-md transition-shadow">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">反馈填报率</span>
                        <div className="text-2xl font-bold text-gray-900">
                          {fmtPct(teachingSummary.feedback?.feedback_rate)}
                        </div>
                      </div>
                      <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
                        <Award className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>已填 {teachingSummary.feedback?.submitted_count || 0} / 完课 {teachingSummary.feedback?.total_completed || 0} 节</span>
                      <span className="text-gray-500">含评语或生词</span>
                    </div>
                  </CardContent>
                </Card>

                {/* 录像覆盖率 */}
                <Card className="hover:shadow-md transition-shadow">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">录像覆盖率</span>
                        <div className={`text-2xl font-bold ${(isUnimplemented(teachingSummary.unimplemented, 'recording') || teachingSummary.recording == null) ? 'text-gray-500' : 'text-gray-900'}`}>
                          {(isUnimplemented(teachingSummary.unimplemented, 'recording') || teachingSummary.recording == null)
                            ? '未接入'
                            : (teachingSummary.recording.completed_count === 0
                              ? '—'
                              : fmtPct(teachingSummary.recording.coverage_rate))}
                        </div>
                      </div>
                      <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
                        <Video className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-gray-500">
                      {(isUnimplemented(teachingSummary.unimplemented, 'recording') || teachingSummary.recording == null) ? (
                        <>
                          <span>计数未接入</span>
                          <span className="text-gray-500">—</span>
                        </>
                      ) : (
                        <>
                          <span>已录像 {teachingSummary.recording.recorded_count ?? 0} / 完课 {teachingSummary.recording.completed_count ?? 0} 节</span>
                          <span className={(teachingSummary.recording.pending_count ?? 0) > 0 ? 'text-amber-700 font-medium' : 'text-gray-500'}>
                            录像待处理 {teachingSummary.recording.pending_count ?? 0} 节
                          </span>
                        </>
                      )}
                    </div>
                  </CardContent>
                </Card>

                {/* 固定教师率 */}
                <Card className="hover:shadow-md transition-shadow">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">固定教师率</span>
                        <div className={`text-2xl font-bold ${(isUnimplemented(teachingSummary.unimplemented, 'fixed_teacher') || teachingSummary.fixed_teacher == null) ? 'text-gray-500' : 'text-gray-900'}`}>
                          {(isUnimplemented(teachingSummary.unimplemented, 'fixed_teacher') || teachingSummary.fixed_teacher == null)
                            ? '未接入'
                            : (teachingSummary.fixed_teacher.completed_classes === 0
                              ? '—'
                              : fmtPct(teachingSummary.fixed_teacher.rate))}
                        </div>
                      </div>
                      <div className="p-3 bg-purple-50 text-purple-600 rounded-xl">
                        <UserCheck className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-gray-500">
                      {(isUnimplemented(teachingSummary.unimplemented, 'fixed_teacher') || teachingSummary.fixed_teacher == null) ? (
                        <>
                          <span>计数未接入</span>
                          <span className="text-gray-500">—</span>
                        </>
                      ) : (
                        <>
                          <span>主授 {teachingSummary.fixed_teacher.main_teacher_classes ?? 0} / 完课 {teachingSummary.fixed_teacher.completed_classes ?? 0} 节</span>
                          <span className="text-gray-500">
                            单教师学员 {teachingSummary.fixed_teacher.single_teacher_students ?? 0} 人
                            {(teachingSummary.fixed_teacher.students ?? 0) > 0
                              && teachingSummary.fixed_teacher.single_teacher_rate !== null
                              && teachingSummary.fixed_teacher.single_teacher_rate !== undefined
                              ? ` · ${fmtPct(teachingSummary.fixed_teacher.single_teacher_rate)}`
                              : ''}
                          </span>
                        </>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* 2. 试听转化（真数据）：旧后端 unimplemented 含 trial_cohort 时标未接入，不展示假空表 */}
              <Card className="border-gray-200">
                <CardHeader className="border-b border-gray-100 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
                      <Users className="w-5 h-5 text-primary-600" />
                      试听转化分析
                    </h3>
                    {(isUnimplemented(teachingSummary.unimplemented, 'trial_cohort') || teachingSummary.trial_cohort == null) && (
                      <Badge variant="secondary" className="text-[11px]">未接入</Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="p-5">
                  {(isUnimplemented(teachingSummary.unimplemented, 'trial_cohort') || teachingSummary.trial_cohort == null) ? (
                    <p className="text-xs text-gray-500">
                      未接入。期间试听课 {teachingSummary.attendance?.trial_summary?.trial_classes || 0} 节为真实计数，见上方出勤卡。
                    </p>
                  ) : (
                    <TrialCohortStats cohort={teachingSummary.trial_cohort} />
                  )}
                </CardContent>
              </Card>

              {/* 3. 教师负荷与教学质量排行表格 */}
              <Card className="border-gray-200">
                <CardHeader className="border-b border-gray-100 pb-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
                        <GraduationCap className="w-5 h-5 text-primary-600" />
                        教师负荷与交付质量排行
                      </h3>
                      <p className="text-xs text-gray-500 mt-1">
                        按教师聚合期间排课/完成节数、完成课时（已折 0.66 系数）、授课学员数与反馈填报；按完成课时降序（后端排序）
                      </p>
                    </div>

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={fetchTeachingWorkload}
                      className="p-1.5 text-gray-500 hover:text-gray-700"
                      title="刷新教师负荷" aria-label="刷新教师负荷"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${workloadLoading ? 'animate-spin' : ''}`} />
                    </Button>
                  </div>
                </CardHeader>

                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-gray-50/80 text-gray-600 border-b border-gray-100 font-semibold">
                        <tr>
                          <th className="py-3 px-4">教师姓名</th>
                          <th className="py-3 px-4">排课节数</th>
                          <th className="py-3 px-4">完成节数</th>
                          <th className="py-3 px-4">完成课时</th>
                          <th className="py-3 px-4">授课学员</th>
                          <th className="py-3 px-4">反馈填报</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-gray-700">
                        {workloadLoading ? (
                          <tr>
                            <td colSpan="6" className="py-8 text-center text-gray-500">
                              <RefreshCw className="w-5 h-5 animate-spin mx-auto text-primary-500 mb-1" />
                              加载教师负荷明细中...
                            </td>
                          </tr>
                        ) : workloadError ? (
                          <tr>
                            <td colSpan="6" className="py-6 text-center text-rose-500">
                              <span>加载失败: {workloadError}</span>
                              <button type="button" onClick={fetchTeachingWorkload} aria-label="重试加载教师负荷" className="ml-2 text-primary-600 underline text-xs">重试</button>
                            </td>
                          </tr>
                        ) : (!workloadData.list || workloadData.list.length === 0) ? (
                          <tr>
                            <td colSpan="6" className="py-8 text-center text-gray-500">
                              期间内暂无教师上课记录
                            </td>
                          </tr>
                        ) : (
                          workloadData.list.map((teacher, idx) => {
                            const displayName = teacher.name || teacher.english_name || '未命名教师';
                            const fbRatio = teacher.completed > 0 ? teacher.feedback_filled / teacher.completed : null;
                            return (
                              <tr key={teacher.teacher_id ?? `teacher-${idx}`} className="hover:bg-gray-50/60 transition-colors">
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-2">
                                    <div className="w-7 h-7 rounded-full bg-primary-100 text-primary-700 font-bold flex items-center justify-center text-xs">
                                      {displayName.charAt(0)}
                                    </div>
                                    <div>
                                      <span className="font-semibold text-gray-900 block">{displayName}</span>
                                      {teacher.english_name && teacher.name && (
                                        <span className="text-[10px] text-gray-500">{teacher.english_name}</span>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-mono text-gray-700">{teacher.classes ?? 0} 节</td>
                                <td className="py-3 px-4 font-mono font-medium text-gray-900">{teacher.completed ?? 0} 节</td>
                                <td className="py-3 px-4 font-mono font-bold text-primary-700">{teacher.hours ?? 0} h</td>
                                <td className="py-3 px-4 font-mono text-gray-700">{teacher.students ?? 0} 人</td>
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-2">
                                    <div className="flex-1 bg-gray-100 h-1.5 rounded-full overflow-hidden max-w-[60px]">
                                      <div
                                        className="bg-blue-500 h-full rounded-full"
                                        style={{ width: `${fbRatio === null ? 0 : Math.min(100, fbRatio * 100)}%` }}
                                      />
                                    </div>
                                    <span className="font-mono text-xs text-gray-700">
                                      {fmtPct(fbRatio, { ratio: true, digits: 0 })} <span className="text-[10px] text-gray-500">({teacher.feedback_filled ?? 0}/{teacher.completed ?? 0})</span>
                                    </span>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* 教师负荷分页 */}
                  {workloadData.pagination?.pages > 1 && (
                    <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500 bg-gray-50/40">
                      <span>
                        共 {workloadData.pagination?.total || 0} 位教师，当前第 {workloadData.pagination?.page || 1} / {workloadData.pagination?.pages || 1} 页
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={workloadPage <= 1 || workloadLoading}
                          onClick={() => setWorkloadPage(p => Math.max(1, p - 1))}
                          className="flex items-center gap-1 py-1 px-2.5 text-xs"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" /> 上一页
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!workloadData.pagination?.has_next || workloadLoading}
                          onClick={() => setWorkloadPage(p => p + 1)}
                          className="flex items-center gap-1 py-1 px-2.5 text-xs"
                        >
                          下一页 <ChevronRight className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* 4. 口径注脚区 */}
              <div className="p-4 bg-gray-50/70 border border-gray-200 rounded-xl text-[11px] text-gray-500 space-y-1.5">
                <div className="font-semibold text-gray-700 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-primary-500" />
                  教学交付分析口径说明（阶段 1 / 阶段 C）：
                </div>
                <p>
                  1. <strong>出勤结构分母</strong>：完课率、缺勤率、取消率的分母为期间内排课日期落入区间的全部正课节数（包含 <code className="bg-gray-200 px-1 rounded">completed</code>、<code className="bg-gray-200 px-1 rounded">absent</code>、<code className="bg-gray-200 px-1 rounded">cancelled</code>、<code className="bg-gray-200 px-1 rounded">scheduled</code>）。试听课（<code className="bg-gray-200 px-1 rounded">is_trial=1</code>）单独计数，不计入正课分母。
                </p>
                <p>
                  2. <strong>反馈填报可靠标记</strong>：以课程记录中教师评语（<code className="bg-gray-200 px-1 rounded">fb_teacher_message</code>）或词汇记录（<code className="bg-gray-200 px-1 rounded">fb_vocab</code>）任一非空且去除空白后有效为准，完全兼容快捷完课打卡与教师端完整表单提交。
                </p>
                <p>
                  3. <strong>录像 / 固定教师 / 试听转化</strong>：录像覆盖率为已录像节数占完课节数，录像待处理节数单独提示；固定教师率为正课完课中主授教师授课节数占比，并列单教师学员数；试听转化以期间试听学员为分母，试听后上正课算转化。
                </p>
              </div>
            </>
          )}
        </div>
      )}

      {/* ─── 阶段 B：财务经营报表核心内容 ─── */}
      {activeTab === 'financial' && (
        <div className="space-y-6" role="tabpanel" aria-label="财务经营">
        <ReportFinancialGate enabled={isAdmin} locked={!salaryUnlocked}>
          {/* 加载中与错误提示 */}
          {finLoading && (
            <div className="py-12 text-center text-gray-500 space-y-2" role="status" aria-live="polite">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary-500" />
              <p className="text-sm">正在核算财务经营数据...</p>
            </div>
          )}

          {finError && (
            <Card className="border-danger-200 bg-danger-50">
              <CardContent className="p-4 text-sm text-danger-700 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                  <span>{finError}</span>
                </div>
                <Button size="sm" variant="outline" onClick={() => fetchFinancial(trendScope)} aria-label="重试加载财务报表">重试</Button>
              </CardContent>
            </Card>
          )}

          {!finLoading && !finError && finSummary && (
            <>
              {/* 汇率告警与提示横幅 (仅超管) */}
              {isAdmin && finSummary.teacher_cost?.fx_missing && (
                <div className="p-4 bg-warning-50 border border-warning-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-warning-800 text-sm">
                    <AlertTriangle className="w-5 h-5 text-warning-600 shrink-0" />
                    <div>
                      <span className="font-semibold">汇率未设置警告：</span>
                      <span>当前结算期（{finSummary.period?.target_month || toDate.slice(0, 7)}）及更早月份未录入 PHP→CNY 汇率，教师成本折算与经营毛利已置空显示。</span>
                    </div>
                  </div>
                  <Button size="sm" className="bg-warning-600 hover:bg-warning-700 text-white shrink-0" onClick={() => handleOpenFxModal()}>
                    立即维护汇率
                  </Button>
                </div>
              )}

              {isAdmin && (finSummary.teacher_cost?.fx_stale || finSummary.fx_stale || finSummary.gross_profit?.fx_stale) && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-amber-800 text-xs sm:text-sm" role="alert">
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span><strong>汇率已过期（fx_stale）：</strong>当前折算汇率非最新月份，人民币教师成本与毛利为参考值，请维护最新汇率后复核。</span>
                  </div>
                  <Button size="sm" className="bg-amber-600 hover:bg-amber-700 text-white shrink-0" onClick={() => handleOpenFxModal()}>
                    维护汇率
                  </Button>
                </div>
              )}

              {isAdmin && !finSummary.teacher_cost?.fx_missing && (finSummary.teacher_cost?.fx_alert || finSummary.teacher_cost?.rate_is_fallback) && (
                <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl flex items-center gap-2.5 text-blue-800 text-xs sm:text-sm">
                  <Info className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>
                    <strong>汇率回退提示：</strong> 有结算单建单时结算月未录入独立汇率，汇率快照采用不晚于该月的最近汇率（fallback），人民币金额为参考值。{fmtFxRate(finSummary.teacher_cost)}。
                  </span>
                </div>
              )}

              {/* ──────── 超管全景视图 ──────── */}
              {isAdmin && (
                <>
                  {/* 第一行：5 大财务核心 KPI */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                    {/* 卡片 1: 期间现金收款 */}
                    <Card className="hover:shadow-md transition-shadow">
                      <CardContent className="p-5">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">现金收款合计</span>
                          <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg">
                            <CreditCard className="w-5 h-5" />
                          </div>
                        </div>
                        <div className="text-2xl font-bold text-gray-900">
                          {fmtMoney(finSummary.recharge?.cash_income, { digits: 0 })}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex justify-between">
                            <span>有效付款笔数:</span>
                            <span className="font-medium text-gray-700">{finSummary.recharge?.cash_count || 0} 笔</span>
                          </div>
                          {finSummary.recharge?.cash_breakdown && (
                            <div className="flex justify-between text-[11px]">
                              <span>个人 {fmtMoney(finSummary.recharge.cash_breakdown.personal, { digits: 0 })}</span>
                              <span>机构结算 {fmtMoney(finSummary.recharge.cash_breakdown.org_settlement, { digits: 0 })} · 历史包 {fmtMoney(finSummary.recharge.cash_breakdown.org_package, { digits: 0 })}</span>
                            </div>
                          )}
                          <RefundLine refund={finSummary.recharge?.refund} />
                          {finSummary.receivables && (
                            <div className="pt-1">
                              <div className="text-[11px] text-amber-800 mb-1 flex items-center gap-1.5">待收（三列披露）<SnapshotBadge /></div>
                              <ReceivablesThreeColumns receivables={finSummary.receivables} />
                            </div>
                          )}
                          <div className="pt-1.5 border-t border-gray-100 text-purple-600 font-medium flex justify-between">
                            <span>赠送课时 (gift):</span>
                            <span>{giftSummaryText(finSummary.recharge?.gift)}</span>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    {/* 卡片 2: 消课收入 (估算) */}
                    <Card className="hover:shadow-md transition-shadow">
                      <CardContent className="p-5">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">消课收入</span>
                            <Badge variant="warning" className="text-[10px] px-1 py-0">估算</Badge>
                          </div>
                          <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                            <Coins className="w-5 h-5" />
                          </div>
                        </div>
                        <div className="text-2xl font-bold text-gray-900">
                          {fmtMoney(finSummary.consumption_revenue?.amount, { digits: 0 })}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex justify-between">
                            <span>消课总课时:</span>
                            <span className="font-medium text-gray-700">{finSummary.consumption_revenue?.total_hours || 0} 课时</span>
                          </div>
                          <div className="flex justify-between text-[11px]">
                            <span>个人 {finSummary.consumption_revenue?.personal_hours || 0}h · {fmtMoney(finSummary.consumption_revenue?.personal_amount_cny, { digits: 0 })}</span>
                            <span>机构 {finSummary.consumption_revenue?.org_hours || 0}h · {fmtMoney(finSummary.consumption_revenue?.org_amount_cny, { digits: 0 })}</span>
                          </div>
                          <div className="text-[11px] text-gray-500">确认收入按学员级单价（该学员累计实付÷累计课时；机构轨按机构结算单价）</div>
                          <div className="pt-1.5 border-t border-gray-100 flex justify-between text-[11px]">
                            <span>计费 {finSummary.consumption_revenue?.priced_hours || 0}h</span>
                            <span className="text-warning-600">未定价 {finSummary.consumption_revenue?.unpriced_hours || 0}h</span>
                          </div>
                          {finSummary.consumption_revenue?.by_organization && finSummary.consumption_revenue.by_organization.length > 0 && (
                            <div className="pt-1.5 border-t border-gray-100 space-y-1">
                              {finSummary.consumption_revenue.by_organization.map((org) => (
                                <div key={org.organization_id ?? 'unassigned'} className="flex justify-between text-[11px]">
                                  <span>{org.organization_name}</span>
                                  <span>{org.total_hours} 课时 · {fmtMoney(org.amount, { digits: 0 })}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </CardContent>
                    </Card>

                    {/* 卡片 3: 教师课酬成本 (双币 D4) */}
                    <Card className="hover:shadow-md transition-shadow">
                      <CardContent className="p-5">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">教师课酬 (双币)</span>
                          <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg">
                            <Receipt className="w-5 h-5" />
                          </div>
                        </div>
                        <div className="text-2xl font-bold text-gray-900">
                          {fmtMoney(finSummary.teacher_cost?.amount_php, { currency: '₱', digits: 0 })}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex items-center justify-between font-medium">
                            <span>折算人民币:</span>
                            {finSummary.teacher_cost?.fx_missing ? (
                              <Badge variant="warning">汇率未设置</Badge>
                            ) : (
                              <span className="text-indigo-700 font-bold">
                                ≈ {fmtMoney(finSummary.teacher_cost?.amount_cny, { digits: 0 })}
                              </span>
                            )}
                          </div>
                          <div className="pt-1.5 border-t border-gray-100 flex justify-between text-[11px] text-gray-500">
                            <span>
                              {fmtFxRate(finSummary.teacher_cost)}
                            </span>
                          </div>
                          {allocationNote(finSummary.teacher_cost) && (
                            <div className="text-[11px] text-indigo-700">{allocationNote(finSummary.teacher_cost)}</div>
                          )}
                          {(finSummary.teacher_cost?.missing_period_end_count ?? finSummary.missing_period_end_count) > 0 && (
                            <div className="text-[11px] text-amber-800">
                              {finSummary.teacher_cost?.missing_period_end_count ?? finSummary.missing_period_end_count} 张结算单缺少结算期末日（period_end），成本归期为估算，请核对
                            </div>
                          )}
                        </div>
                      </CardContent>
                    </Card>

                    {/* 卡片 4: 经营毛利 */}
                    <Card className="hover:shadow-md transition-shadow">
                      <CardContent className="p-5">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">全站经营毛利</span>
                          <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg">
                            <TrendingUp className="w-5 h-5" />
                          </div>
                        </div>
                        <div className="text-2xl font-bold text-gray-900">
                          {finSummary.gross_profit?.fx_missing || finSummary.gross_profit?.overall_gross_profit_cny === null ? (
                            <span className="text-warning-600 text-lg">汇率未设置</span>
                          ) : (
                            fmtMoney(finSummary.gross_profit?.overall_gross_profit_cny, { digits: 0 })
                          )}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex items-center justify-between">
                            <span>消课收入估算 − 教师成本</span>
                          </div>
                          <DirectGrossProfitLine
                            grossProfit={finSummary.gross_profit}
                            unimplemented={finSummary.unimplemented}
                            fxMissing={finSummary.fx_missing || finSummary.gross_profit?.fx_missing || finSummary.teacher_cost?.fx_missing}
                            digits={0}
                          />
                          {allocationNote(finSummary.teacher_cost) && (
                            <div className="text-[11px] text-indigo-700">{allocationNote(finSummary.teacher_cost)}</div>
                          )}
                          <div className="pt-1.5 border-t border-gray-100 flex justify-between text-[11px] text-gray-500">
                            <span>已出单待收: {fmtMoney(finSummary.receivables?.billed ?? finSummary.receivables?.org_settlements, { digits: 0 })}</span>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    {/* 卡片 5: 课时负债 (时点值) */}
                    <Card className="hover:shadow-md transition-shadow">
                      <CardContent className="p-5">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">课时负债</span>
                            <Badge variant="warning" className="text-[10px] px-1 py-0">估算</Badge>
                            <SnapshotBadge />
                          </div>
                          <div className="p-2 bg-amber-50 text-amber-600 rounded-lg">
                            <Clock className="w-5 h-5" />
                          </div>
                        </div>
                        <div className="text-2xl font-bold text-gray-900">
                          {fmtMoney(finSummary.class_hours_liability?.direct_liability_cny, { digits: 0 })}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex justify-between">
                            <span>计费剩余:</span>
                            <span className="font-medium text-gray-700">{finSummary.class_hours_liability?.direct_priced_remaining_hours || 0} 课时</span>
                          </div>
                          <div className="pt-1.5 border-t border-gray-100 flex justify-between text-[11px] text-amber-800">
                            <span>机构未清: {fmtMoney(finSummary.class_hours_liability?.org_packages_unpaid_cny, { digits: 0 })}</span>
                            <span>({finSummary.class_hours_liability?.org_remaining_hours || 0}h)</span>
                          </div>
                          {(() => {
                            const liab = finSummary.class_hours_liability;
                            const nonActiveAmt = pickField(liab, ['non_active_liability_cny', 'inactive_liability_cny', 'non_active_hours_liability_cny']);
                            const nonActiveHours = pickField(liab, ['direct_non_active_remaining_hours', 'non_active_remaining_hours', 'inactive_remaining_hours']);
                            const negHours = pickField(liab, ['negative_remaining_hours', 'negative_hours']);
                            const negCount = pickField(liab, ['negative_remaining_students', 'negative_remaining_count', 'negative_students_count', 'negative_count']);
                            const negAmt = pickField(liab, ['negative_liability_cny', 'negative_remaining_liability_cny']);
                            if (nonActiveAmt === undefined && nonActiveHours === undefined
                              && negHours === undefined && negCount === undefined && negAmt === undefined) return null;
                            return (
                              <div className="pt-1.5 border-t border-gray-100 space-y-1 text-[11px] text-gray-600">
                                {(nonActiveAmt !== undefined || nonActiveHours !== undefined) && (
                                  <div className="flex justify-between">
                                    <span>非在读剩余披露:</span>
                                    <span>{nonActiveAmt !== undefined ? fmtMoney(nonActiveAmt, { digits: 0 }) : '—'}{nonActiveHours !== undefined ? `（${nonActiveHours}h）` : ''}</span>
                                  </div>
                                )}
                                {(negHours !== undefined || negCount !== undefined || negAmt !== undefined) && (
                                  <div className="flex justify-between text-red-700">
                                    <span>负剩余披露:</span>
                                    <span>{negHours !== undefined ? `${negHours}h` : ''}{negCount !== undefined ? `（${negCount} 名学员）` : ''}{negAmt !== undefined ? ` ${fmtMoney(negAmt, { digits: 0 })}` : ''}</span>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  {/* 第二行：细分板块（收款渠道构成 ＋ 课时调整/退款估算） */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* 左侧：收款渠道构成 */}
                    <Card>
                      <CardHeader className="pb-3 border-b border-gray-100">
                        <div className="flex items-center justify-between">
                          <h3 className="font-bold text-gray-800 text-sm flex items-center gap-2">
                            <CreditCard className="w-4 h-4 text-primary-500" />
                            收款方式构成看板（期间）
                          </h3>
                          <span className="text-xs text-gray-500">不含 gift 赠送</span>
                        </div>
                      </CardHeader>
                      <CardContent className="p-5 space-y-4">
                        {finSummary.recharge?.by_method?.length > 0 ? (
                          <div className="space-y-3">
                            {finSummary.recharge.by_method.map((item) => (
                              <div key={item.method} className="space-y-1">
                                <div className="flex justify-between text-xs">
                                  <span className="font-medium text-gray-700 capitalize">
                                    {item.method === 'wechat' && '微信支付 (WeChat)'}
                                    {item.method === 'alipay' && '支付宝 (Alipay)'}
                                    {item.method === 'bank' && '银行转账 (Bank)'}
                                    {item.method === 'cash' && '现金 (Cash)'}
                                    {item.method === 'other' && '其他方式 (Other)'}
                                    {!['wechat', 'alipay', 'bank', 'cash', 'other'].includes(item.method) && item.method}
                                  </span>
                                  <span className="text-gray-500">
                                    {fmtMoney(item.amount, { digits: 0 })} ({item.count} 笔，{fmtPct(item.percentage)})
                                  </span>
                                </div>
                                <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-primary-500 rounded-full transition-all duration-300"
                                    style={{ width: `${Math.min(100, Math.max(2, item.percentage))}%` }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="py-6 text-center text-xs text-gray-500">期间暂无现金收款记录</div>
                        )}

                        {/* Gift 赠送单列说明 (D3) */}
                        <div className="p-3 bg-purple-50/70 border border-purple-100 rounded-lg text-xs text-purple-800 flex items-start gap-2.5">
                          <Info className="w-4 h-4 text-purple-600 shrink-0 mt-0.5" />
                          <div>
                            <div className="font-semibold">赠送课时：{giftSummaryText(finSummary.recharge?.gift)}</div>
                            <p className="mt-0.5 text-purple-700">
                              {giftChannelText(finSummary.recharge?.gift)}
                            </p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    {/* 右侧：课时调整与退款估算看板 (D5) ＋ 机构结算应收 */}
                    <Card>
                      <CardHeader className="pb-3 border-b border-gray-100">
                        <div className="flex items-center justify-between">
                          <h3 className="font-bold text-gray-800 text-sm flex items-center gap-2">
                            <Clock className="w-4 h-4 text-warning-500" />
                            课时调整与退款核算（D5 发生期）
                          </h3>
                          <Badge variant="warning" className="text-[10px]">估算</Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="p-5 space-y-4">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="p-3.5 bg-red-50/70 border border-red-100 rounded-lg">
                            <div className="text-xs text-red-600 font-medium">负向课时调整 (退款估算)</div>
                            <div className="text-lg font-bold text-red-700 mt-1">
                              -{finSummary.hour_adjustments?.negative_hours || 0} 课时
                            </div>
                            <div className="text-xs text-red-700 mt-1">
                              估算金额: {fmtMoney(finSummary.hour_adjustments?.negative_estimated_amount, { digits: 0 })}
                            </div>
                            <div className="text-[11px] text-gray-500 mt-0.5">
                              共 {finSummary.hour_adjustments?.negative_count || 0} 笔调减
                            </div>
                          </div>

                          <div className="p-3.5 bg-emerald-50/70 border border-emerald-100 rounded-lg">
                            <div className="text-xs text-emerald-600 font-medium">正向课时调整 (手工/补偿)</div>
                            <div className="text-lg font-bold text-emerald-700 mt-1">
                              +{finSummary.hour_adjustments?.positive_hours || 0} 课时
                            </div>
                            <div className="text-xs text-emerald-700 mt-1">
                              共 {finSummary.hour_adjustments?.positive_count || 0} 笔调增
                            </div>
                          </div>
                        </div>

                        {/* 规范原文注脚 (D5) */}
                        {finSummary.hour_adjustments?.note && (
                          <div className="p-3 bg-gray-50 border border-gray-200 rounded-lg text-[11px] text-gray-600 space-y-1">
                            <div className="font-semibold text-gray-700">退款口径规范声明：</div>
                            <p className="italic text-gray-600">
                              &ldquo;{finSummary.hour_adjustments.note}&rdquo;
                            </p>
                          </div>
                        )}

                        {/* 机构应收小计 */}
                        <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-xs text-gray-600">
                          <span>期间机构结算单应收合计:</span>
                          <span className="font-bold text-gray-800">
                            {fmtMoney(finSummary.org_settlements?.amount_due_cny, { digits: 0 })} ({finSummary.org_settlements?.count || 0} 张结算单)
                          </span>
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  {/* 第三行：财务月度趋势对比 (原生平滑 SVG 曲线图与月度明细) */}
                  <Card className="shadow-sm">
                    <CardHeader className="pb-3 border-b border-gray-100">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div>
                          <h3 className="font-bold text-gray-800 text-sm flex items-center gap-2">
                            <BarChart2 className="w-4 h-4 text-primary-500" />
                            财务月度经营趋势（充值、消课收入、教师成本、毛利）
                          </h3>
                          <p className="text-xs text-gray-500 mt-0.5">
                            按业务发生月份归集四线指标序列，纯原生平滑曲线可视化
                            {trendPeriodLabel && <>；趋势期间 {trendPeriodLabel}</>}
                            {trendKpiMismatch && <span className="text-amber-800 font-medium">，与上方 KPI 期间（{fromDate} 至 {toDate}）不一致，勿直接对比合计</span>}
                            {trendMissingCount > 0 && <span>；{trendMissingCount} 个月无数据，曲线断线不补零</span>}
                          </p>
                        </div>
                        
                        <div className="flex flex-wrap items-center gap-4">
                          {/* 时间跨度快捷切换 */}
                          <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-xs font-medium text-gray-600">
                            <button
                              type="button"
                              onClick={() => handleTrendScopeChange('6m')} aria-pressed={trendScope === '6m'}
                              className={`px-2.5 py-1 rounded-md transition-all ${
                                trendScope === '6m' ? 'bg-white text-gray-900 font-bold shadow-sm' : 'hover:text-gray-900'
                              }`}
                            >
                              近 6 个月
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTrendScopeChange('12m')} aria-pressed={trendScope === '12m'}
                              className={`px-2.5 py-1 rounded-md transition-all ${
                                trendScope === '12m' ? 'bg-white text-gray-900 font-bold shadow-sm' : 'hover:text-gray-900'
                              }`}
                            >
                              近 12 个月
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTrendScopeChange('sync')} aria-pressed={trendScope === 'sync'}
                              className={`px-2.5 py-1 rounded-md transition-all ${
                                trendScope === 'sync' ? 'bg-white text-gray-900 font-bold shadow-sm' : 'hover:text-gray-900'
                              }`}
                            >
                              跟随时间筛选
                            </button>
                          </div>

                          {/* 四线图例 */}
                          <div className="flex items-center gap-3 text-xs">
                            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-emerald-500 rounded-full inline-block"></span>充值现金</span>
                            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-blue-500 rounded-full inline-block"></span>消课收入估算</span>
                            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-indigo-500 rounded-full inline-block"></span>教师成本 CNY</span>
                            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-amber-500 rounded-full inline-block"></span>毛利 CNY</span>
                          </div>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="p-5 space-y-5">
                      {finTrendLoading ? (
                        <div className="py-16 text-center text-xs text-gray-500" role="status" aria-live="polite">
                          <div className="w-6 h-6 border-2 border-primary-200 border-t-primary-600 rounded-full animate-spin mx-auto mb-2"></div>
                          加载经营走势数据中...
                        </div>
                      ) : filledTrend.length > 0 ? (
                        <>
                          {trendKpiMismatch && (
                            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2" role="note">
                              趋势期间 {trendPeriodLabel} 与上方 KPI 期间（{fromDate} 至 {toDate}）不一致，勿直接对比合计
                              {trendMissingCount > 0 ? `；其中 ${trendMissingCount} 个月无数据，曲线断线不补零` : ''}。
                            </div>
                          )}
                          {/* ── 原生 SVG 四线平滑经营趋势曲线图（包3：缺月 null 断线，connectNulls=false 等价实现） ── */}
                          {(() => {
                            const N = filledTrend.length;
                            const padL = 60;
                            const padR = 30;
                            const padT = 25;
                            const padB = 35;
                            const W = 840;
                            const H = 240;
                            const graphW = W - padL - padR;
                            const graphH = H - padT - padB;

                            const allVals = filledTrend.flatMap(t => [
                              t.recharge_cny,
                              t.consumption_revenue_cny,
                              t.fx_missing ? null : t.teacher_cost_cny,
                              t.fx_missing ? null : t.gross_profit_cny
                            ]).filter(v => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
                            const rawMax = Math.max(...allVals, 100);
                            const rawMin = Math.min(...allVals, 0);
                            const maxVal = Math.max(500, Math.ceil(rawMax * 1.15 / 500) * 500);
                            const minVal = Math.min(0, Math.floor(rawMin / 500) * 500);
                            const range = maxVal - minVal || 1;

                            const getX = (idx) => (N === 1 ? padL + graphW / 2 : padL + (idx / (N - 1)) * graphW);
                            const getY = (val) => padT + graphH - ((val - minVal) / range) * graphH;
                            const zeroY = getY(0);

                            // null 不画 0：点位 val=null，曲线按连续非空段分段绘制（断线）
                            const mkPts = (getVal) => filledTrend.map((t, idx) => {
                              const v = getVal(t);
                              const val = (v === null || v === undefined || Number.isNaN(Number(v))) ? null : Number(v);
                              return { x: getX(idx), y: val === null ? null : getY(val), val };
                            });
                            const segments = (pts) => {
                              const runs = [];
                              let cur = [];
                              for (const pt of pts) {
                                if (pt.val === null) {
                                  if (cur.length > 0) runs.push(cur);
                                  cur = [];
                                } else {
                                  cur.push(pt);
                                }
                              }
                              if (cur.length > 0) runs.push(cur);
                              return runs;
                            };
                            const ptsRecharge = mkPts(t => t.recharge_cny);
                            const ptsConsumption = mkPts(t => t.consumption_revenue_cny);
                            const ptsCost = mkPts(t => (t.fx_missing ? null : t.teacher_cost_cny));
                            const ptsProfit = mkPts(t => (t.fx_missing ? null : t.gross_profit_cny));
                            const series = [
                              { pts: ptsRecharge, stroke: '#10b981', width: 2.5, r: 3.5, rHover: 6, area: 'url(#gradRecharge)' },
                              { pts: ptsConsumption, stroke: '#3b82f6', width: 2.5, r: 3.5, rHover: 6, area: 'url(#gradConsumption)' },
                              { pts: ptsCost, stroke: '#6366f1', width: 2, r: 3, rHover: 5, dash: '5 3' },
                              { pts: ptsProfit, stroke: '#f59e0b', width: 2.5, r: 3.5, rHover: 6 },
                            ];

                            const yTicks = [0, 0.25, 0.5, 0.75, 1].map(r => minVal + r * range);
                            const hoveredItem = hoveredTrendIdx !== null ? filledTrend[hoveredTrendIdx] : null;
                            const trendVal = (v) => (hoveredItem?.__missing || v === null || v === undefined)
                              ? '无数据' : fmtMoney(v, { digits: 0 });

                            return (
                              <div
                                className="relative bg-white rounded-xl border border-gray-100 p-2 sm:p-4 shadow-sm"
                                role="img"
                                aria-label={`财务月度经营趋势图，趋势期间 ${trendPeriodLabel}，共 ${N} 个月${trendMissingCount > 0 ? `，其中 ${trendMissingCount} 个月无数据、曲线断线不补零` : ''}；四条曲线为充值现金、消课收入估算、教师成本与毛利，逐月数值见下方月度卡片。`}
                              >
                                <div className="w-full overflow-x-auto">
                                  <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-56 sm:h-64 overflow-visible select-none" aria-hidden="true">
                                    <defs>
                                      <linearGradient id="gradRecharge" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor="#10b981" stopOpacity="0.18" />
                                        <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
                                      </linearGradient>
                                      <linearGradient id="gradConsumption" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.14" />
                                        <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.0" />
                                      </linearGradient>
                                    </defs>

                                    {/* 水平网格线与 Y 轴刻度 */}
                                    {yTicks.map((tickVal, idx) => {
                                      const y = getY(tickVal);
                                      return (
                                        <g key={idx}>
                                          <line
                                            x1={padL}
                                            x2={W - padR}
                                            y1={y}
                                            y2={y}
                                            stroke="#f1f5f9"
                                            strokeWidth="1"
                                            strokeDasharray={tickVal === 0 ? '0' : '4 4'}
                                          />
                                          <text
                                            x={padL - 8}
                                            y={y + 3.5}
                                            textAnchor="end"
                                            fontSize="10"
                                            fill="#64748b"
                                            className="font-mono"
                                          >
                                            {fmtMoney(Math.round(tickVal), { digits: 0 })}
                                          </text>
                                        </g>
                                      );
                                    })}

                                    {/* 零刻度基准线 */}
                                    {minVal < 0 && (
                                      <line x1={padL} x2={W - padR} y1={zeroY} y2={zeroY} stroke="#cbd5e1" strokeWidth="1.5" />
                                    )}

                                    {/* X 轴刻度线与月份文字 */}
                                    {filledTrend.map((t, idx) => {
                                      const x = getX(idx);
                                      return (
                                        <g key={t.month}>
                                          <line x1={x} x2={x} y1={padT + graphH} y2={padT + graphH + 5} stroke="#cbd5e1" />
                                          <text
                                            x={x}
                                            y={padT + graphH + 20}
                                            textAnchor="middle"
                                            fontSize="11"
                                            fill={hoveredTrendIdx === idx ? '#0f172a' : '#64748b'}
                                            fontWeight={hoveredTrendIdx === idx ? 'bold' : 'normal'}
                                          >
                                            {t.month}
                                          </text>
                                        </g>
                                      );
                                    })}

                                    {/* 面积渐变阴影与四线曲线：逐连续段绘制，null 处断线 */}
                                    {series.map((line, li) => (
                                      <g key={`series-${li}`}>
                                        {line.area && segments(line.pts).filter(run => run.length > 1).map((run, ri) => (
                                          <path key={`area-${ri}`} d={getSmoothAreaPath(run, zeroY)} fill={line.area} />
                                        ))}
                                        {segments(line.pts).filter(run => run.length > 1).map((run, ri) => (
                                          <path
                                            key={`line-${ri}`}
                                            d={getSmoothCurvePath(run)}
                                            fill="none"
                                            stroke={line.stroke}
                                            strokeWidth={line.width}
                                            strokeLinecap="round"
                                            strokeDasharray={line.dash}
                                          />
                                        ))}
                                      </g>
                                    ))}

                                    {/* 悬停竖线 */}
                                    {hoveredTrendIdx !== null && (
                                      <line
                                        x1={getX(hoveredTrendIdx)}
                                        x2={getX(hoveredTrendIdx)}
                                        y1={padT}
                                        y2={padT + graphH}
                                        stroke="#94a3b8"
                                        strokeWidth="1.5"
                                        strokeDasharray="3 3"
                                      />
                                    )}

                                    {/* 点标记（null 不画点） */}
                                    {series.map((line, li) => line.pts.map((pt, idx) => pt.val !== null && (
                                      <circle
                                        key={`pt-${li}-${idx}`}
                                        cx={pt.x}
                                        cy={pt.y}
                                        r={hoveredTrendIdx === idx ? line.rHover : line.r}
                                        fill="white"
                                        stroke={line.stroke}
                                        strokeWidth="2"
                                        className="transition-all"
                                      />
                                    )))}

                                    {/* 鼠标感应交互矩形 */}
                                    {filledTrend.map((t, idx) => {
                                      const x = getX(idx);
                                      const stepW = N > 1 ? graphW / (N - 1) : graphW;
                                      return (
                                        <rect
                                          key={`hit-${t.month}`}
                                          x={x - stepW / 2}
                                          y={0}
                                          width={stepW}
                                          height={H}
                                          fill="transparent"
                                          className="cursor-pointer"
                                          onMouseEnter={() => setHoveredTrendIdx(idx)}
                                          onMouseLeave={() => setHoveredTrendIdx(null)}
                                        />
                                      );
                                    })}
                                  </svg>
                                </div>

                                {/* 悬停 Tooltip 浮窗（null 显「无数据」） */}
                                {hoveredItem && (
                                  <div
                                    className="pointer-events-none absolute z-20 bg-slate-900/90 text-white rounded-xl px-3 py-2 text-xs shadow-xl backdrop-blur-sm border border-slate-700 space-y-1 transition-all"
                                    style={{
                                      left: `${Math.min(85, Math.max(15, (getX(hoveredTrendIdx) / W) * 100))}%`,
                                      top: '12px',
                                      transform: 'translateX(-50%)'
                                    }}
                                  >
                                    <div className="font-bold border-b border-slate-700 pb-1 text-slate-200 flex items-center justify-between gap-4">
                                      <span>{hoveredItem.month}</span>
                                      <span className="text-[10px] text-slate-300">汇率: {hoveredItem.__missing ? '无数据' : (hoveredItem.rate || '未设')}</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 pt-0.5">
                                      <span className="text-emerald-300">充值: {trendVal(hoveredItem.recharge_cny)}</span>
                                      <span className="text-blue-300">消课: {trendVal(hoveredItem.consumption_revenue_cny)}</span>
                                      <span className="text-indigo-200">
                                        成本: {!hoveredItem.__missing && hoveredItem.fx_missing ? '未折算' : trendVal(hoveredItem.teacher_cost_cny)}
                                      </span>
                                      <span className="text-amber-300 font-bold">
                                        毛利: {!hoveredItem.__missing && hoveredItem.fx_missing ? '未核算' : trendVal(hoveredItem.gross_profit_cny)}
                                      </span>
                                    </div>
                                  </div>
                                )}

                                {/* 单月提示 */}
                                {N === 1 && (
                                  <div className="mt-2 text-center text-xs text-gray-600 bg-amber-50/70 border border-amber-200/60 rounded-lg py-1.5 px-3">
                                    💡 当前选择仅包含 <b>{filledTrend[0].month}</b> 单月数据点。您可以点击右上角<b>【近 6 个月】</b>或<b>【近 12 个月】</b>切换至多月连续经营走势曲线。
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                          {/* 月度卡片列表（缺月显无数据） */}
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                            {filledTrend.map((t, idx) => (
                              <div
                                key={t.month}
                                onMouseEnter={() => setHoveredTrendIdx(idx)}
                                onMouseLeave={() => setHoveredTrendIdx(null)}
                                className={`p-3 rounded-xl border transition-all cursor-pointer ${
                                  hoveredTrendIdx === idx
                                    ? 'bg-primary-50/50 border-primary-300 shadow-sm ring-1 ring-primary-200'
                                    : 'bg-gray-50/70 border-gray-200 hover:border-gray-300'
                                }`}
                              >
                                <div className="flex items-center justify-between font-semibold text-xs text-gray-800 border-b border-gray-200 pb-1.5">
                                  <span>{t.month}</span>
                                  {t.__missing ? (
                                    <Badge variant="secondary" className="text-[9px] px-1 py-0">无数据</Badge>
                                  ) : t.fx_missing ? (
                                    <Badge variant="warning" className="text-[9px] px-1 py-0">无汇率</Badge>
                                  ) : (
                                    <span className="text-[10px] text-gray-500">r: {t.rate}</span>
                                  )}
                                </div>
                                <div className="space-y-1 text-xs pt-1">
                                  <div className="flex justify-between text-emerald-700">
                                    <span>充值:</span>
                                    <span className="font-medium">{t.__missing || t.recharge_cny == null ? '无数据' : fmtMoney(t.recharge_cny, { digits: 0 })}</span>
                                  </div>
                                  <div className="flex justify-between text-blue-700">
                                    <span>消课估算:</span>
                                    <span className="font-medium">{t.__missing || t.consumption_revenue_cny == null ? '无数据' : fmtMoney(t.consumption_revenue_cny, { digits: 0 })}</span>
                                  </div>
                                  <div className="flex justify-between text-indigo-700">
                                    <span>教师成本:</span>
                                    <span className="font-medium">
                                      {t.__missing || t.teacher_cost_cny == null ? (t.fx_missing ? '未折算' : '无数据') : fmtMoney(t.teacher_cost_cny, { digits: 0 })}
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-amber-800 pt-1 border-t border-gray-200 font-bold">
                                    <span>毛利:</span>
                                    <span>
                                      {t.__missing || t.gross_profit_cny == null ? (t.fx_missing ? '未核算' : '无数据') : fmtMoney(t.gross_profit_cny, { digits: 0 })}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </>
                      ) : (
                        <div className="py-8 text-center text-xs text-gray-500">所选时间范围内暂无趋势记录</div>
                      )}
                    </CardContent>
                  </Card>

                  {/* 第四行：参考汇率维护小节 (仅超管) */}
                  <Card>
                    <CardHeader className="pb-3 border-b border-gray-100 flex flex-row items-center justify-between">
                      <div>
                        <h3 className="font-bold text-gray-800 text-sm flex items-center gap-2">
                          <Coins className="w-4 h-4 text-primary-500" />
                          PHP→CNY 月度参考汇率维护（D4 汇率库）
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">
                          供教师比索课酬折算人民币及毛利分析使用。每月锁定人工录入，若无记录则自动回退至上一记录月。
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button size="sm" variant="outline" onClick={() => fetchFxRates()} aria-label="刷新汇率列表" className="flex items-center gap-1.5 text-xs py-1.5">
                          <RefreshCw className="w-3.5 h-3.5" /> 刷新
                        </Button>
                        <Button size="sm" onClick={() => handleOpenFxModal()} className="flex items-center gap-1.5 text-xs py-1.5">
                          <Plus className="w-3.5 h-3.5" /> 录入汇率
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="p-0">
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-gray-50/80 text-gray-500 uppercase tracking-wider border-b border-gray-100">
                            <tr>
                              <th className="py-3 px-4">月份 (YYYY-MM)</th>
                              <th className="py-3 px-4">汇率乘数 (1 PHP = ? CNY)</th>
                              <th className="py-3 px-4">数据来源</th>
                              <th className="py-3 px-4">维护人</th>
                              <th className="py-3 px-4">最后更新时间</th>
                              <th className="py-3 px-4 text-right">操作</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 text-gray-700">
                            {fxRates?.length > 0 ? (
                              (() => {
                                const fxPageSize = 6;
                                const fxTotalPages = Math.ceil(fxRates.length / fxPageSize) || 1;
                                const curFxPage = Math.min(Math.max(1, fxPage), fxTotalPages);
                                const fxStartIdx = (curFxPage - 1) * fxPageSize;
                                const fxEndIdx = Math.min(fxStartIdx + fxPageSize, fxRates.length);
                                const paginatedFxRates = fxRates.slice(fxStartIdx, fxEndIdx);

                                return paginatedFxRates.map((fx) => (
                                  <tr key={fx.month} className="hover:bg-gray-50/50 transition-colors">
                                    <td className="py-3 px-4 font-bold text-gray-900">{fx.month}</td>
                                    <td className="py-3 px-4 font-mono font-semibold text-primary-700">
                                      {fx.rate}
                                    </td>
                                    <td className="py-3 px-4 text-gray-500">{fx.source || '—'}</td>
                                    <td className="py-3 px-4 text-gray-500">{fx.updated_by || 'system'}</td>
                                    <td className="py-3 px-4 text-gray-500">{fx.updated_at}</td>
                                    <td className="py-3 px-4 text-right">
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => handleOpenFxModal(fx)} aria-label={`编辑 ${fx.month} 汇率`}
                                        className="text-primary-600 hover:text-primary-700 h-7 px-2 text-xs"
                                      >
                                        <Edit2 className="w-3 h-3 mr-1" /> 编辑
                                      </Button>
                                    </td>
                                  </tr>
                                ));
                              })()
                            ) : (
                              <tr>
                                <td colSpan="6" className="py-8 text-center text-gray-500">
                                  暂无月度参考汇率记录，请点击上方「录入汇率」新增
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>

                      {/* 📄 分页控制 (每页 6 项) */}
                      {fxRates?.length > 6 && (() => {
                        const fxPageSize = 6;
                        const fxTotalPages = Math.ceil(fxRates.length / fxPageSize) || 1;
                        const curFxPage = Math.min(Math.max(1, fxPage), fxTotalPages);
                        const fxStartIdx = (curFxPage - 1) * fxPageSize;
                        const fxEndIdx = Math.min(fxStartIdx + fxPageSize, fxRates.length);

                        return (
                          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 bg-gray-50/50 border-t border-gray-100 text-xs">
                            <div className="text-gray-500">
                              显示第 <span className="font-semibold text-gray-700">{fxStartIdx + 1}</span> - <span className="font-semibold text-gray-700">{fxEndIdx}</span> 项，共 <span className="font-semibold text-gray-700">{fxRates.length}</span> 项汇率记录（每页 6 项）
                            </div>
                            <div className="flex items-center gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setFxPage(p => Math.max(1, p - 1))}
                                disabled={curFxPage <= 1}
                                className="h-7 px-2.5 text-xs text-gray-600 border-gray-200 hover:bg-white disabled:opacity-40"
                              >
                                <ChevronLeft className="w-3.5 h-3.5 mr-1" /> 上一页
                              </Button>
                              <span className="px-2 text-xs font-semibold text-gray-600 min-w-[70px] text-center">
                                第 {curFxPage} / {fxTotalPages} 页
                              </span>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setFxPage(p => Math.min(fxTotalPages, p + 1))}
                                disabled={curFxPage >= fxTotalPages}
                                className="h-7 px-2.5 text-xs text-gray-600 border-gray-200 hover:bg-white disabled:opacity-40"
                              >
                                下一页 <ChevronRight className="w-3.5 h-3.5 ml-1" />
                              </Button>
                            </div>
                          </div>
                        );
                      })()}
                    </CardContent>
                  </Card>
                </>
              )}

              {/* ──────── 机构管理员专属视图 (org) ──────── */}
              {isOrg && (
                <div className="space-y-6">
                  <div className="p-4 bg-primary-50 border border-primary-200 rounded-xl flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-primary-900 text-sm">机构财务结算大盘</h3>
                      <p className="text-xs text-primary-700 mt-0.5">本机构应收账款、已付金额及机构课时包采购消耗概况</p>
                    </div>
                    <Badge variant="primary">机构端专享</Badge>
                  </div>

                  {/* 机构 5 核心指标卡 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                    <Card>
                      <CardContent className="p-5">
                        <div className="text-xs font-semibold text-gray-500 uppercase">机构应收账款合计</div>
                        <div className="text-2xl font-bold text-gray-900 mt-2">
                          {fmtMoney(finSummary.org_settlements?.amount_due_cny, { digits: 0 })}
                        </div>
                        <div className="text-xs text-gray-500 mt-1">
                          共 {finSummary.org_settlements?.count || 0} 张结算单
                        </div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardContent className="p-5">
                        <div className="text-xs font-semibold text-gray-500 uppercase">已结款金额</div>
                        <div className="text-2xl font-bold text-emerald-600 mt-2">
                          {fmtMoney(finSummary.org_settlements?.paid_amount_cny, { digits: 0 })}
                        </div>
                        <div className="text-xs text-emerald-700 mt-1">已确认入账</div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardContent className="p-5">
                        <div className="text-xs font-semibold text-gray-500 uppercase flex items-center gap-1.5">已出单待收 <SnapshotBadge /></div>
                        <div className="text-2xl font-bold text-warning-600 mt-2">
                          {fmtMoney(finSummary.receivables?.billed ?? finSummary.receivables?.org_settlements, { digits: 0 })}
                        </div>
                        <div className="text-xs text-warning-700 mt-1">待核对/未结清</div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardContent className="p-5">
                        <div className="text-xs font-semibold text-gray-500 uppercase flex items-center gap-1.5">机构课时包剩余 <SnapshotBadge /></div>
                        <div className="text-2xl font-bold text-blue-600 mt-2">
                          {finSummary.org_packages?.remaining_hours || 0} 课时
                        </div>
                        <div className="text-xs text-gray-500 mt-1">
                          已消耗 {finSummary.org_packages?.used_hours || 0} / 总 {finSummary.org_packages?.total_hours || 0}h
                        </div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardContent className="p-5">
                        <div className="text-xs font-semibold text-gray-500 uppercase">课时包未付清金额</div>
                        <div className="text-2xl font-bold text-gray-800 mt-2">
                          {fmtMoney(finSummary.org_packages?.unpaid_amount_cny, { digits: 0 })}
                        </div>
                        <div className="text-xs text-gray-500 mt-1">
                          共 {finSummary.org_packages?.packages_count || 0} 个采购课时包
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  {finSummary.receivables && (
                    <Card>
                      <CardContent className="p-5 space-y-2">
                        <div className="text-xs font-semibold text-gray-500 flex items-center gap-1.5">待收（三列披露）<SnapshotBadge /></div>
                        <ReceivablesThreeColumns receivables={finSummary.receivables} />
                      </CardContent>
                    </Card>
                  )}

                  {filledTrend.length > 0 && (
                    <Card>
                      <CardHeader className="pb-3 border-b border-gray-100">
                        <h3 className="font-bold text-gray-800 text-sm">月度趋势（充值 / 消课估算）</h3>
                        <p className="text-xs text-gray-500 mt-0.5">
                          趋势期间 {trendPeriodLabel}
                          {trendKpiMismatch && <span className="text-amber-800 font-medium">，与上方 KPI 期间（{fromDate} 至 {toDate}）不一致，勿直接对比合计</span>}
                          ；教师成本与毛利机构端不展示
                        </p>
                      </CardHeader>
                      <CardContent className="p-5">
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                          {filledTrend.map((t) => (
                            <div key={t.month} className="p-3 rounded-xl border bg-gray-50/70 border-gray-200">
                              <div className="flex items-center justify-between font-semibold text-xs text-gray-800 border-b border-gray-200 pb-1.5">
                                <span>{t.month}</span>
                                {t.__missing && <Badge variant="secondary" className="text-[9px] px-1 py-0">无数据</Badge>}
                              </div>
                              <div className="space-y-1 text-xs pt-1">
                                <div className="flex justify-between text-emerald-700">
                                  <span>充值:</span>
                                  <span className="font-medium">{t.__missing || t.recharge_cny == null ? '无数据' : fmtMoney(t.recharge_cny, { digits: 0 })}</span>
                                </div>
                                <div className="flex justify-between text-blue-700">
                                  <span>消课估算:</span>
                                  <span className="font-medium">{t.__missing || t.consumption_revenue_cny == null ? '无数据' : fmtMoney(t.consumption_revenue_cny, { digits: 0 })}</span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  )}

                  {/* 机构结算单明细 */}
                  <Card>
                    <CardHeader className="pb-3 border-b border-gray-100">
                      <h3 className="font-bold text-gray-800 text-sm">本机构周期结算单列表</h3>
                    </CardHeader>
                    <CardContent className="p-0">
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-gray-50 text-gray-500">
                            <tr>
                              <th className="py-3 px-4">单号</th>
                              <th className="py-3 px-4">周期 (起止日期)</th>
                              <th className="py-3 px-4 text-center">完课节数</th>
                              <th className="py-3 px-4 text-center">消耗课时</th>
                              <th className="py-3 px-4 text-right">应收金额 (CNY)</th>
                              <th className="py-3 px-4 text-right">已付金额 (CNY)</th>
                              <th className="py-3 px-4 text-center">结算状态</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 text-gray-700">
                            {finSummary.org_settlements?.items?.length > 0 ? (
                              finSummary.org_settlements.items.map((it) => (
                                <tr key={it.id} className="hover:bg-gray-50/50">
                                  <td className="py-3 px-4 font-medium">#{it.id}</td>
                                  <td className="py-3 px-4">{it.period_start} ~ {it.period_end}</td>
                                  <td className="py-3 px-4 text-center">{it.total_classes}</td>
                                  <td className="py-3 px-4 text-center">{it.total_hours}h</td>
                                  <td className="py-3 px-4 text-right font-bold">{fmtMoney(it.amount_due_cny, { digits: 0 })}</td>
                                  <td className="py-3 px-4 text-right text-emerald-600">{fmtMoney(it.paid_amount_cny, { digits: 0 })}</td>
                                  <td className="py-3 px-4 text-center">
                                    <Badge variant={it.status === 'paid' ? 'success' : 'warning'}>
                                      {it.status === 'paid' ? '已结清' : '待确认/未结'}
                                    </Badge>
                                  </td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td colSpan="7" className="py-8 text-center text-gray-500">
                                  期间暂无结算单
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              )}

              {/* 财务数据口径全站人话版注脚 (D2-D5) */}
              <div className="p-4 bg-gray-50/80 border border-gray-200 rounded-xl text-xs text-gray-600 space-y-1.5">
                <div className="font-semibold text-gray-700 flex items-center gap-1.5">
                  <Info className="w-4 h-4 text-primary-500" />
                  数据报表中心财务经营口径规范（D2–D5 说明）：
                </div>
                <p>
                  1. <strong>消课收入</strong>：按学员级单价核算——个人轨单价 = 该学员累计实付 ÷ 累计课时，机构轨按机构结算单价；严禁用全站均价顶替。期间消课收入按完课课时（已含 25 分钟 0.66 系数）乘对应单价汇总；无单价课时进 unpriced_hours 单列，收入记 0。
                </p>
                <p>
                  2. <strong>赠送课时</strong>：当期真统计（赠送单 + 手工赠送两渠道分列、不双计）；赠送不计现金收入、课时计入分母摊薄学员级单价。
                </p>
                <p>
                  3. <strong>教师课酬与汇率（D4）</strong>：外教薪资原始币种为菲律宾比索（PHP），按结算期末月锁定汇率折算；无该月汇率时回退至最近历史月，缺失汇率时成本与毛利显示「汇率未设置」，严禁以 0 填充。
                </p>
                <p>
                  4. <strong>退款估算</strong>：系统未设退款金额字段，按当期负向课时调整（adjust）乘学员级单价估算发生期冲减金额。
                </p>
                <p>
                  5. <strong>课时负债</strong>：剩余课时乘学员级单价估算；机构未付清课时包单独核算，不并入直营负债。待收按已出单待收 / 未出单应收估算 / 历史包未付三列披露；未出单含未定价课时时合计置空并单列未定价课时。
                </p>
              </div>
            </>
          )}

          {/* 汇率录入/编辑 Modal (仅超管) */}
          {fxModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                  <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
                    <Coins className="w-5 h-5 text-primary-500" />
                    维护 PHP→CNY 月度参考汇率
                  </h3>
                  <button
                    type="button" aria-label="关闭汇率维护"
                    onClick={() => setFxModalOpen(false)}
                    className="text-gray-500 hover:text-gray-600 p-1 rounded-lg"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleSaveFxRate} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      目标月份 (YYYY-MM) *
                    </label>
                    <input
                      type="text"
                      pattern="^\d{4}-\d{2}$"
                      required
                      value={fxForm.month}
                      onChange={(e) => setFxForm({ ...fxForm, month: e.target.value })}
                      placeholder="2026-10"
                      className="w-full text-xs px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 font-mono"
                    />
                    <p className="text-[11px] text-gray-500 mt-1">以教师结算单 period_end 所在月为准</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      汇率乘数 (1 PHP = ? CNY) *
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      required
                      value={fxForm.rate}
                      onChange={(e) => setFxForm({ ...fxForm, rate: e.target.value })}
                      placeholder="0.1240"
                      className="w-full text-xs px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 font-mono"
                    />
                    <p className="text-[11px] text-gray-500 mt-1">例如 0.1240，表示 100 菲律宾比索折合 12.4 元人民币</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      数据来源说明
                    </label>
                    <input
                      type="text"
                      value={fxForm.source}
                      onChange={(e) => setFxForm({ ...fxForm, source: e.target.value })}
                      placeholder="如 Wise 实际汇款 / XE 市场参考"
                      className="w-full text-xs px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                  </div>

                  <div className="pt-3 border-t border-gray-100 flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setFxModalOpen(false)}
                      disabled={fxSubmitting}
                    >
                      取消
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={fxSubmitting}
                      className="flex items-center gap-1.5"
                    >
                      {fxSubmitting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
                      保存汇率
                    </Button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </ReportFinancialGate>
        </div>
      )}

      {/* ─── 阶段 A：学习分析核心内容 ─── */}
      {activeTab === 'learning' && (
        <div className="space-y-6" role="tabpanel" aria-label="学习分析">
          {summaryError ? (
            <Card className="border-danger-200 bg-danger-50">
              <CardContent className="p-4 text-sm text-danger-700 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                  <span>学习分析加载失败：{summaryError}（不展示假 0）</span>
                </div>
                <Button size="sm" variant="outline" onClick={fetchSummary} aria-label="重试加载学习分析">重试</Button>
              </CardContent>
            </Card>
          ) : (
          <>
          {/* 1. 核心 KPI 卡片组 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 卡片 1: 在读活跃学员 & 课时负债总量 */}
            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">在读学员总量</span>
                  <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                    <Users className="w-4 h-4" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-gray-900">
                  {summaryLoading ? '...' : summary?.hour_health?.total_active_students || 0}
                  <span className="text-xs font-normal text-gray-500 ml-1.5">人</span>
                </div>
                <div className="mt-2 text-xs text-gray-500 flex items-center justify-between">
                  <span>剩余总课时:</span>
                  <span className="font-semibold text-gray-700">
                    {summaryLoading ? '...' : summary?.hour_health?.total_remaining_hours || 0} 节 <SnapshotBadge />
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* 卡片 2: 流失预警人数 */}
            <Card className="hover:shadow-md transition-shadow border-l-4 border-l-danger-500">
              <CardContent className="p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-danger-700 uppercase tracking-wider">流失预警学员</span>
                  <div className="p-2 bg-danger-50 text-danger-600 rounded-lg">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-danger-600">
                  {summaryLoading ? '...' : summary?.risk_summary?.total_risk_students || 0}
                  <span className="text-xs font-normal text-gray-500 ml-1.5">人</span>
                </div>
                <div className="mt-2 text-xs text-danger-600 flex items-center justify-between">
                  <span>高危(命中≥2项):</span>
                  <span className="font-bold">
                    {summaryLoading ? '...' : summary?.risk_summary?.high_risk_count || 0} 人
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* 卡片 3: 五维评分覆盖率 & 均值 */}
            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">五维评分均值</span>
                  <div className="p-2 bg-amber-50 text-amber-600 rounded-lg">
                    <Award className="w-4 h-4" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-gray-900 flex items-baseline gap-2">
                  <span>
                    {summaryLoading ? '...' : (summary?.competency_scores?.period?.dimensions?.overall ?? '--')}
                  </span>
                  <span className="text-xs text-gray-500 font-normal">/ 5.0 分</span>
                </div>
                <div className="mt-2 text-xs text-gray-500 flex items-center justify-between">
                  <span>本期评分覆盖率:</span>
                  <span className="font-medium text-gray-700">
                    {summaryLoading ? '...' : fmtPct(summary?.competency_scores?.period?.coverage_rate, { ratio: true, digits: 0 })}
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* 卡片 4: 里程碑评估报告发放 */}
            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">里程碑报告发放</span>
                  <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-gray-900">
                  {summaryLoading ? '...' : summary?.milestones?.total || 0}
                  <span className="text-xs font-normal text-gray-500 ml-1.5">份</span>
                </div>
                <div className="mt-2 text-xs text-gray-500 flex items-center justify-between">
                  <span>含 8/30/60/100 节及晋升</span>
                  <span className="text-emerald-600 font-medium">持续统计</span>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* 2. 第一行：课时健康分布 + 学员状态分布 */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* 课时健康分布 (占 2 栏) */}
            <Card className="lg:col-span-2">
              <CardHeader>
                <div>
                  <h3 className="text-base font-bold text-gray-800 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-primary-600" />
                    课时健康分布（剩余课时） <SnapshotBadge />
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    口径：剩余课时 = students.total_hours − used_hours
                  </p>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                {summaryLoading ? (
                  <div className="h-32 flex items-center justify-center text-sm text-gray-500">加载中...</div>
                ) : (
                  <>
                    {/* 轻量可视化：横向堆叠条形 */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-medium text-gray-600">
                        <span>健康度构成比例</span>
                        <span>共 {summary?.hour_health?.total_active_students || 0} 名在读学员</span>
                      </div>
                      <div className="h-4 w-full bg-gray-100 rounded-full overflow-hidden flex">
                        <div
                          style={{ width: `${summary?.hour_health?.critical?.percentage || 0}%` }}
                          className="bg-danger-500 transition-all"
                          title={`紧迫: ${summary?.hour_health?.critical?.count || 0}人 (${fmtPct(summary?.hour_health?.critical?.percentage, { digits: 0 })})`}
                        />
                        <div
                          style={{ width: `${summary?.hour_health?.warning?.percentage || 0}%` }}
                          className="bg-warning-500 transition-all"
                          title={`关注: ${summary?.hour_health?.warning?.count || 0}人 (${fmtPct(summary?.hour_health?.warning?.percentage, { digits: 0 })})`}
                        />
                        <div
                          style={{ width: `${summary?.hour_health?.healthy?.percentage || 0}%` }}
                          className="bg-success-500 transition-all"
                          title={`健康: ${summary?.hour_health?.healthy?.count || 0}人 (${fmtPct(summary?.hour_health?.healthy?.percentage, { digits: 0 })})`}
                        />
                      </div>
                    </div>

                    {/* 三档健康度指标卡 */}
                    <div className="grid grid-cols-3 gap-3">
                      <div className="p-3.5 bg-danger-50/60 rounded-xl border border-danger-100">
                        <div className="text-xs font-medium text-danger-700 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-danger-500" />
                          紧迫 (≤3节)
                        </div>
                        <div className="text-xl font-bold text-danger-800 mt-2">
                          {summary?.hour_health?.critical?.count || 0}
                          <span className="text-xs font-normal text-danger-600 ml-1">人</span>
                        </div>
                        <div className="text-[11px] text-danger-600 mt-0.5">
                          占比 {fmtPct(summary?.hour_health?.critical?.percentage, { digits: 0 })}
                        </div>
                      </div>

                      <div className="p-3.5 bg-warning-50/60 rounded-xl border border-warning-100">
                        <div className="text-xs font-medium text-warning-700 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-warning-500" />
                          关注 (4–8节)
                        </div>
                        <div className="text-xl font-bold text-warning-800 mt-2">
                          {summary?.hour_health?.warning?.count || 0}
                          <span className="text-xs font-normal text-warning-600 ml-1">人</span>
                        </div>
                        <div className="text-[11px] text-warning-600 mt-0.5">
                          占比 {fmtPct(summary?.hour_health?.warning?.percentage, { digits: 0 })}
                        </div>
                      </div>

                      <div className="p-3.5 bg-success-50/60 rounded-xl border border-success-100">
                        <div className="text-xs font-medium text-success-700 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-success-500" />
                          健康 (&gt;8节)
                        </div>
                        <div className="text-xl font-bold text-success-800 mt-2">
                          {summary?.hour_health?.healthy?.count || 0}
                          <span className="text-xs font-normal text-success-600 ml-1">人</span>
                        </div>
                        <div className="text-[11px] text-success-600 mt-0.5">
                          占比 {fmtPct(summary?.hour_health?.healthy?.percentage, { digits: 0 })}
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>

            {/* 学员状态分布 (占 1 栏) */}
            <Card>
              <CardHeader>
                <div>
                  <h3 className="text-base font-bold text-gray-800 flex items-center gap-2">
                    <Users className="w-4 h-4 text-indigo-600" />
                    学员生命周期状态
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">系统全量建档学员分布</p>
                </div>
              </CardHeader>
              <CardContent>
                {summaryLoading ? (
                  <div className="h-32 flex items-center justify-center text-sm text-gray-500">加载中...</div>
                ) : (
                  <div className="space-y-4">
                    {[
                      {
                        key: 'active',
                        label: '在读在约 (active)',
                        count: summary?.status_distribution?.active || 0,
                        color: 'bg-indigo-500',
                        textColor: 'text-indigo-600'
                      },
                      {
                        key: 'inactive',
                        label: '暂时停课 (inactive)',
                        count: summary?.status_distribution?.inactive || 0,
                        color: 'bg-amber-500',
                        textColor: 'text-amber-600'
                      },
                      {
                        key: 'graduated',
                        label: '圆满结业 (graduated)',
                        count: summary?.status_distribution?.graduated || 0,
                        color: 'bg-emerald-500',
                        textColor: 'text-emerald-600'
                      }
                    ].map(st => {
                      const total = summary?.status_distribution?.total || 1;
                      const pct = Math.round((st.count / total) * 100);
                      return (
                        <div key={st.key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-gray-600 font-medium">{st.label}</span>
                            <span className="font-semibold text-gray-800">{st.count} 人 ({fmtPct(pct, { digits: 0 })})</span>
                          </div>
                          <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                            <div
                              style={{ width: `${pct}%` }}
                              className={`h-full rounded-full ${st.color} transition-all`}
                            />
                          </div>
                        </div>
                      );
                    })}

                    <div className="pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>系统建档总学员:</span>
                      <span className="font-bold text-gray-800">{summary?.status_distribution?.total || 0} 人</span>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* 3. 第二行：五维评分均值与覆盖率（含月度趋势） */}
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between w-full gap-2">
                <div>
                  <h3 className="text-base font-bold text-gray-800 flex items-center gap-2">
                    <Award className="w-4 h-4 text-amber-500" />
                    五维核心能力综合评分与覆盖率
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    数据源：classes.fb_score_*（1–5星评分，按已完成课程现算）
                  </p>
                </div>
                {/* 覆盖率提示 */}
                {summary?.competency_scores?.period?.is_low_coverage && (
                  <Badge variant="warning" className="self-start sm:self-auto">
                    ⚠️ 数据积累中 (覆盖率低于30%)
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {summaryLoading ? (
                <div className="h-40 flex items-center justify-center text-sm text-gray-500">加载中...</div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  {/* 左栏：五维分值横向柱形 */}
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between text-xs text-gray-500 pb-1 border-b border-gray-100">
                      <span>核心维度</span>
                      <div className="flex items-center gap-4">
                        <span>完课: {summary?.competency_scores?.period?.total_completed || 0} 节</span>
                        <span>已评分: {summary?.competency_scores?.period?.scored_count || 0} 节</span>
                        <span className="font-semibold text-gray-700">
                          覆盖率: {fmtPct(summary?.competency_scores?.period?.coverage_rate, { ratio: true, digits: 0 })}
                        </span>
                      </div>
                    </div>

                    {[
                      { key: 'phonics', label: '自然拼读 (Phonics)', val: summary?.competency_scores?.period?.dimensions?.phonics, color: 'bg-rose-500' },
                      { key: 'vocab', label: '词汇掌握 (Vocabulary)', val: summary?.competency_scores?.period?.dimensions?.vocab, color: 'bg-amber-500' },
                      { key: 'speaking', label: '口语表达 (Speaking)', val: summary?.competency_scores?.period?.dimensions?.speaking, color: 'bg-emerald-500' },
                      { key: 'listening', label: '听力理解 (Listening)', val: summary?.competency_scores?.period?.dimensions?.listening, color: 'bg-blue-500' },
                      { key: 'engagement', label: '课堂互动 (Engagement)', val: summary?.competency_scores?.period?.dimensions?.engagement, color: 'bg-indigo-500' },
                    ].map(dim => {
                      const score = dim.val || 0;
                      const pct = Math.min(100, (score / 5.0) * 100);
                      return (
                        <div key={dim.key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-gray-700">{dim.label}</span>
                            <span className="font-bold text-gray-900">
                              {dim.val !== null ? `${dim.val} 分` : '暂无数据'}
                            </span>
                          </div>
                          <div className="h-2.5 w-full bg-gray-100 rounded-full overflow-hidden">
                            <div
                              style={{ width: `${pct}%` }}
                              className={`h-full rounded-full ${dim.color} transition-all`}
                            />
                          </div>
                        </div>
                      );
                    })}

                    <div className="p-3 bg-amber-50/60 rounded-xl border border-amber-100 flex items-center justify-between mt-2">
                      <span className="text-xs font-semibold text-amber-800">五维综合均分:</span>
                      <span className="text-lg font-bold text-amber-700">
                        {summary?.competency_scores?.period?.dimensions?.overall ?? '--'} / 5.0
                      </span>
                    </div>
                  </div>

                  {/* 右栏：月度评分趋势对照 (纯 div 条形图画法) */}
                  <div className="space-y-3">
                    <div className="text-xs font-semibold text-gray-600 flex items-center justify-between pb-1 border-b border-gray-100">
                      <span>近几个月趋势（业务日期 classes.date 按月聚合）</span>
                      {(isUnimplemented(summary?.unimplemented, 'competency_scores.monthly_trend')
                        || summary?.competency_scores?.monthly_trend == null) && (
                        <Badge variant="secondary" className="text-[11px]">未接入</Badge>
                      )}
                    </div>

                    {(isUnimplemented(summary?.unimplemented, 'competency_scores.monthly_trend')
                      || summary?.competency_scores?.monthly_trend == null) ? (
                      <div className="text-xs text-gray-500 py-6 text-center">未接入</div>
                    ) : (
                      <MonthlyTrendBars trend={summary.competency_scores.monthly_trend} />
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 4. 第三行：教材分布与进度 + 里程碑计数 */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* 教材分布与进度 (占 2 栏) */}
            <Card className="lg:col-span-2">
              <CardHeader>
                <div>
                  <h3 className="text-base font-bold text-gray-800 flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-emerald-600" />
                    教材分布与在学进度
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    数据源：textbook_progress + textbooks
                  </p>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {summaryLoading ? (
                  <div className="h-32 flex items-center justify-center text-sm text-gray-500">加载中...</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-gray-50 text-gray-500 border-y border-gray-100">
                        <tr>
                          <th className="py-3 px-4 font-semibold">教材名称 / 编码</th>
                          <th className="py-3 px-3 font-semibold">系列与级别</th>
                          <th className="py-3 px-3 font-semibold text-center">在学人数</th>
                          <th className="py-3 px-3 font-semibold text-center">平均单元</th>
                          <th className="py-3 px-3 font-semibold text-center">平均消课</th>
                          <th className="py-3 px-4 font-semibold text-right">状态统计</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {(isUnimplemented(summary?.unimplemented, 'textbook_distribution')
                          || summary?.textbook_distribution == null) ? (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-gray-500">
                              未接入
                            </td>
                          </tr>
                        ) : summary.textbook_distribution.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-gray-500">暂无记录</td>
                          </tr>
                        ) : (
                          summary.textbook_distribution.map((tb, tbIdx) => (
                            <tr key={`${tb.textbook_code}-${tb.series || ''}-${tb.level || ''}-${tbIdx}`} className="hover:bg-gray-50/60">
                              <td className="py-3 px-4 font-medium text-gray-800">
                                <div>{tb.textbook_name}</div>
                                <div className="text-[11px] text-gray-500">{tb.textbook_code}</div>
                              </td>
                              <td className="py-3 px-3 text-gray-600">
                                {tb.series || '--'} ({tb.level || '--'})
                              </td>
                              <td className="py-3 px-3 text-center font-bold text-gray-800">
                                {tb.student_count ?? 0}
                              </td>
                              <td className="py-3 px-3 text-center text-gray-700">
                                {tb.avg_current_unit === null || tb.avg_current_unit === undefined ? '—' : `Unit ${tb.avg_current_unit}`}
                              </td>
                              <td className="py-3 px-3 text-center text-gray-700">
                                {tb.avg_classes_done === null || tb.avg_classes_done === undefined ? '—' : `${tb.avg_classes_done} 节`}
                              </td>
                              <td className="py-3 px-4 text-right space-x-1">
                                <Badge variant="primary">在读 {tb.in_progress_count ?? 0}</Badge>
                                {tb.completed_count > 0 && (
                                  <Badge variant="success">已结 {tb.completed_count}</Badge>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* 里程碑计数 (占 1 栏) */}
            <Card>
              <CardHeader>
                <div>
                  <h3 className="text-base font-bold text-gray-800 flex items-center gap-2">
                    <Award className="w-4 h-4 text-indigo-600" />
                    里程碑阶段报告
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">口径：迁移030现行标准(8/30/60/100/升级)</p>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {summaryLoading ? (
                  <div className="h-32 flex items-center justify-center text-sm text-gray-500">加载中...</div>
                ) : (
                  <>
                    {[
                      { key: 'milestone_8', label: '第 8 课时阶段评估', badge: '🥉 Rising Star', count: summary?.milestones?.milestone_8 || 0 },
                      { key: 'milestone_30', label: '第 30 课时阶段评估', badge: '🥈 Steady Leaper', count: summary?.milestones?.milestone_30 || 0 },
                      { key: 'milestone_60', label: '第 60 课时阶段评估', badge: '🥇 Semester Pioneer', count: summary?.milestones?.milestone_60 || 0 },
                      { key: 'milestone_100', label: '第 100 课时阶段评估', badge: '💎 Century Club', count: summary?.milestones?.milestone_100 || 0 },
                      { key: 'level_up', label: '级别晋升评定', badge: '🎓 Level Up', count: summary?.milestones?.level_up || 0 },
                    ].map(m => (
                      <div key={m.key} className="flex items-center justify-between p-2.5 bg-gray-50 rounded-lg">
                        <div>
                          <div className="text-xs font-semibold text-gray-800">{m.label}</div>
                          <div className="text-[11px] text-gray-500">{m.badge}</div>
                        </div>
                        <span className="text-base font-bold text-primary-600">
                          {m.count} <span className="text-xs font-normal text-gray-500">份</span>
                        </span>
                      </div>
                    ))}

                    <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500 font-medium">
                      <span>累计报告签发总数:</span>
                      <span className="font-bold text-gray-900 text-sm">{summary?.milestones?.total || 0} 份</span>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          </>
          )}

          {/* 5. 流失预警名单（独立请求，错误态单独呈现；按后端现字段，撤假筛选/假搜索） */}
          <Card>
            <CardHeader>
              <div>
                <h3 className="text-base font-bold text-danger-700 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-danger-600" />
                  流失预警名单（保续费与召回跟踪）
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  预警口径：在读学员命中任一项即入名单——剩余课时 ≤2 节 / ≥14 天未完课（含无完课记录）/ 口语·听力均分 &lt;3；命中 ≥2 项为高危，命中 1 项为关注
                </p>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {!riskError && (
                <div className="bg-danger-50/50 px-5 py-2.5 border-b border-danger-100 flex flex-wrap items-center gap-4 text-xs text-danger-800">
                  <span>符合预警条件: <strong>{riskLoading ? '…' : riskData?.pagination?.total || 0}</strong> 人</span>
                  <span>高危(命中≥2项): <strong>{riskLoading ? '…' : riskData?.summary?.high_risk_count || 0}</strong> 人</span>
                  <span>关注(命中1项): <strong>{riskLoading ? '…' : riskData?.summary?.medium_risk_count || 0}</strong> 人</span>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-gray-50 text-gray-500 border-b border-gray-100">
                    <tr>
                      <th className="py-3 px-4 font-semibold">学员姓名</th>
                      <th className="py-3 px-3 font-semibold">所属机构</th>
                      <th className="py-3 px-3 font-semibold text-center">剩余课时</th>
                      <th className="py-3 px-3 font-semibold text-center">最后完课日</th>
                      <th className="py-3 px-3 font-semibold text-center">未上课天数</th>
                      <th className="py-3 px-3 font-semibold text-center">口语·听力均分</th>
                      <th className="py-3 px-4 font-semibold">风险项</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {riskLoading ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-gray-500">
                          <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-primary-500" />
                          正在核算流失预警名单...
                        </td>
                      </tr>
                    ) : riskError ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-rose-500">
                          <span>预警名单加载失败: {riskError}</span>
                          <button type="button" onClick={fetchRiskStudents} aria-label="重试加载流失预警名单" className="ml-2 text-primary-600 underline text-xs">重试</button>
                        </td>
                      </tr>
                    ) : (riskData?.students || []).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-gray-500">
                          <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-success-500 opacity-60" />
                          太棒了！当前没有命中预警条件的在读学员。
                        </td>
                      </tr>
                    ) : (
                      riskData.students.map((st) => {
                        const risks = Array.isArray(st.risks) ? st.risks : [];
                        const isHigh = risks.length >= 2;
                        const orgName = st.org_id
                          ? (organizations.find((o) => String(o.id) === String(st.org_id))?.name || `机构 #${st.org_id}`)
                          : '直营个人';
                        const riskLabels = {
                          low_hours: '剩余≤2节',
                          inactive_14d: '≥14天未完课',
                          low_score: '均分<3',
                        };
                        return (
                          <tr key={st.student_id} className="hover:bg-danger-50/30 transition-colors">
                            <td className="py-3 px-4">
                              <div className="font-bold text-gray-800">
                                {st.name || '未命名学员'}
                                {st.english_name && (
                                  <span className="text-gray-500 font-normal ml-1.5">({st.english_name})</span>
                                )}
                              </div>
                              <div className="text-[11px] text-gray-500 mt-0.5">ID: #{st.student_id}</div>
                            </td>
                            <td className="py-3 px-3 text-gray-600">{orgName}</td>
                            <td className="py-3 px-3 text-center">
                              <Badge variant={st.remaining_hours <= 2 ? 'danger' : st.remaining_hours <= 8 ? 'warning' : 'success'}>
                                剩 {st.remaining_hours ?? '—'} 节
                              </Badge>
                            </td>
                            <td className="py-3 px-3 text-center text-gray-600 font-mono">
                              {st.last_class_date || <span className="text-gray-500">无完课记录</span>}
                            </td>
                            <td className="py-3 px-3 text-center">
                              {st.days_since_last_class === null || st.days_since_last_class === undefined ? (
                                <span className="text-gray-500">—</span>
                              ) : (
                                <span className={`font-bold ${st.days_since_last_class >= 14 ? 'text-danger-600' : 'text-gray-700'}`}>
                                  {st.days_since_last_class} 天
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center font-mono text-gray-700">
                              {st.avg_score === null || st.avg_score === undefined ? '—' : st.avg_score}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge variant={isHigh ? 'danger' : 'warning'}>{isHigh ? '高危' : '关注'}</Badge>
                                {risks.map((r) => (
                                  <span key={r} className="px-1.5 py-0.5 bg-danger-50 text-danger-700 border border-danger-100 rounded text-[11px]">
                                    {riskLabels[r] || r}
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {!riskError && (
                <div className="p-4 border-t border-gray-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-gray-500">
                  <div>
                    显示第 {((riskPage - 1) * 10) + (riskData?.students?.length > 0 ? 1 : 0)} 至{' '}
                    {((riskPage - 1) * 10) + (riskData?.students?.length || 0)} 条，共{' '}
                    <span className="font-semibold text-gray-700">{riskData?.pagination?.total || 0}</span> 条记录
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!riskData?.pagination?.has_prev || riskLoading}
                      onClick={() => setRiskPage(p => Math.max(1, p - 1))}
                      className="flex items-center gap-1 py-1 px-2.5 text-xs"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> 上一页
                    </Button>
                    <span className="px-2 py-1 bg-gray-50 rounded border border-gray-200 font-medium text-gray-700">
                      {riskPage} / {riskData?.pagination?.pages || 1}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!riskData?.pagination?.has_next || riskLoading}
                      onClick={() => setRiskPage(p => p + 1)}
                      className="flex items-center gap-1 py-1 px-2.5 text-xs"
                    >
                      下一页 <ChevronRight className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              )}

              <div className="p-4 bg-gray-50/70 border-t border-gray-100 text-[11px] text-gray-500 space-y-1">
                <div className="font-semibold text-gray-600 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-primary-500" />
                  数据口径说明：
                </div>
                <p>
                  1. <strong>未上课天数</strong>：今天减去该学员最近一节已完成课程日期；无完课记录显示「—」并命中「≥14天未完课」。
                </p>
                <p>
                  2. <strong>均分</strong>：已完课口语、听力评分均值，无评分显示「—」且不命中低分项。名单按剩余课时升序（后端排序），分页为真分页。
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
      {/* ─── 口径说明弹层 (D2–D6 人话版注脚) ─── */}
      {showCaliberModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-2xl shadow-xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-gray-100 p-5 shrink-0">
              <h3 className="font-bold text-gray-900 text-lg flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-primary-500" />
                数据报表中心 · 核心口径说明
              </h3>
              <button
                type="button" aria-label="关闭口径说明"
                onClick={() => setShowCaliberModal(false)}
                className="text-gray-500 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-sm text-gray-600 leading-relaxed">
              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-primary-500"></span>
                  消课收入：学员级单价估算
                </h4>
                <p className="text-xs text-gray-600">
                  个人轨按学员级单价核算：该学员累计实付总额除以累计总课时；机构轨按机构结算单价。已完课课时已含 25 分钟课 0.66 系数，禁止再次折算。
                </p>
                <p className="text-xs text-amber-700 font-medium">
                  诚实披露规则：无单价课时单独汇总为 unpriced_hours 披露，收入记 0，严禁用全站均价顶替。待收按已出单待收 / 未出单应收估算 / 历史包未付三列披露。
                </p>
              </div>

              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-indigo-500"></span>
                  赠送课时：真统计
                </h4>
                <p className="text-xs text-gray-600">
                  赠送课时当期真统计（赠送单 + 手工赠送两渠道分列、不双计），不计现金收入、课时计入分母摊薄学员级单价。
                </p>
              </div>

              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                  教师课酬：PHP 按月锁定汇率折算
                </h4>
                <p className="text-xs text-gray-600">
                  教师结算单原始金额为菲律宾比索（PHP），按结算期末月（period_end）在 report_fx_rates 表中维护的锁定汇率折算为 CNY。某月汇率一旦维护后不再随市场变动，确保历史报表稳定。
                </p>
                <p className="text-xs text-amber-700 font-medium">
                  汇率回退与缺失硬门：当月无汇率时回退至最近历史月（标 rate_is_fallback: true）；若历史一条汇率都没有，成本与毛利字段直接返回 null 并标注 fx_missing: true，界面醒目提示「汇率未设置」，严禁用 0 顶替。
                </p>
              </div>

              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                  课时调整与退款：按发生期冲减，估算披露
                </h4>
                <p className="text-xs text-gray-600">
                  系统内退费通过 hour_changes 的调减流水（type=&apos;adjust&apos;, amount&lt;0）体现。负向调整估算金额为 |调减课时| × 学员级单价。
                </p>
                <p className="text-xs text-gray-800 font-semibold bg-white p-2 rounded border border-gray-200">
                  注脚原文：「退款按发生期计入；系统未记录实际退款金额，此处为按学员级单价的估算。」
                </p>
              </div>

              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-purple-500"></span>
                  试听转化、录像与固定教师
                </h4>
                <p className="text-xs text-gray-600">
                  <strong>试听转化</strong>：以期间试听学员为分母，试听后上正课算转化；转化率与平均转化天数（试听至首节正课）按真实计数展示，无试听学员时转化率显「—」。
                </p>
                <p className="text-xs text-gray-600">
                  <strong>录像覆盖率</strong>：已录像节数占完课节数，录像待处理节数单独提示。<strong>固定教师率</strong>：正课完课中主授教师授课节数占比，并列单教师学员数。
                </p>
                <p className="text-xs text-gray-600">
                  <strong>出勤结构分母</strong>：期间内排课日期落入区间的全部课程节数（含 completed、absent、cancelled、scheduled）；百分比后端统一 0–100（五维评分 period 覆盖率为 0–1 例外），前端单一 fmtPct 格式化。
                </p>
              </div>

              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-teal-500"></span>
                  教材分布、月度趋势与直营毛利
                </h4>
                <p className="text-xs text-gray-600">
                  <strong>教材分布</strong>：数据源 textbook_progress + textbooks，按教材汇总在学人数、平均单元与平均消课。<strong>月度评分趋势</strong>：按月聚合五维综合均分 overall 与已评分节数，无评分月份显「暂无评分」、不画 0。
                </p>
                <p className="text-xs text-gray-600">
                  <strong>直营毛利</strong>：个人轨收入−教师成本按课时轨道分摊；未分摊教师成本与直营未定价课时单独披露，汇率未设置时显「汇率未设置」、不拿 0 顶替。
                </p>
              </div>
            </div>
            <div className="border-t border-gray-100 p-4 bg-gray-50 flex justify-end shrink-0">
              <Button onClick={() => setShowCaliberModal(false)}>
                我知道了
              </Button>
            </div>
          </div>
        </div>
      )}
    </PageShell>
  );
}
