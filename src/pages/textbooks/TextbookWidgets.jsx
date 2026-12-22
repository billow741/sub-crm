// 教材库小组件（从 Textbooks.jsx 抽出）：显式错误横幅 + 分页条。
import { AlertCircle, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';

// 加载失败显式呈现（区别于「暂无数据」空态），带重试；
// 后端报错原文直显（如无授权/退课不可下载的 403 message），不吞错。
export function LoadErrorBanner({ message, onRetry, className = '' }) {
  if (!message) return null;
  return (
    <div role="alert" className={`flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-700 ${className}`}>
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 break-words">{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-[11px] border border-red-200 bg-white px-2.5 font-bold text-red-700 hover:bg-red-100"
        >
          <RefreshCw className="h-3 w-3" /> 重试
        </button>
      )}
    </div>
  );
}

// 分页条：总数/页码/上下页，触屏可点（不依赖 hover）。
export function PaginationBar({ page, totalPages, total, onPage, unitLabel = '项' }) {
  if (totalPages <= 1) {
    return total > 0 ? <div className="px-1 py-2 text-center text-[11px] text-gray-400">共 {total} {unitLabel}</div> : null;
  }
  const btn = 'inline-flex h-10 min-w-10 items-center justify-center rounded-[11px] border border-[#e2e8f2] bg-white px-2 text-xs font-bold text-gray-700 disabled:opacity-40';
  return (
    <div className="flex items-center justify-between gap-2 px-1 py-1.5">
      <span className="text-[11px] text-gray-400">共 {total} {unitLabel}</span>
      <div className="flex items-center gap-1.5">
        <button type="button" className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="上一页">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-xs font-bold text-gray-700">{page} / {totalPages}</span>
        <button type="button" className={btn} disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label="下一页">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
