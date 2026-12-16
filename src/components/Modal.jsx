import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

// 共享弹窗（包E a11y）：role=dialog/aria-modal、Esc 关闭、打开聚焦首个可聚焦元素、
// Tab 焦点陷阱、关闭回焦触发元素。labelledBy 指向标题 id 时读屏读标题。
// 存量手写弹窗复用：Esc/焦点陷阱/打开聚焦/关闭回焦（面板需 role=dialog aria-modal）
export function useDialogA11y(open, onClose, panelRef) {
  const triggerRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    triggerRef.current = document.activeElement;
    const panel = panelRef.current;
    const focusables = () => panel
      ? [...panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
          .filter((el) => !el.disabled && el.offsetParent !== null)
      : [];
    const first = focusables().find((el) => el.tagName !== 'BUTTON' || el.dataset.autofocus) || focusables()[0];
    (first || panel)?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab') {
        const els = focusables();
        if (!els.length) return;
        const firstEl = els[0], lastEl = els[els.length - 1];
        if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
        else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      triggerRef.current?.focus?.();
    };
  }, [open, onClose, panelRef]);
}

export default function Modal({ open, onClose, title, children, maxWidth = 'max-w-lg' }) {
  const panelRef = useRef(null);
  useDialogA11y(open, onClose, panelRef);
  if (!open) return null;
  return (
    <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className={`bg-white rounded-xl shadow-xl w-full ${maxWidth} max-h-[90vh] flex flex-col overflow-hidden outline-none`}>
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
          <h2 className="text-lg font-semibold text-gray-800">{title}</h2>
          <button type="button" onClick={onClose} aria-label="关闭弹窗"
            className="text-gray-500 hover:text-gray-700 p-2 rounded-lg hover:bg-gray-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
