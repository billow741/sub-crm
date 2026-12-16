import { useState, useEffect, useCallback } from 'react';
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
  Search, 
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
  ArrowUpDown,
  Download,
  HelpCircle,
  CreditCard,
  Edit2,
  Plus,
  Receipt
} from 'lucide-react';
import { reportOps, organizationOps, getUserRole } from '../store';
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

export default function Reports() {
  const userRole = getUserRole() || '';
  const isSuperAdmin = userRole === 'admin' || userRole === 'super_admin';

  // 顶部筛选状态
  const presets = getDateRangePresets();
  const [activeTab, setActiveTab] = useState('overview'); // overview | learning | financial | teaching

  // ─── 阶段 D：概览大盘与导出/口径状态 ───
  const [overviewData, setOverviewData] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState(null);
  const [showCaliberModal, setShowCaliberModal] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [rangePreset, setRangePreset] = useState('this_month');
  const [fromDate, setFromDate] = useState(presets.this_month.from);
  const [toDate, setToDate] = useState(presets.this_month.to);
  const [selectedOrgId, setSelectedOrgId] = useState('all');
  const [organizations, setOrganizations] = useState([]);

  // 学习分析数据状态
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [_summaryError, setSummaryError] = useState(null);

  // 流失预警列表状态
  const [riskData, setRiskData] = useState({ students: [], pagination: {}, summary: {} });
  const [riskLoading, setRiskLoading] = useState(true);
  const [_riskError, setRiskError] = useState(null);
  const [riskPage, setRiskPage] = useState(1);
  const [riskLevelFilter, setRiskLevelFilter] = useState('all'); // all | high | medium
  const [riskSearchInput, setRiskSearchInput] = useState('');
  const [riskSearchQuery, setRiskSearchQuery] = useState('');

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
  // ─── 阶段 D：概览大盘数据拉取 ───
  const fetchOverview = useCallback(async () => {
    try {
      setOverviewLoading(true);
      setOverviewError(null);
      const params = {
        from_date: fromDate,
        to_date: toDate
      };
      if (isSuperAdmin && selectedOrgId !== 'all') {
        params.org_id = selectedOrgId;
      }
      const data = await reportOps.getOverview(params);
      setOverviewData(data);
    } catch (err) {
      console.error('获取报表概览失败:', err);
      setOverviewError(err.message || '获取报表概览失败');
    } finally {
      setOverviewLoading(false);
    }
  }, [fromDate, toDate, selectedOrgId, isSuperAdmin]);

  useEffect(() => {
    if (activeTab === 'overview') {
      fetchOverview();
    }
  }, [fetchOverview, activeTab]);

  // ─── 阶段 D：CSV 导出处理器 ───
  const handleExportCsv = async () => {
    if (activeTab === 'overview') return;
    try {
      setExporting(true);
      const params = {
        type: activeTab,
        from_date: fromDate,
        to_date: toDate
      };
      if (isSuperAdmin && selectedOrgId !== 'all') {
        params.org_id = selectedOrgId;
      }
      await reportOps.exportReportCsv(params);
    } catch (err) {
      console.error('导出报表失败:', err);
      showToast(err.message || '导出报表失败', 'error');
    } finally {
      setExporting(false);
    }
  };


  const [workloadData, setWorkloadData] = useState({ list: [], pagination: {} });
  const [workloadLoading, setWorkloadLoading] = useState(false);
  const [workloadError, setWorkloadError] = useState(null);
  const [workloadSortBy, setWorkloadSortBy] = useState('hours'); // hours | classes_count | score
  const [workloadOrder, setWorkloadOrder] = useState('desc'); // desc | asc
  const [workloadPage, setWorkloadPage] = useState(1);

  // 加载机构列表 (仅超管可见)
  useEffect(() => {
    if (isSuperAdmin) {
      organizationOps.getAll()
        .then(orgs => setOrganizations(orgs || []))
        .catch(err => console.warn('加载机构列表失败:', err));
    }
  }, [isSuperAdmin]);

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
    try {
      setSummaryLoading(true);
      setSummaryError(null);
      const params = {
        from_date: fromDate,
        to_date: toDate
      };
      if (isSuperAdmin && selectedOrgId !== 'all') {
        params.org_id = selectedOrgId;
      }
      const data = await reportOps.getLearningSummary(params);
      setSummary(data);
    } catch (err) {
      console.error('加载学习总览失败:', err);
      setSummaryError(err.message || '加载学习报表失败');
    } finally {
      setSummaryLoading(false);
    }
  }, [fromDate, toDate, selectedOrgId, isSuperAdmin]);

  // 加载流失预警名单
  const fetchRiskStudents = useCallback(async () => {
    try {
      setRiskLoading(true);
      setRiskError(null);
      const params = {
        page: riskPage,
        page_size: 10,
        risk_level: riskLevelFilter
      };
      if (riskSearchQuery) {
        params.search = riskSearchQuery;
      }
      if (isSuperAdmin && selectedOrgId !== 'all') {
        params.org_id = selectedOrgId;
      }
      const data = await reportOps.getRiskStudents(params);
      setRiskData(data || { students: [], pagination: {}, summary: {} });
    } catch (err) {
      console.error('加载预警名单失败:', err);
      setRiskError(err.message || '加载预警名单失败');
    } finally {
      setRiskLoading(false);
    }
  }, [riskPage, riskLevelFilter, riskSearchQuery, selectedOrgId, isSuperAdmin]);

  // 财务经营数据加载
  const fetchFinSummary = useCallback(async () => {
    try {
      setFinLoading(true);
      setFinError(null);
      const params = {
        from_date: fromDate,
        to_date: toDate
      };
      if (isSuperAdmin && selectedOrgId !== 'all') {
        params.org_id = selectedOrgId;
      }
      const data = await reportOps.getFinancialSummary(params);
      setFinSummary(data);
    } catch (err) {
      console.error('加载财务总览失败:', err);
      setFinError(err.message || '加载财务报表失败');
    } finally {
      setFinLoading(false);
    }
  }, [fromDate, toDate, selectedOrgId, isSuperAdmin]);

  const fetchFinTrend = useCallback(async (scope = trendScope) => {
    if (!isSuperAdmin) return;
    try {
      setFinTrendLoading(true);
      let pFrom = fromDate;
      let pTo = toDate;

      if (scope === '6m') {
        const now = new Date();
        const y = now.getFullYear();
        const m = now.getMonth();
        const startD = new Date(y, m - 5, 1);
        const endD = new Date(y, m + 1, 0);
        const pad = n => String(n).padStart(2, '0');
        pFrom = `${startD.getFullYear()}-${pad(startD.getMonth() + 1)}-01`;
        pTo = `${endD.getFullYear()}-${pad(endD.getMonth() + 1)}-${pad(endD.getDate())}`;
      } else if (scope === '12m') {
        const now = new Date();
        const y = now.getFullYear();
        const m = now.getMonth();
        const startD = new Date(y, m - 11, 1);
        const endD = new Date(y, m + 1, 0);
        const pad = n => String(n).padStart(2, '0');
        pFrom = `${startD.getFullYear()}-${pad(startD.getMonth() + 1)}-01`;
        pTo = `${endD.getFullYear()}-${pad(endD.getMonth() + 1)}-${pad(endD.getDate())}`;
      }

      const params = {
        from_date: pFrom,
        to_date: pTo
      };
      if (selectedOrgId !== 'all') {
        params.org_id = selectedOrgId;
      }
      const res = await reportOps.getFinancialTrend(params);
      setFinTrend(res?.trend || []);
    } catch (err) {
      console.warn('加载财务趋势失败:', err);
    } finally {
      setFinTrendLoading(false);
    }
  }, [fromDate, toDate, selectedOrgId, isSuperAdmin, trendScope]);

  const handleTrendScopeChange = (newScope) => {
    setTrendScope(newScope);
    fetchFinTrend(newScope);
  };

  const fetchFxRates = useCallback(async () => {
    try {
      const res = await reportOps.getFxRates();
      setFxRates(res?.rates || []);
    } catch (err) {
      console.warn('加载汇率列表失败:', err);
    }
  }, []);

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
      fetchFinSummary();
      if (isSuperAdmin) fetchFinTrend(trendScope);
    } catch (err) {
      showToast('保存汇率失败: ' + err.message, 'error');
    } finally {
      setFxSubmitting(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'financial') {
      fetchFinSummary();
      if (isSuperAdmin) {
        fetchFinTrend(trendScope);
      }
      fetchFxRates();
    }
  }, [fetchFinSummary, fetchFinTrend, fetchFxRates, activeTab, isSuperAdmin, trendScope]);

  // 教学交付数据加载 (阶段 C)
  const fetchTeachingSummary = useCallback(async () => {
    try {
      setTeachingLoading(true);
      setTeachingError(null);
      const params = {
        from_date: fromDate,
        to_date: toDate
      };
      if (isSuperAdmin && selectedOrgId !== 'all') {
        params.org_id = selectedOrgId;
      }
      const data = await reportOps.getTeachingSummary(params);
      setTeachingSummary(data);
    } catch (err) {
      console.error('加载教学总览失败:', err);
      setTeachingError(err.message || '加载教学交付报表失败');
    } finally {
      setTeachingLoading(false);
    }
  }, [fromDate, toDate, selectedOrgId, isSuperAdmin]);

  const fetchTeachingWorkload = useCallback(async () => {
    try {
      setWorkloadLoading(true);
      setWorkloadError(null);
      const params = {
        from_date: fromDate,
        to_date: toDate,
        sort_by: workloadSortBy,
        order: workloadOrder,
        page: workloadPage,
        page_size: 10
      };
      if (isSuperAdmin && selectedOrgId !== 'all') {
        params.org_id = selectedOrgId;
      }
      const data = await reportOps.getTeachingWorkload(params);
      setWorkloadData(data || { list: [], pagination: {} });
    } catch (err) {
      console.error('加载教师负荷失败:', err);
      setWorkloadError(err.message || '加载教师负荷报表失败');
    } finally {
      setWorkloadLoading(false);
    }
  }, [fromDate, toDate, workloadSortBy, workloadOrder, workloadPage, selectedOrgId, isSuperAdmin]);

  useEffect(() => {
    if (activeTab === 'teaching') {
      fetchTeachingSummary();
      setWorkloadPage(1);
    }
  }, [fetchTeachingSummary, activeTab]);

  useEffect(() => {
    if (activeTab === 'teaching') {
      fetchTeachingWorkload();
    }
  }, [fetchTeachingWorkload, activeTab]);

  // 当时间或机构切换时重新请求
  useEffect(() => {
    if (activeTab === 'learning') {
      fetchSummary();
      setRiskPage(1);
    }
  }, [fetchSummary, activeTab]);

  useEffect(() => {
    if (activeTab === 'learning') {
      fetchRiskStudents();
    }
  }, [fetchRiskStudents, activeTab]);

  // 搜索处理
  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setRiskPage(1);
    setRiskSearchQuery(riskSearchInput.trim());
  };

  return (
    <PageShell>
      <PageHeader
        title="数据报表中心"
        subtitle="基于真实 D1 消课与课时流水的数据运营指标核算系统"
        icon={BarChart2}
        actions={(
          <>
            <span className="text-xs text-gray-400">当前身份:</span>
            <Badge variant={isSuperAdmin ? 'primary' : 'warning'}>
              {isSuperAdmin ? '总部超级管理员' : '合作机构管理员'}
            </Badge>
          </>
        )}
      />

      {/* ─── 顶部通用控制栏骨架 ─── */}
      <Card className="border-gray-200 bg-white shadow-sm">
        <CardContent className="p-4 md:p-5 space-y-4">
          {/* Tab 导航 */}
          <div className="flex items-center justify-between border-b border-gray-100 pb-3 overflow-x-auto gap-4">
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setActiveTab('overview')}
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
                onClick={() => setActiveTab('learning')}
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
                onClick={() => setActiveTab('financial')}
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
                onClick={() => setActiveTab('teaching')}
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

              {activeTab !== 'overview' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleExportCsv}
                  disabled={exporting}
                  className="flex items-center gap-1.5 text-xs text-gray-700 hover:bg-gray-50 border-gray-300"
                >
                  <Download className={`w-3.5 h-3.5 ${exporting ? 'animate-bounce text-primary-600' : 'text-gray-500'}`} />
                  <span>
                    {exporting
                      ? '导出中...'
                      : `导出${activeTab === 'learning' ? '预警名单' : activeTab === 'financial' ? '财务明细' : '教学负荷'} CSV`}
                  </span>
                </Button>
              )}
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
                    onClick={() => handlePresetChange(key)}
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

            {/* 机构切换器 (仅 super_admin 显示) */}
            {isSuperAdmin && (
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
                <span className="text-xs text-gray-400">
                  当前口径：{selectedOrgId === 'all' ? '全部机构' : (organizations.find((o) => String(o.id) === String(selectedOrgId))?.name || selectedOrgId)}
                </span>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ─── 阶段 D：概览大盘核心内容 ─── */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* 加载中与错误提示 */}
          {overviewLoading && (
            <div className="py-16 text-center text-gray-500 space-y-2">
              <RefreshCw className="w-8 h-8 animate-spin mx-auto text-primary-500" />
              <p className="text-sm">正在加载全站运营与经营概览数据...</p>
            </div>
          )}

          {overviewError && (
            <Card className="border-red-200 bg-red-50 text-red-800">
              <CardContent className="p-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-red-500 shrink-0" />
                  <span className="text-sm">{overviewError}</span>
                </div>
                <Button variant="outline" size="sm" onClick={fetchOverview}>重试</Button>
              </CardContent>
            </Card>
          )}

          {!overviewLoading && !overviewError && overviewData && (
            <div className="space-y-6">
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
                        ¥{Number(overviewData.cash_flow?.cash_income || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <p className="text-xs text-gray-500">
                        共 {overviewData.cash_flow?.cash_count || 0} 笔有效现金收款
                      </p>
                    </div>

                    {/* 赠送课时 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">赠送课时 (gift)</span>
                        <Badge variant="secondary" className="text-[10px] px-1.5 py-0">不计现金收入</Badge>
                      </div>
                      <div className="text-2xl font-black text-indigo-600">
                        {overviewData.cash_flow?.gift?.hours || 0} <span className="text-sm font-normal text-gray-500">课时</span>
                      </div>
                      <p className="text-xs text-gray-500">
                        共 {overviewData.cash_flow?.gift?.count || 0} 笔活动赠送，摊薄单价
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
                        <span className="text-xs text-gray-400">/</span>
                        <span className="text-sm font-bold text-red-600">-{overviewData.cash_flow?.hour_adjustments?.negative_hours || 0}h</span>
                      </div>
                      <div className="text-xs text-gray-600">
                        退款估算: <span className="font-semibold text-gray-900">¥{Number(overviewData.cash_flow?.hour_adjustments?.negative_estimated_amount || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}</span>
                      </div>
                    </div>

                    {/* 教师结算 (仅 super_admin) */}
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
                              ₱{Number(overviewData.cash_flow.teacher_payments.total_php || 0).toLocaleString()}
                              <span className="text-xs font-normal text-gray-500 ml-1">
                                ≈ ¥{Number(overviewData.cash_flow.teacher_payments.total_cny || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}
                              </span>
                            </div>
                            <div className="text-[11px] text-gray-500 flex items-center justify-between mt-1">
                              <span>已付: ₱{overviewData.cash_flow.teacher_payments.paid_php}</span>
                              <span>待付: ₱{overviewData.cash_flow.teacher_payments.pending_php}</span>
                            </div>
                          </div>
                        )}
                        <p className="text-[11px] text-gray-400">
                          汇率: {overviewData.cash_flow.teacher_payments.rate ?? '未设'} ({overviewData.cash_flow.teacher_payments.rate_month || '无'})
                        </p>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2 flex flex-col justify-center">
                        <span className="text-xs font-medium text-gray-400">教师结算与成本</span>
                        <p className="text-xs text-gray-400">仅总部超管可见（机构端已隔离）</p>
                      </div>
                    )}
                  </div>

                  {/* 现金流注脚 */}
                  {overviewData.cash_flow?.hour_adjustments?.note && (
                    <div className="mt-4 pt-3 border-t border-gray-100 text-xs text-gray-400 flex items-center gap-1.5">
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      <span>{overviewData.cash_flow.hour_adjustments.note}</span>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* 2. 损益大盘 (仅 super_admin 存在 profit_and_loss 时展示) */}
              {overviewData.profit_and_loss && (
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
                          ¥{Number(overviewData.profit_and_loss.consumption_revenue || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <p className="text-xs text-gray-500">
                          按学员混合单价现算（课时含0.66系数）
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
                            ¥{Number(overviewData.profit_and_loss.teacher_cost_cny || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}
                          </div>
                        )}
                        <p className="text-xs text-gray-500">
                          {overviewData.profit_and_loss.fx_missing 
                            ? '需维护汇率后方能计算成本' 
                            : `锁定汇率: ${overviewData.profit_and_loss.rate} (${overviewData.profit_and_loss.rate_month}${overviewData.profit_and_loss.rate_is_fallback ? ' 回退' : ''})`}
                        </p>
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
                            ¥{Number(overviewData.profit_and_loss.overall_gross_profit_cny).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}
                          </div>
                        )}
                        <p className="text-xs text-gray-500">
                          消课收入 + 机构结算应收 - 教师成本
                        </p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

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
                        在读学员总剩余课时: <span className="font-semibold text-gray-800">{overviewData.operations?.total_remaining_hours || 0}h</span>
                      </p>
                    </div>

                    {/* 流失预警人数 */}
                    <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-gray-500">流失预警人数</span>
                        <Badge variant="warning" className="text-[10px] px-1.5 py-0">≥14天未上课</Badge>
                      </div>
                      <div className="text-2xl font-black text-amber-600">
                        {overviewData.operations?.risk_students?.total_risk_count || 0} <span className="text-sm font-normal text-gray-500">人</span>
                      </div>
                      <div className="text-xs text-gray-500 flex items-center justify-between">
                        <span className="text-red-600 font-medium">紧迫(≥30天): {overviewData.operations?.risk_students?.urgent_count || 0}人</span>
                        <span className="text-amber-700">关注(14-29天): {overviewData.operations?.risk_students?.warning_count || 0}人</span>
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
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">阶段C写死口径</Badge>
                      </div>
                      <div className="text-2xl font-black text-emerald-600">
                        {((overviewData.operations?.completion_rate || 0) * 100).toFixed(1)}%
                      </div>
                      <p className="text-xs text-gray-400">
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
                        {((overviewData.operations?.feedback_rate || 0) * 100).toFixed(1)}%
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
        <div className="space-y-6">
          {/* 加载中与错误提示 */}
          {teachingLoading && (
            <div className="py-12 text-center text-gray-500 space-y-2">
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
                <Button size="sm" variant="outline" onClick={fetchTeachingSummary}>重试</Button>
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
                          {((teachingSummary.attendance?.completion_rate || 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl">
                        <CheckCircle2 className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>已完 {teachingSummary.attendance?.completed_count || 0} / 总排 {teachingSummary.attendance?.total_classes || 0} 节</span>
                      <span className="text-gray-400">待上 {teachingSummary.attendance?.scheduled_count || 0} 节</span>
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
                          {((teachingSummary.attendance?.absence_rate || 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="p-3 bg-rose-50 text-rose-600 rounded-xl">
                        <XCircle className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>缺课 {teachingSummary.attendance?.absent_count || 0} / 总排 {teachingSummary.attendance?.total_classes || 0} 节</span>
                      <span className="text-gray-400">试听缺课 {teachingSummary.attendance?.trial_summary?.absent_count || 0} 节</span>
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
                          {((teachingSummary.attendance?.cancellation_rate || 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="p-3 bg-amber-50 text-amber-600 rounded-xl">
                        <AlertTriangle className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>取消 {teachingSummary.attendance?.cancelled_count || 0} / 总排 {teachingSummary.attendance?.total_classes || 0} 节</span>
                      <span className="text-gray-400">试听取消 {teachingSummary.attendance?.trial_summary?.cancelled_count || 0} 节</span>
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
                          {((teachingSummary.feedback?.feedback_rate || 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
                        <Award className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>已填 {teachingSummary.feedback?.submitted_count || 0} / 完课 {teachingSummary.feedback?.total_completed || 0} 节</span>
                      <span className="text-gray-400">含评语或生词</span>
                    </div>
                  </CardContent>
                </Card>

                {/* 录像覆盖率 */}
                <Card className="hover:shadow-md transition-shadow">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">录像覆盖率</span>
                        <div className="text-2xl font-bold text-gray-900">
                          {((teachingSummary.recording?.recording_rate || 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
                        <Video className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>覆盖 {teachingSummary.recording?.covered_count || 0} / 完课 {teachingSummary.recording?.total_completed || 0} 节</span>
                      <span className="text-gray-400">就绪 {teachingSummary.recording?.ready_count || 0} · 转存 {teachingSummary.recording?.pending_count || 0}</span>
                    </div>
                  </CardContent>
                </Card>

                {/* 固定教师率 */}
                <Card className="hover:shadow-md transition-shadow">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">固定教师率</span>
                        <div className="text-2xl font-bold text-purple-700">
                          {((teachingSummary.fixed_teacher?.fixed_teacher_rate || 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="p-3 bg-purple-50 text-purple-600 rounded-xl">
                        <UserCheck className="w-6 h-6" />
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                      <span>主教师 {teachingSummary.fixed_teacher?.primary_teacher_hours || 0}h / 总 {teachingSummary.fixed_teacher?.total_completed_hours || 0}h</span>
                      <span className="text-gray-400">{teachingSummary.fixed_teacher?.student_count || 0} 名学员</span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* 2. D6 试听转化 Cohort 分析表格 */}
              <Card className="border-gray-200">
                <CardHeader className="border-b border-gray-100 pb-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
                        <Users className="w-5 h-5 text-primary-600" />
                        试听转化 Cohort 分析 (30天转化窗口)
                      </h3>
                      <p className="text-xs text-gray-500 mt-1">
                        按学员全历史首次试听课所在自然月归入 Cohort，追踪首次试听后 30 天内（含第 30 天）首笔正课收款转化表现
                      </p>
                    </div>
                    <span className="text-xs px-2.5 py-1 bg-primary-50 text-primary-700 rounded-full font-medium self-start sm:self-auto">
                      D6 拍板口径
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-gray-50/80 text-gray-600 border-b border-gray-100 font-semibold">
                        <tr>
                          <th className="py-3 px-4">Cohort 月份</th>
                          <th className="py-3 px-4">首次试听人数</th>
                          <th className="py-3 px-4">30天内转化人数</th>
                          <th className="py-3 px-4 w-48">转化率</th>
                          <th className="py-3 px-4">平均转化天数</th>
                          <th className="py-3 px-4 text-right">转化表现</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-gray-700">
                        {(!teachingSummary.trial_cohort || teachingSummary.trial_cohort.length === 0) ? (
                          <tr>
                            <td colSpan="6" className="py-8 text-center text-gray-400">
                              期间内暂无试听学员记录
                            </td>
                          </tr>
                        ) : (
                          teachingSummary.trial_cohort.map((item) => {
                            const ratePct = ((item.conversion_rate || 0) * 100).toFixed(1);
                            return (
                              <tr key={item.month} className="hover:bg-gray-50/60 transition-colors">
                                <td className="py-3 px-4 font-mono font-medium text-gray-900">
                                  {item.month}
                                </td>
                                <td className="py-3 px-4 font-medium">
                                  {item.trial_count} 人
                                </td>
                                <td className="py-3 px-4 font-medium text-emerald-600">
                                  {item.converted_count} 人
                                </td>
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-2">
                                    <div className="flex-1 bg-gray-100 h-2 rounded-full overflow-hidden">
                                      <div 
                                        className="bg-emerald-500 h-full rounded-full transition-all duration-300" 
                                        style={{ width: `${Math.min(100, item.conversion_rate * 100)}%` }}
                                      />
                                    </div>
                                    <span className="w-12 text-right font-mono font-medium text-gray-800">
                                      {ratePct}%
                                    </span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-mono">
                                  {item.avg_conversion_days !== null ? `${item.avg_conversion_days} 天` : <span className="text-gray-400">—</span>}
                                </td>
                                <td className="py-3 px-4 text-right">
                                  {item.trial_count === 0 ? (
                                    <span className="text-gray-400 text-[11px]">无试听</span>
                                  ) : item.conversion_rate >= 0.5 ? (
                                    <Badge variant="primary" className="text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200">高效转化</Badge>
                                  ) : item.converted_count > 0 ? (
                                    <Badge variant="outline" className="text-[11px]">稳步转化</Badge>
                                  ) : (
                                    <Badge variant="outline" className="text-[11px] text-gray-400 border-gray-200">尚无转化</Badge>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="p-3.5 bg-gray-50/60 border-t border-gray-100 text-[11px] text-gray-500">
                    💡 <strong>注</strong>：漏斗从学员首次试听课日开始追踪 30 天；转化收款排除了赠送课时（<code className="bg-gray-200/80 px-1 rounded">payment_method != &apos;gift&apos;</code> 且 <code className="bg-gray-200/80 px-1 rounded">hours &gt; 0</code>）；平均天数仅对已转化学员计算。
                  </div>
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
                        按教师聚合期间授课节数、课时量（已折 0.66 系数）、时长分档、试听量、五维评分均值与反馈填报率
                      </p>
                    </div>

                    {/* 排序切换控制 */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs text-gray-500">排序:</span>
                      <div className="flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs">
                        {[
                          { key: 'hours', label: '完成课时' },
                          { key: 'classes_count', label: '完成节数' },
                          { key: 'score', label: '综合评分' }
                        ].map(s => (
                          <button
                            key={s.key}
                            onClick={() => {
                              if (workloadSortBy === s.key) {
                                setWorkloadOrder(o => o === 'desc' ? 'asc' : 'desc');
                              } else {
                                setWorkloadSortBy(s.key);
                                setWorkloadOrder('desc');
                              }
                            }}
                            className={`px-2.5 py-1 rounded-md transition-all font-medium flex items-center gap-1 ${
                              workloadSortBy === s.key
                                ? 'bg-white text-primary-700 shadow-sm'
                                : 'text-gray-600 hover:text-gray-900'
                            }`}
                          >
                            <span>{s.label}</span>
                            {workloadSortBy === s.key && (
                              <span className="text-[10px]">{workloadOrder === 'desc' ? '↓' : '↑'}</span>
                            )}
                          </button>
                        ))}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={fetchTeachingWorkload}
                        className="p-1.5 text-gray-500 hover:text-gray-700"
                        title="刷新教师负荷"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${workloadLoading ? 'animate-spin' : ''}`} />
                      </Button>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-gray-50/80 text-gray-600 border-b border-gray-100 font-semibold">
                        <tr>
                          <th className="py-3 px-4">教师姓名</th>
                          <th className="py-3 px-4">完成节数</th>
                          <th className="py-3 px-4">完成课时</th>
                          <th className="py-3 px-4">时长分档 (25 / 50 / 60 / 其他)</th>
                          <th className="py-3 px-4">试听节数</th>
                          <th className="py-3 px-4">综合评分</th>
                          <th className="py-3 px-4">反馈填报率</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-gray-700">
                        {workloadLoading ? (
                          <tr>
                            <td colSpan="7" className="py-8 text-center text-gray-400">
                              <RefreshCw className="w-5 h-5 animate-spin mx-auto text-primary-500 mb-1" />
                              加载教师负荷明细中...
                            </td>
                          </tr>
                        ) : workloadError ? (
                          <tr>
                            <td colSpan="7" className="py-6 text-center text-rose-500">
                              <span>加载失败: {workloadError}</span>
                              <button onClick={fetchTeachingWorkload} className="ml-2 text-primary-600 underline text-xs">重试</button>
                            </td>
                          </tr>
                        ) : (!workloadData.list || workloadData.list.length === 0) ? (
                          <tr>
                            <td colSpan="7" className="py-8 text-center text-gray-400">
                              期间内暂无教师上课记录
                            </td>
                          </tr>
                        ) : (
                          workloadData.list.map((teacher, idx) => {
                            const bd = teacher.duration_breakdown || {};
                            const score = teacher.score?.overall_avg_score;
                            const scoredCnt = teacher.score?.scored_classes_count || 0;
                            const fbRate = ((teacher.feedback?.feedback_rate || 0) * 100).toFixed(0);

                            return (
                              <tr key={teacher.teacher_id || `unassigned-${idx}`} className="hover:bg-gray-50/60 transition-colors">
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-2">
                                    <div className="w-7 h-7 rounded-full bg-primary-100 text-primary-700 font-bold flex items-center justify-center text-xs">
                                      {teacher.teacher_name.charAt(0)}
                                    </div>
                                    <div>
                                      <span className="font-semibold text-gray-900 block">{teacher.teacher_name}</span>
                                      {teacher.teacher_id ? (
                                        <span className="text-[10px] text-gray-400 font-mono">ID: #{teacher.teacher_id}</span>
                                      ) : (
                                        <span className="text-[10px] text-amber-600 bg-amber-50 px-1 rounded">未关联教师档案</span>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-mono font-medium text-gray-900">
                                  {teacher.completed_classes} 节
                                </td>
                                <td className="py-3 px-4 font-mono font-bold text-primary-700">
                                  {teacher.completed_hours} h
                                </td>
                                <td className="py-3 px-4 font-mono text-gray-600">
                                  <div className="flex items-center gap-1.5 text-[11px]">
                                    <span className="px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded" title="25分钟课">{bd.min_25 || 0}</span>
                                    <span>/</span>
                                    <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-700 rounded" title="50分钟课">{bd.min_50 || 0}</span>
                                    <span>/</span>
                                    <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded" title="60分钟课">{bd.min_60 || 0}</span>
                                    <span>/</span>
                                    <span className="px-1.5 py-0.5 bg-gray-100 text-gray-600 rounded" title="其他时长">{bd.other || 0}</span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-mono text-gray-700">
                                  {teacher.trial_classes} 节
                                </td>
                                <td className="py-3 px-4">
                                  {score !== null ? (
                                    <div className="flex items-center gap-1.5">
                                      <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
                                      <span className="font-mono font-bold text-gray-900">{score.toFixed(2)}</span>
                                      <span className="text-[10px] text-gray-400">({scoredCnt}节)</span>
                                    </div>
                                  ) : (
                                    <span className="text-gray-400 text-[11px]">暂无评分</span>
                                  )}
                                </td>
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-2">
                                    <div className="flex-1 bg-gray-100 h-1.5 rounded-full overflow-hidden max-w-[60px]">
                                      <div 
                                        className="bg-blue-500 h-full rounded-full" 
                                        style={{ width: `${Math.min(100, (teacher.feedback?.feedback_rate || 0) * 100)}%` }}
                                      />
                                    </div>
                                    <span className="font-mono text-xs text-gray-700">
                                      {fbRate}% <span className="text-[10px] text-gray-400">({teacher.feedback?.submitted_count}/{teacher.feedback?.completed_classes})</span>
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
                  3. <strong>固定教师率</strong>：按学员统计其当期已完成课时量最多的教师为主教师；固定教师率 = 各学员主教师完成课时总和 ÷ 当期全站总完成课时（按课时加权）。
                </p>
                <p>
                  4. <strong>D6 试听转化 Cohort</strong>：以学员全历史首次试听课所在自然月归入 Cohort，首次试听后 30 天内（含第 30 天）出现首笔非 gift 且课时大于 0 的收款即计为转化，平均转化天数仅针对已转化学员计算。
                </p>
              </div>
            </>
          )}
        </div>
      )}

      {/* ─── 阶段 B：财务经营报表核心内容 ─── */}
      {activeTab === 'financial' && (
        <div className="space-y-6">
          {/* 加载中与错误提示 */}
          {finLoading && (
            <div className="py-12 text-center text-gray-500 space-y-2">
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
                <Button size="sm" variant="outline" onClick={fetchFinSummary}>重试</Button>
              </CardContent>
            </Card>
          )}

          {!finLoading && !finError && finSummary && (
            <>
              {/* 汇率告警与提示横幅 (仅超管) */}
              {isSuperAdmin && finSummary.teacher_cost?.fx_missing && (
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

              {isSuperAdmin && !finSummary.teacher_cost?.fx_missing && finSummary.teacher_cost?.rate_is_fallback && (
                <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl flex items-center gap-2.5 text-blue-800 text-xs sm:text-sm">
                  <Info className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>
                    <strong>汇率回退提示：</strong> 当前月份（{finSummary.period?.target_month}）未录入独立汇率，已自动采用不晚于该月的最近汇率（{finSummary.teacher_cost?.rate_month} 月份，1 PHP = ¥{finSummary.teacher_cost?.rate}）。
                  </span>
                </div>
              )}

              {/* ──────── 超管全景视图 ──────── */}
              {isSuperAdmin && (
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
                          ¥{(finSummary.recharge?.cash_income || 0).toLocaleString()}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex justify-between">
                            <span>有效付款笔数:</span>
                            <span className="font-medium text-gray-700">{finSummary.recharge?.cash_count || 0} 笔</span>
                          </div>
                          {finSummary.recharge?.cash_breakdown && (
                            <div className="flex justify-between text-[11px]">
                              <span>个人 ¥{(finSummary.recharge.cash_breakdown.personal || 0).toLocaleString()}</span>
                              <span>机构结算 ¥{(finSummary.recharge.cash_breakdown.org_settlement || 0).toLocaleString()} · 历史包 ¥{(finSummary.recharge.cash_breakdown.org_package || 0).toLocaleString()}</span>
                            </div>
                          )}
                          {finSummary.receivables && (
                            <div className="flex justify-between text-[11px] text-amber-700">
                              <span>待收合计 ¥{(finSummary.receivables.total || 0).toLocaleString()}</span>
                              <span>结算 ¥{(finSummary.receivables.org_settlements || 0).toLocaleString()} · 历史包 ¥{(finSummary.receivables.org_packages || 0).toLocaleString()}</span>
                            </div>
                          )}
                          <div className="pt-1.5 border-t border-gray-100 text-purple-600 font-medium flex justify-between">
                            <span>赠送课时 (gift):</span>
                            <span>{finSummary.recharge?.gift?.hours || 0} 课时 ({finSummary.recharge?.gift?.count || 0} 笔)</span>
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
                          ¥{(finSummary.consumption_revenue?.amount || 0).toLocaleString()}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex justify-between">
                            <span>消课总课时:</span>
                            <span className="font-medium text-gray-700">{finSummary.consumption_revenue?.total_hours || 0} 课时</span>
                          </div>
                          <div className="flex justify-between text-[11px]">
                            <span>个人 {finSummary.consumption_revenue?.personal_hours || 0}h · ¥{(finSummary.consumption_revenue?.personal_amount_cny || 0).toLocaleString()}</span>
                            <span>机构 {finSummary.consumption_revenue?.org_hours || 0}h · ¥{(finSummary.consumption_revenue?.org_amount_cny || 0).toLocaleString()}</span>
                          </div>
                          <div className="text-[11px] text-gray-400">确认收入单价按历史加权（累计售出金额÷累计课时）</div>
                          <div className="pt-1.5 border-t border-gray-100 flex justify-between text-[11px]">
                            <span>计费 {finSummary.consumption_revenue?.priced_hours || 0}h</span>
                            <span className="text-warning-600">未定价 {finSummary.consumption_revenue?.unpriced_hours || 0}h</span>
                          </div>
                          {finSummary.consumption_revenue?.by_organization && finSummary.consumption_revenue.by_organization.length > 0 && (
                            <div className="pt-1.5 border-t border-gray-100 space-y-1">
                              {finSummary.consumption_revenue.by_organization.map((org) => (
                                <div key={org.organization_id ?? 'unassigned'} className="flex justify-between text-[11px]">
                                  <span>{org.organization_name}</span>
                                  <span>{org.total_hours} 课时 · ¥{(org.amount || 0).toLocaleString()}</span>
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
                          ₱{(finSummary.teacher_cost?.amount_php || 0).toLocaleString()}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex items-center justify-between font-medium">
                            <span>折算人民币:</span>
                            {finSummary.teacher_cost?.fx_missing ? (
                              <Badge variant="warning">汇率未设置</Badge>
                            ) : (
                              <span className="text-indigo-700 font-bold">
                                ≈ ¥{(finSummary.teacher_cost?.amount_cny || 0).toLocaleString()}
                              </span>
                            )}
                          </div>
                          <div className="pt-1.5 border-t border-gray-100 flex justify-between text-[11px] text-gray-400">
                            <span>
                              {finSummary.teacher_cost?.rate ? `汇率 ${finSummary.teacher_cost.rate} (${finSummary.teacher_cost.rate_month}${finSummary.teacher_cost.rate_is_fallback ? '参考' : ''})` : '汇率未绑定'}
                            </span>
                          </div>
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
                            `¥${(finSummary.gross_profit?.overall_gross_profit_cny || 0).toLocaleString()}`
                          )}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-1">
                              个人学员估算:
                              <Badge variant="neutral" className="text-[9px] px-1 py-0">估算</Badge>
                            </span>
                            <span className="font-medium text-gray-700">
                              {finSummary.gross_profit?.direct_gross_profit_cny !== null ? `¥${(finSummary.gross_profit?.direct_gross_profit_cny || 0).toLocaleString()}` : '—'}
                            </span>
                          </div>
                          <div className="pt-1.5 border-t border-gray-100 flex justify-between text-[11px] text-gray-400">
                            <span>机构应收: ¥{(finSummary.org_settlements?.amount_due_cny || 0).toLocaleString()}</span>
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
                          </div>
                          <div className="p-2 bg-amber-50 text-amber-600 rounded-lg">
                            <Clock className="w-5 h-5" />
                          </div>
                        </div>
                        <div className="text-2xl font-bold text-gray-900">
                          ¥{(finSummary.class_hours_liability?.direct_liability_cny || 0).toLocaleString()}
                        </div>
                        <div className="mt-2 text-xs text-gray-500 space-y-1">
                          <div className="flex justify-between">
                            <span>计费剩余:</span>
                            <span className="font-medium text-gray-700">{finSummary.class_hours_liability?.direct_priced_remaining_hours || 0} 课时</span>
                          </div>
                          <div className="pt-1.5 border-t border-gray-100 flex justify-between text-[11px] text-amber-700">
                            <span>机构未清: ¥{(finSummary.class_hours_liability?.org_packages_unpaid_cny || 0).toLocaleString()}</span>
                            <span>({finSummary.class_hours_liability?.org_remaining_hours || 0}h)</span>
                          </div>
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
                          <span className="text-xs text-gray-400">不含 gift 赠送</span>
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
                                    ¥{item.amount.toLocaleString()} ({item.count} 笔，{item.percentage}%)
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
                          <div className="py-6 text-center text-xs text-gray-400">期间暂无现金收款记录</div>
                        )}

                        {/* Gift 赠送单列说明 (D3) */}
                        <div className="p-3 bg-purple-50/70 border border-purple-100 rounded-lg text-xs text-purple-800 flex items-start gap-2.5">
                          <Info className="w-4 h-4 text-purple-600 shrink-0 mt-0.5" />
                          <div>
                            <div className="font-semibold">赠送课时单列披露（D3 规范）：</div>
                            <p className="mt-0.5 text-purple-700">
                              期间共赠送 <strong>{finSummary.recharge?.gift?.hours || 0}</strong> 课时（{finSummary.recharge?.gift?.count || 0} 笔）。赠送课时金额不计入现金收入，课时计入总课时分母以公允摊薄学员混合单价。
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
                            <div className="text-xs text-red-600/80 mt-1">
                              估算金额: ¥{(finSummary.hour_adjustments?.negative_estimated_amount || 0).toLocaleString()}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-0.5">
                              共 {finSummary.hour_adjustments?.negative_count || 0} 笔调减
                            </div>
                          </div>

                          <div className="p-3.5 bg-emerald-50/70 border border-emerald-100 rounded-lg">
                            <div className="text-xs text-emerald-600 font-medium">正向课时调整 (手工/补偿)</div>
                            <div className="text-lg font-bold text-emerald-700 mt-1">
                              +{finSummary.hour_adjustments?.positive_hours || 0} 课时
                            </div>
                            <div className="text-xs text-emerald-600/80 mt-1">
                              共 {finSummary.hour_adjustments?.positive_count || 0} 笔调增
                            </div>
                          </div>
                        </div>

                        {/* 规范原文注脚 (D5) */}
                        <div className="p-3 bg-gray-50 border border-gray-200 rounded-lg text-[11px] text-gray-600 space-y-1">
                          <div className="font-semibold text-gray-700">退款口径规范声明：</div>
                          <p className="italic text-gray-600">
                            &ldquo;{finSummary.hour_adjustments?.note}&rdquo;
                          </p>
                        </div>

                        {/* 机构应收小计 */}
                        <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-xs text-gray-600">
                          <span>期间机构结算单应收合计:</span>
                          <span className="font-bold text-gray-800">
                            ¥{(finSummary.org_settlements?.amount_due_cny || 0).toLocaleString()} ({finSummary.org_settlements?.count || 0} 张结算单)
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
                          <p className="text-xs text-gray-400 mt-0.5">按业务发生月份归集四线指标序列，纯原生平滑曲线可视化</p>
                        </div>
                        
                        <div className="flex flex-wrap items-center gap-4">
                          {/* 时间跨度快捷切换 */}
                          <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-xs font-medium text-gray-600">
                            <button
                              type="button"
                              onClick={() => handleTrendScopeChange('6m')}
                              className={`px-2.5 py-1 rounded-md transition-all ${
                                trendScope === '6m' ? 'bg-white text-gray-900 font-bold shadow-sm' : 'hover:text-gray-900'
                              }`}
                            >
                              近 6 个月
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTrendScopeChange('12m')}
                              className={`px-2.5 py-1 rounded-md transition-all ${
                                trendScope === '12m' ? 'bg-white text-gray-900 font-bold shadow-sm' : 'hover:text-gray-900'
                              }`}
                            >
                              近 12 个月
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTrendScopeChange('sync')}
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
                        <div className="py-16 text-center text-xs text-gray-400">
                          <div className="w-6 h-6 border-2 border-primary-200 border-t-primary-600 rounded-full animate-spin mx-auto mb-2"></div>
                          加载经营走势数据中...
                        </div>
                      ) : finTrend?.length > 0 ? (
                        <>
                          {/* ── 原生 SVG 四线平滑经营趋势曲线图 ── */}
                          {(() => {
                            const N = finTrend.length;
                            const padL = 60;
                            const padR = 30;
                            const padT = 25;
                            const padB = 35;
                            const W = 840;
                            const H = 240;
                            const graphW = W - padL - padR;
                            const graphH = H - padT - padB;

                            const allVals = finTrend.flatMap(t => [
                              t.recharge_cny || 0,
                              t.consumption_revenue_cny || 0,
                              t.teacher_cost_cny || 0,
                              t.gross_profit_cny || 0
                            ]);
                            const rawMax = Math.max(...allVals, 100);
                            const rawMin = Math.min(...allVals, 0);
                            const maxVal = Math.max(500, Math.ceil(rawMax * 1.15 / 500) * 500);
                            const minVal = Math.min(0, Math.floor(rawMin / 500) * 500);
                            const range = maxVal - minVal || 1;

                            const getX = (i) => (N === 1 ? padL + graphW / 2 : padL + (i / (N - 1)) * graphW);
                            const getY = (val) => padT + graphH - ((val - minVal) / range) * graphH;
                            const zeroY = getY(0);

                            const ptsRecharge = finTrend.map((t, i) => ({ x: getX(i), y: getY(t.recharge_cny || 0), val: t.recharge_cny || 0 }));
                            const ptsConsumption = finTrend.map((t, i) => ({ x: getX(i), y: getY(t.consumption_revenue_cny || 0), val: t.consumption_revenue_cny || 0 }));
                            const ptsCost = finTrend.map((t, i) => ({ x: getX(i), y: getY(t.teacher_cost_cny || 0), val: t.teacher_cost_cny, fxMissing: t.fx_missing }));
                            const ptsProfit = finTrend.map((t, i) => ({ x: getX(i), y: getY(t.gross_profit_cny || 0), val: t.gross_profit_cny, fxMissing: t.fx_missing }));

                            const yTicks = [0, 0.25, 0.5, 0.75, 1].map(r => minVal + r * range);
                            const hoveredItem = hoveredTrendIdx !== null ? finTrend[hoveredTrendIdx] : null;

                            return (
                              <div className="relative bg-white rounded-xl border border-gray-100 p-2 sm:p-4 shadow-sm">
                                <div className="w-full overflow-x-auto">
                                  <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-56 sm:h-64 overflow-visible select-none">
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
                                            fill="#94a3b8"
                                            className="font-mono"
                                          >
                                            ¥{Math.round(tickVal).toLocaleString()}
                                          </text>
                                        </g>
                                      );
                                    })}

                                    {/* 零刻度基准线 */}
                                    {minVal < 0 && (
                                      <line x1={padL} x2={W - padR} y1={zeroY} y2={zeroY} stroke="#cbd5e1" strokeWidth="1.5" />
                                    )}

                                    {/* X 轴刻度线与月份文字 */}
                                    {finTrend.map((t, i) => {
                                      const x = getX(i);
                                      return (
                                        <g key={t.month}>
                                          <line x1={x} x2={x} y1={padT + graphH} y2={padT + graphH + 5} stroke="#cbd5e1" />
                                          <text
                                            x={x}
                                            y={padT + graphH + 20}
                                            textAnchor="middle"
                                            fontSize="11"
                                            fill={hoveredTrendIdx === i ? '#0f172a' : '#64748b'}
                                            fontWeight={hoveredTrendIdx === i ? 'bold' : 'normal'}
                                          >
                                            {t.month}
                                          </text>
                                        </g>
                                      );
                                    })}

                                    {/* 面积渐变阴影 (充值与消课) */}
                                    {N > 1 && (
                                      <>
                                        <path d={getSmoothAreaPath(ptsRecharge, zeroY)} fill="url(#gradRecharge)" />
                                        <path d={getSmoothAreaPath(ptsConsumption, zeroY)} fill="url(#gradConsumption)" />
                                      </>
                                    )}

                                    {/* 四线曲线路径 */}
                                    {N > 1 && (
                                      <>
                                        <path
                                          d={getSmoothCurvePath(ptsRecharge)}
                                          fill="none"
                                          stroke="#10b981"
                                          strokeWidth="2.5"
                                          strokeLinecap="round"
                                        />
                                        <path
                                          d={getSmoothCurvePath(ptsConsumption)}
                                          fill="none"
                                          stroke="#3b82f6"
                                          strokeWidth="2.5"
                                          strokeLinecap="round"
                                        />
                                        <path
                                          d={getSmoothCurvePath(ptsCost)}
                                          fill="none"
                                          stroke="#6366f1"
                                          strokeWidth="2"
                                          strokeLinecap="round"
                                          strokeDasharray="5 3"
                                        />
                                        <path
                                          d={getSmoothCurvePath(ptsProfit)}
                                          fill="none"
                                          stroke="#f59e0b"
                                          strokeWidth="2.5"
                                          strokeLinecap="round"
                                        />
                                      </>
                                    )}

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

                                    {/* 点标记 */}
                                    {ptsRecharge.map((p, i) => (
                                      <circle
                                        key={`r-${i}`}
                                        cx={p.x}
                                        cy={p.y}
                                        r={hoveredTrendIdx === i ? 6 : 3.5}
                                        fill="white"
                                        stroke="#10b981"
                                        strokeWidth="2"
                                        className="transition-all"
                                      />
                                    ))}
                                    {ptsConsumption.map((p, i) => (
                                      <circle
                                        key={`c-${i}`}
                                        cx={p.x}
                                        cy={p.y}
                                        r={hoveredTrendIdx === i ? 6 : 3.5}
                                        fill="white"
                                        stroke="#3b82f6"
                                        strokeWidth="2"
                                        className="transition-all"
                                      />
                                    ))}
                                    {ptsCost.map((p, i) => p.val !== null && (
                                      <circle
                                        key={`k-${i}`}
                                        cx={p.x}
                                        cy={p.y}
                                        r={hoveredTrendIdx === i ? 5 : 3}
                                        fill="white"
                                        stroke="#6366f1"
                                        strokeWidth="2"
                                        className="transition-all"
                                      />
                                    ))}
                                    {ptsProfit.map((p, i) => p.val !== null && (
                                      <circle
                                        key={`m-${i}`}
                                        cx={p.x}
                                        cy={p.y}
                                        r={hoveredTrendIdx === i ? 6 : 3.5}
                                        fill="white"
                                        stroke="#f59e0b"
                                        strokeWidth="2"
                                        className="transition-all"
                                      />
                                    ))}

                                    {/* 鼠标感应交互矩形 */}
                                    {finTrend.map((t, i) => {
                                      const x = getX(i);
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
                                          onMouseEnter={() => setHoveredTrendIdx(i)}
                                          onMouseLeave={() => setHoveredTrendIdx(null)}
                                        />
                                      );
                                    })}
                                  </svg>
                                </div>

                                {/* 悬停 Tooltip 浮窗 */}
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
                                      <span className="text-[10px] text-slate-400">汇率: {hoveredItem.rate || '未设'}</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 pt-0.5">
                                      <span className="text-emerald-400">充值: ¥{(hoveredItem.recharge_cny || 0).toLocaleString()}</span>
                                      <span className="text-blue-400">消课: ¥{(hoveredItem.consumption_revenue_cny || 0).toLocaleString()}</span>
                                      <span className="text-indigo-300">
                                        成本: {hoveredItem.fx_missing ? '未折算' : `¥${hoveredItem.teacher_cost_cny?.toLocaleString()}`}
                                      </span>
                                      <span className="text-amber-400 font-bold">
                                        毛利: {hoveredItem.fx_missing ? '未核算' : `¥${(hoveredItem.gross_profit_cny || 0).toLocaleString()}`}
                                      </span>
                                    </div>
                                  </div>
                                )}

                                {/* 单月提示 */}
                                {N === 1 && (
                                  <div className="mt-2 text-center text-xs text-gray-500 bg-amber-50/70 border border-amber-200/60 rounded-lg py-1.5 px-3">
                                    💡 当前选择仅包含 <b>{finTrend[0].month}</b> 单月数据点。您可以点击右上角<b>【近 6 个月】</b>或<b>【近 12 个月】</b>切换至多月连续经营走势曲线。
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                          {/* 月度卡片列表 */}
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                            {finTrend.map((t, idx) => (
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
                                  {t.fx_missing ? (
                                    <Badge variant="warning" className="text-[9px] px-1 py-0">无汇率</Badge>
                                  ) : (
                                    <span className="text-[10px] text-gray-400">r: {t.rate}</span>
                                  )}
                                </div>
                                <div className="space-y-1 text-xs pt-1">
                                  <div className="flex justify-between text-emerald-700">
                                    <span>充值:</span>
                                    <span className="font-medium">¥{(t.recharge_cny || 0).toLocaleString()}</span>
                                  </div>
                                  <div className="flex justify-between text-blue-700">
                                    <span>消课估算:</span>
                                    <span className="font-medium">¥{(t.consumption_revenue_cny || 0).toLocaleString()}</span>
                                  </div>
                                  <div className="flex justify-between text-indigo-700">
                                    <span>教师成本:</span>
                                    <span className="font-medium">
                                      {t.fx_missing ? '未折算' : `¥${t.teacher_cost_cny?.toLocaleString()}`}
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-amber-800 pt-1 border-t border-gray-200 font-bold">
                                    <span>毛利:</span>
                                    <span>
                                      {t.fx_missing ? '未核算' : `¥${(t.gross_profit_cny || 0).toLocaleString()}`}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </>
                      ) : (
                        <div className="py-8 text-center text-xs text-gray-400">所选时间范围内暂无趋势记录</div>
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
                        <p className="text-xs text-gray-400 mt-0.5">
                          供教师比索课酬折算人民币及毛利分析使用。每月锁定人工录入，若无记录则自动回退至上一记录月。
                        </p>
                      </div>
                      <Button size="sm" onClick={() => handleOpenFxModal()} className="flex items-center gap-1.5 text-xs py-1.5">
                        <Plus className="w-3.5 h-3.5" /> 录入汇率
                      </Button>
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
                                    <td className="py-3 px-4 text-gray-400">{fx.updated_at}</td>
                                    <td className="py-3 px-4 text-right">
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => handleOpenFxModal(fx)}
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
                                <td colSpan="6" className="py-8 text-center text-gray-400">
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

              {/* ──────── 机构管理员专属视图 (org_admin) ──────── */}
              {!isSuperAdmin && (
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
                          ¥{(finSummary.org_settlements?.amount_due_cny || 0).toLocaleString()}
                        </div>
                        <div className="text-xs text-gray-400 mt-1">
                          共 {finSummary.org_settlements?.count || 0} 张结算单
                        </div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardContent className="p-5">
                        <div className="text-xs font-semibold text-gray-500 uppercase">已结款金额</div>
                        <div className="text-2xl font-bold text-emerald-600 mt-2">
                          ¥{(finSummary.org_settlements?.paid_amount_cny || 0).toLocaleString()}
                        </div>
                        <div className="text-xs text-emerald-600/80 mt-1">已确认入账</div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardContent className="p-5">
                        <div className="text-xs font-semibold text-gray-500 uppercase">待结算金额</div>
                        <div className="text-2xl font-bold text-warning-600 mt-2">
                          ¥{(finSummary.org_settlements?.pending_amount_cny || 0).toLocaleString()}
                        </div>
                        <div className="text-xs text-warning-600/80 mt-1">待核对/未结清</div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardContent className="p-5">
                        <div className="text-xs font-semibold text-gray-500 uppercase">机构课时包剩余</div>
                        <div className="text-2xl font-bold text-blue-600 mt-2">
                          {finSummary.org_packages?.remaining_hours || 0} 课时
                        </div>
                        <div className="text-xs text-gray-400 mt-1">
                          已消耗 {finSummary.org_packages?.used_hours || 0} / 总 {finSummary.org_packages?.total_hours || 0}h
                        </div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardContent className="p-5">
                        <div className="text-xs font-semibold text-gray-500 uppercase">课时包未付清金额</div>
                        <div className="text-2xl font-bold text-gray-800 mt-2">
                          ¥{(finSummary.org_packages?.unpaid_amount_cny || 0).toLocaleString()}
                        </div>
                        <div className="text-xs text-gray-400 mt-1">
                          共 {finSummary.org_packages?.packages_count || 0} 个采购课时包
                        </div>
                      </CardContent>
                    </Card>
                  </div>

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
                                  <td className="py-3 px-4 text-right font-bold">¥{it.amount_due_cny.toLocaleString()}</td>
                                  <td className="py-3 px-4 text-right text-emerald-600">¥{it.paid_amount_cny.toLocaleString()}</td>
                                  <td className="py-3 px-4 text-center">
                                    <Badge variant={it.status === 'paid' ? 'success' : 'warning'}>
                                      {it.status === 'paid' ? '已结清' : '待确认/未结'}
                                    </Badge>
                                  </td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td colSpan="7" className="py-8 text-center text-gray-400">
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
                  1. <strong>消课收入（D2）</strong>：混合单价按学员非 gift 实付总额除以总课时（<code className="bg-gray-200 px-1 rounded">blended_price = paid_amount / total_hours</code>）；期间消课收入按完课课时（已含 25 分钟 0.66 系数）乘单价汇总；无单价学员课时进 unpriced_hours 单列，收入计 0；消课按个人学员核算，不按 organization 划分（organization 仅作分组明细展示）；走机构结算的学员不并入个人消课。
                </p>
                <p>
                  2. <strong>赠送课时（D3）</strong>：payments 中 gift 类型的记录不计入现金收入，课时计入总课时分母自然摊薄单价。
                </p>
                <p>
                  3. <strong>教师课酬与汇率（D4）</strong>：外教薪资原始币种为菲律宾比索（PHP），按结算期末月锁定汇率折算；无该月汇率时回退至最近历史月，缺失汇率时成本与毛利显示「汇率未设置」，严禁以 0 填充。
                </p>
                <p>
                  4. <strong>退款估算（D5）</strong>：系统未设退款金额字段，按当期负向课时调整（adjust）乘学员混合单价估算发生期冲减金额。
                </p>
                <p>
                  5. <strong>课时负债</strong>：全部在读个人学员（不限 organization）剩余课时乘混合单价；机构未付清课时包单独核算，不并入直营负债。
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
                    onClick={() => setFxModalOpen(false)}
                    className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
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
                    <p className="text-[11px] text-gray-400 mt-1">以教师结算单 period_end 所在月为准</p>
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
                    <p className="text-[11px] text-gray-400 mt-1">例如 0.1240，表示 100 菲律宾比索折合 12.4 元人民币</p>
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
        </div>
      )}

      {/* ─── 阶段 A：学习分析核心内容 ─── */}
      {activeTab === 'learning' && (
        <div className="space-y-6">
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
                    {summaryLoading ? '...' : summary?.hour_health?.total_remaining_hours || 0} 节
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
                  <span>高危(≥30天未排课):</span>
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
                  <span className="text-xs text-gray-400 font-normal">/ 5.0 分</span>
                </div>
                <div className="mt-2 text-xs text-gray-500 flex items-center justify-between">
                  <span>本期评分覆盖率:</span>
                  <span className="font-medium text-gray-700">
                    {summaryLoading ? '...' : `${Math.round((summary?.competency_scores?.period?.coverage_rate || 0) * 100)}%`}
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
                    课时健康分布（剩余课时）
                  </h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    口径：剩余课时 = students.total_hours − used_hours
                  </p>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                {summaryLoading ? (
                  <div className="h-32 flex items-center justify-center text-sm text-gray-400">加载中...</div>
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
                          title={`紧迫: ${summary?.hour_health?.critical?.count || 0}人 (${summary?.hour_health?.critical?.percentage || 0}%)`}
                        />
                        <div
                          style={{ width: `${summary?.hour_health?.warning?.percentage || 0}%` }}
                          className="bg-warning-500 transition-all"
                          title={`关注: ${summary?.hour_health?.warning?.count || 0}人 (${summary?.hour_health?.warning?.percentage || 0}%)`}
                        />
                        <div
                          style={{ width: `${summary?.hour_health?.healthy?.percentage || 0}%` }}
                          className="bg-success-500 transition-all"
                          title={`健康: ${summary?.hour_health?.healthy?.count || 0}人 (${summary?.hour_health?.healthy?.percentage || 0}%)`}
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
                          占比 {summary?.hour_health?.critical?.percentage || 0}%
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
                          占比 {summary?.hour_health?.warning?.percentage || 0}%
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
                          占比 {summary?.hour_health?.healthy?.percentage || 0}%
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
                  <p className="text-xs text-gray-400 mt-0.5">系统全量建档学员分布</p>
                </div>
              </CardHeader>
              <CardContent>
                {summaryLoading ? (
                  <div className="h-32 flex items-center justify-center text-sm text-gray-400">加载中...</div>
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
                            <span className="font-semibold text-gray-800">{st.count} 人 ({pct}%)</span>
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
                  <p className="text-xs text-gray-400 mt-0.5">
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
                <div className="h-40 flex items-center justify-center text-sm text-gray-400">加载中...</div>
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
                          覆盖率: {Math.round((summary?.competency_scores?.period?.coverage_rate || 0) * 100)}%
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
                      <span className="text-[11px] text-gray-400">零第三方图表依赖</span>
                    </div>

                    <div className="space-y-3 pt-2">
                      {(summary?.competency_scores?.monthly_trend || []).length === 0 ? (
                        <div className="text-xs text-gray-400 py-6 text-center">近几个月暂无课程评分记录</div>
                      ) : (
                        summary.competency_scores.monthly_trend.map(m => (
                          <div key={m.month} className="p-3 bg-gray-50 rounded-lg space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-gray-800">{m.month} 月</span>
                              <div className="flex items-center gap-3 text-gray-500">
                                <span>完课: {m.total_completed}</span>
                                <span>覆盖率: {Math.round(m.coverage_rate * 100)}%</span>
                                <span className="font-bold text-primary-600">均分: {m.overall ?? '--'}</span>
                              </div>
                            </div>
                            {/* 5维微型进度条指示 */}
                            <div className="grid grid-cols-5 gap-1.5 pt-1 text-[10px] text-gray-500 text-center">
                              <div>拼读: {m.phonics ?? '-'}</div>
                              <div>词汇: {m.vocab ?? '-'}</div>
                              <div>口语: {m.speaking ?? '-'}</div>
                              <div>听力: {m.listening ?? '-'}</div>
                              <div>互动: {m.engagement ?? '-'}</div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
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
                  <p className="text-xs text-gray-400 mt-0.5">
                    数据源：student_textbook_progress + textbooks
                  </p>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {summaryLoading ? (
                  <div className="h-32 flex items-center justify-center text-sm text-gray-400">加载中...</div>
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
                        {(summary?.textbook_distribution || []).length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-gray-400">
                              暂无教材学习跟踪记录
                            </td>
                          </tr>
                        ) : (
                          summary.textbook_distribution.map(tb => (
                            <tr key={tb.textbook_code} className="hover:bg-gray-50/60">
                              <td className="py-3 px-4 font-medium text-gray-800">
                                <div>{tb.textbook_name}</div>
                                <div className="text-[11px] text-gray-400">{tb.textbook_code}</div>
                              </td>
                              <td className="py-3 px-3 text-gray-600">
                                {tb.series || '--'} ({tb.level || '--'})
                              </td>
                              <td className="py-3 px-3 text-center font-bold text-gray-800">
                                {tb.student_count}
                              </td>
                              <td className="py-3 px-3 text-center text-gray-700">
                                Unit {tb.avg_current_unit}
                              </td>
                              <td className="py-3 px-3 text-center text-gray-700">
                                {tb.avg_classes_done} 节
                              </td>
                              <td className="py-3 px-4 text-right space-x-1">
                                <Badge variant="primary">在读 {tb.in_progress_count}</Badge>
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
                  <p className="text-xs text-gray-400 mt-0.5">口径：迁移030现行标准(8/30/60/100/升级)</p>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {summaryLoading ? (
                  <div className="h-32 flex items-center justify-center text-sm text-gray-400">加载中...</div>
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
                          <div className="text-[11px] text-gray-400">{m.badge}</div>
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

          {/* 5. 第四行：流失预警名单（含分页与混合单价剩余价值估算） */}
          <Card>
            <CardHeader className="flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-danger-700 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-danger-600" />
                  流失预警名单（保续费与召回跟踪）
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  预警口径：在读学员 + 剩余课时 &gt; 0 + 未排课天数 ≥ 14 天（30 天为高危子集；未排课天数以 MAX(classes.date) 现算）
                </p>
              </div>

              {/* 预警等级切换 + 搜索框 */}
              <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
                {/* 等级筛选 */}
                <div className="flex items-center bg-gray-100 p-0.5 rounded-lg text-xs">
                  {[
                    { key: 'all', label: '全部预警' },
                    { key: 'high', label: '高危 (≥30天)' },
                    { key: 'medium', label: '流失 (14-29天)' }
                  ].map(f => (
                    <button
                      key={f.key}
                      onClick={() => {
                        setRiskLevelFilter(f.key);
                        setRiskPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        riskLevelFilter === f.key
                          ? 'bg-white font-bold text-danger-700 shadow-xs'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {/* 搜索 */}
                <form onSubmit={handleSearchSubmit} className="flex items-center">
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="搜索姓名/手机号..."
                      value={riskSearchInput}
                      onChange={(e) => setRiskSearchInput(e.target.value)}
                      className="pl-8 pr-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs focus:ring-1 focus:ring-primary-500 focus:outline-none w-44"
                    />
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5" />
                  </div>
                </form>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {/* 预警汇总摘要横条 */}
              <div className="bg-danger-50/50 px-5 py-2.5 border-b border-danger-100 flex flex-wrap items-center justify-between text-xs text-danger-800 gap-2">
                <div className="flex items-center gap-4">
                  <span>符合预警条件: <strong>{riskData?.pagination?.total || 0}</strong> 人</span>
                  <span>高危占比: <strong>{riskData?.summary?.high_risk_count || 0}</strong> 人</span>
                  <span>关注预警: <strong>{riskData?.summary?.medium_risk_count || 0}</strong> 人</span>
                </div>
                <div>
                  本页滞留课时价值估算: <strong>¥{riskData?.summary?.page_remaining_value || 0}</strong>
                  <span className="text-[10px] text-danger-600 ml-1">(混合单价核算)</span>
                </div>
              </div>

              {/* 预警表格 */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-gray-50 text-gray-500 border-b border-gray-100">
                    <tr>
                      <th className="py-3 px-4 font-semibold">学员姓名</th>
                      <th className="py-3 px-3 font-semibold">所属机构</th>
                      <th className="py-3 px-3 font-semibold text-center">剩余课时</th>
                      <th className="py-3 px-3 font-semibold text-center">最后完成上课日</th>
                      <th className="py-3 px-3 font-semibold text-center">未上课天数</th>
                      <th className="py-3 px-3 font-semibold text-right">混合单价 (估算)</th>
                      <th className="py-3 px-4 font-semibold text-right">剩余课时价值 (估算)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {riskLoading ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-gray-400">
                          <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-primary-500" />
                          正在核算流失预警名单...
                        </td>
                      </tr>
                    ) : (riskData?.students || []).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-gray-400">
                          <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-success-500 opacity-60" />
                          太棒了！当前没有符合该预警条件的在读学员。
                        </td>
                      </tr>
                    ) : (
                      riskData.students.map((st) => (
                        <tr key={st.id} className="hover:bg-danger-50/30 transition-colors">
                          {/* 姓名与电话 */}
                          <td className="py-3 px-4">
                            <div className="font-bold text-gray-800">
                              {st.name}
                              {st.english_name && (
                                <span className="text-gray-400 font-normal ml-1.5">({st.english_name})</span>
                              )}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-0.5">{st.phone || '--'}</div>
                          </td>

                          {/* 所属机构 */}
                          <td className="py-3 px-3 text-gray-600">
                            {st.organization_name}
                          </td>

                          {/* 剩余课时 */}
                          <td className="py-3 px-3 text-center">
                            <Badge
                              variant={
                                st.hour_level === 'critical' ? 'danger' : st.hour_level === 'warning' ? 'warning' : 'success'
                              }
                            >
                              剩 {st.remaining_hours} 节
                            </Badge>
                          </td>

                          {/* 最后上课日 */}
                          <td className="py-3 px-3 text-center text-gray-600 font-mono">
                            {st.last_class_date || <span className="text-gray-400">无上课记录</span>}
                          </td>

                          {/* 未上课天数 */}
                          <td className="py-3 px-3 text-center">
                            <span
                              className={`font-bold ${
                                st.risk_level === 'high_risk' ? 'text-danger-600' : 'text-warning-600'
                              }`}
                            >
                              {st.inactive_days} 天
                            </span>
                            <div className="mt-0.5">
                              <Badge variant={st.risk_level === 'high_risk' ? 'danger' : 'warning'}>
                                {st.risk_level === 'high_risk' ? '高危' : '关注'}
                              </Badge>
                            </div>
                          </td>

                          {/* 混合单价 (估算) */}
                          <td className="py-3 px-3 text-right text-gray-600">
                            {st.has_price ? (
                              <span>¥{st.blended_price}/节</span>
                            ) : (
                              <span className="text-gray-400">无充值记录</span>
                            )}
                          </td>

                          {/* 剩余课时价值 (估算) */}
                          <td className="py-3 px-4 text-right font-bold text-gray-800">
                            {st.has_price ? (
                              <span>¥{st.remaining_value}</span>
                            ) : (
                              <span className="text-gray-400">¥0</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* 分页控制栏 */}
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

              {/* 口径注脚说明 (D2人话版注脚) */}
              <div className="p-4 bg-gray-50/70 border-t border-gray-100 text-[11px] text-gray-500 space-y-1">
                <div className="font-semibold text-gray-600 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-primary-500" />
                  数据口径规范说明（阶段 1）：
                </div>
                <p>
                  1. <strong>未上课天数</strong>：按当前时间减去该学员最近一节已完成课程的日期（<code className="bg-gray-200 px-1 rounded">MAX(classes.date)</code>，仅限 <code className="bg-gray-200 px-1 rounded">status=&apos;completed&apos;</code>）现算，不依赖手动维护字段。未排课满 14 天进入预警，满 30 天划为高危。
                </p>
                <p>
                  2. <strong>混合单价与剩余价值</strong>：因课包表已弃用，单价采用该学员非赠送（剔除 gift）实付总额除以总课时（<code className="bg-gray-200 px-1 rounded">blended_price = paid_amount / total_hours</code>）；剩余课时价值为估算值。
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
                onClick={() => setShowCaliberModal(false)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-sm text-gray-600 leading-relaxed">
              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-primary-500"></span>
                  D2 消课收入：学员混合单价估算
                </h4>
                <p className="text-xs text-gray-600">
                  由于已弃用课包概念，消课单价按学员累计实付总额（非 gift）除以累计总课时（students.total_hours）计算混合单价；已完课课时 classes.hours 已含 25 分钟课 0.66 系数，禁止再次折算。
                </p>
                <p className="text-xs text-amber-700 font-medium">
                  诚实披露规则：无单价学员（total_hours=0 或仅有赠送课时）的消课单独汇总为 unpriced_hours 披露，收入记 0，严禁用全站均价顶替；试听课 hours=0 不产生消课收入；走机构结算的学员按结算单应收核算，不并入个人消课；现网学员均为个人课时包，按个人混合单价核算。
                </p>
              </div>

              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-indigo-500"></span>
                  D3 赠送课时：摊薄单价，不计现金
                </h4>
                <p className="text-xs text-gray-600">
                  付款方式标记为 gift 的记录金额恒为 0，不计入任何现金收入合计指标；其赠送课时进入学员总课时分母，自然摊薄后续消课的混合单价。收款看板中单独陈列 gift 笔数与课时数。
                </p>
              </div>

              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                  D4 教师课酬：PHP 按月锁定汇率折算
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
                  D5 课时调整与退款：按发生期冲减，估算披露
                </h4>
                <p className="text-xs text-gray-600">
                  系统内退费通过 hour_changes 的调减流水（type=&apos;adjust&apos;, amount&lt;0）体现。负向调整估算金额为 |调减课时| × 学员当前混合单价。
                </p>
                <p className="text-xs text-gray-800 font-semibold bg-white p-2 rounded border border-gray-200">
                  注脚原文：「退款按发生期计入；系统未记录实际退款金额，此处为按混合单价的估算。」
                </p>
              </div>

              <div className="p-4 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-purple-500"></span>
                  D6 试听转化窗口与出勤结构分母
                </h4>
                <p className="text-xs text-gray-600">
                  <strong>试听转化 30 天窗口</strong>：以学员首节试听课（is_trial=1）所在日期为基准，30 天内（含第 30 天）产生首笔有效正向充值（非 gift 且 hours &gt; 0）判定为转化。
                </p>
                <p className="text-xs text-gray-600">
                  <strong>出勤结构分母定义（阶段 C 写死口径）</strong>：出勤统计分母为期间内排课日期落入区间的全部正课节数（COUNT(*)，含 completed、absent、cancelled 以及 scheduled 待上课）；试听课（is_trial=1）单独计数，不计入正课出勤分母。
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
