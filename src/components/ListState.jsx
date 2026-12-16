import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react';

// 列表三态统一（包C）：loading / error（带重试）/ empty 严格区分，加载失败不再假装空态。
// 用法：<ListState loading={loading} error={loadError} empty={rows.length===0}
//         emptyText="暂无数据" onRetry={load} skeleton={可选骨架}>列表本体</ListState>
// error 传字符串（错误信息）或 true；onRetry 不传则不显示重试按钮。
export default function ListState({
  loading = false,
  error = '',
  empty = false,
  emptyText = '暂无数据',
  emptyHint = '',
  loadingText = '加载中…',
  onRetry,
  skeleton = null,
  children,
}) {
  if (loading) {
    if (skeleton) return skeleton;
    return (
      <div className="p-12 text-center text-gray-400" role="status" aria-live="polite">
        <Loader2 size={24} className="animate-spin mx-auto mb-2 text-[#2E7FC2]" aria-hidden="true" />
        <p className="text-sm">{loadingText}</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-10 text-center" role="alert">
        <AlertCircle size={36} className="mx-auto mb-3 text-rose-500" aria-hidden="true" />
        <p className="font-medium text-rose-700">加载失败</p>
        {typeof error === 'string' && error && (
          <p className="text-sm text-rose-500 mt-1 break-words">{error}</p>
        )}
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#2E7FC2] hover:bg-[#1D6FB8] rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5BAADE]"
          >
            <RefreshCw size={14} aria-hidden="true" />
            重试
          </button>
        )}
      </div>
    );
  }
  if (empty) {
    return (
      <div className="p-12 text-center text-gray-400">
        <Inbox size={40} className="mx-auto mb-3 text-gray-300" aria-hidden="true" />
        <p className="text-sm">{emptyText}</p>
        {emptyHint && <p className="text-xs text-gray-400 mt-1">{emptyHint}</p>}
      </div>
    );
  }
  return children;
}
