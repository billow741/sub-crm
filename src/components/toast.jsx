import { useEffect, useState } from 'react';
import { CheckCircle, AlertCircle, Info, X } from 'lucide-react';

// 极简 toast：showToast(msg, 'success'|'error'|'info')，ToastHost 在 App 挂载一次
export function showToast(message, type = 'info') {
  window.dispatchEvent(new CustomEvent('crm:toast', { detail: { message: String(message), type } }));
}

const STYLES = {
  success: 'bg-emerald-600 text-white',
  error: 'bg-rose-600 text-white',
  info: 'bg-gray-900 text-white',
};
const ICONS = { success: CheckCircle, error: AlertCircle, info: Info };

export function ToastHost() {
  const [toasts, setToasts] = useState([]);
  useEffect(() => {
    const onToast = (e) => {
      const id = Date.now() + Math.random();
      const { message, type } = e.detail || {};
      setToasts(prev => [...prev.slice(-3), { id, message, type: STYLES[type] ? type : 'info' }]);
      setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), type === 'error' ? 7000 : 4500);
    };
    window.addEventListener('crm:toast', onToast);
    return () => window.removeEventListener('crm:toast', onToast);
  }, []);
  if (!toasts.length) return null;
  return (
    <div className="fixed bottom-5 right-5 z-[100] flex flex-col gap-2 max-w-sm w-[calc(100vw-2.5rem)]" role="status" aria-live="polite">
      {toasts.map(t => {
        const Icon = ICONS[t.type];
        return (
          <div key={t.id} className={`flex items-start gap-2 px-4 py-3 rounded-xl shadow-lg text-sm whitespace-pre-line ${STYLES[t.type]}`}>
            <Icon className="w-4 h-4 mt-0.5 shrink-0" />
            <span className="flex-1">{t.message}</span>
            <button type="button" aria-label="关闭提示" onClick={() => setToasts(prev => prev.filter(x => x.id !== t.id))} className="shrink-0 opacity-80 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
