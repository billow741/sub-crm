import { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { Smartphone, Copy, Check, Link2, Loader2, RefreshCw } from 'lucide-react';
import { appBindOps } from '../store/api';
import { Card } from './ui/Card';
import { Button } from './ui/Button';

const APP_BIND_URL_PREFIX = 'https://app.sunnybridge.qzz.io/#/profile?bind_code=';

function formatExpiresAt(dateStr) {
  if (!dateStr) return '—';
  let isoStr = String(dateStr).trim();
  if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(isoStr)) {
    isoStr = isoStr.replace(' ', 'T') + 'Z';
  }
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return String(dateStr);
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function legacyCopy(text) {
  const previousFocus = document.activeElement;
  const field = Object.assign(document.createElement('textarea'), { value: text });
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}

export default function AppBindCard({ studentId, className = '' }) {
  const [bindInfo, setBindInfo] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [copyFeedback, setCopyFeedback] = useState({ target: null, status: null, announcement: '' });

  const requestSeqRef = useRef(0);
  const copyTimerRef = useRef(null);
  const lastAnnouncementRef = useRef('');

  useEffect(() => {
    requestSeqRef.current += 1;
    setBindInfo(null);
    setQrDataUrl('');
    setError('');
    setGenerating(false);
    setCopyFeedback({ target: null, status: null, announcement: '' });
  }, [studentId]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const announceCopy = (target, ok) => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    let message = ok
      ? (target === 'code' ? '绑定码已复制' : '绑定链接已复制')
      : '复制失败，请手动复制';
    if (message === lastAnnouncementRef.current) {
      message += '\u00A0';
    }
    lastAnnouncementRef.current = message;
    setCopyFeedback({
      target,
      status: ok ? 'copied' : 'failed',
      announcement: message,
    });
    copyTimerRef.current = setTimeout(() => {
      setCopyFeedback({ target: null, status: null, announcement: '' });
    }, 2000);
  };

  const handleCopy = async (text, target) => {
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else if (!legacyCopy(text)) {
        throw new Error('Copy failed');
      }
      announceCopy(target, true);
    } catch {
      if (legacyCopy(text)) {
        announceCopy(target, true);
      } else {
        announceCopy(target, false);
      }
    }
  };

  const handleGenerate = async () => {
    if (!studentId || generating) return;
    const seq = ++requestSeqRef.current;
    setGenerating(true);
    setError('');

    try {
      const data = await appBindOps.createBindCode(studentId);
      const code = data?.code;
      if (!code) {
        throw new Error('生成绑定码失败，请稍后重试');
      }
      const bindUrl = `${APP_BIND_URL_PREFIX}${encodeURIComponent(code)}`;
      const qrUrl = await QRCode.toDataURL(bindUrl, {
        width: 160,
        margin: 1,
        errorCorrectionLevel: 'M',
      });
      if (seq !== requestSeqRef.current) return;
      setBindInfo({
        code,
        expiresAt: data.expires_at,
        bindUrl,
      });
      setQrDataUrl(qrUrl);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(err?.message || '生成绑定码失败，请稍后重试');
    } finally {
      if (seq === requestSeqRef.current) {
        setGenerating(false);
      }
    }
  };

  return (
    <Card className={`p-6 ${className}`} data-testid="app-bind-card">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary-50 border border-primary-100 flex items-center justify-center shrink-0 text-primary-600">
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-gray-900 text-base">App 绑定（学伴）</h3>
            <p className="text-sm text-gray-500 mt-0.5">
              生成绑定码发给家长，家长在 App 个人页输入或扫码即可绑定，课后练习自动同步
            </p>
          </div>
        </div>

        <Button
          variant="primary"
          size="md"
          onClick={handleGenerate}
          disabled={generating}
          data-testid="app-bind-generate-btn"
          className="shrink-0"
        >
          {generating ? (
            <>
              <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
              生成中...
            </>
          ) : (
            <>
              <RefreshCw className="w-4 h-4 mr-1.5" />
              生成绑定码
            </>
          )}
        </Button>
      </div>

      {error && (
        <p className="mt-3 text-xs text-danger-600 font-medium" role="alert" data-testid="app-bind-error">
          {error}
        </p>
      )}

      {bindInfo && (
        <div className="mt-5 pt-5 border-t border-gray-100 flex flex-col sm:flex-row items-start sm:items-center gap-6">
          <div className="shrink-0 bg-white p-2 rounded-xl border border-gray-200 shadow-2xs">
            <img
              src={qrDataUrl}
              alt={`学伴 App 绑定二维码（绑定码 ${bindInfo.code}）`}
              className="w-32 h-32 block"
              data-testid="app-bind-qr"
            />
          </div>

          <div className="flex-1 min-w-0 space-y-3">
            <div>
              <div className="text-xs font-medium text-gray-500 mb-1">6 位绑定码</div>
              <div
                className="text-3xl font-bold font-mono tracking-[0.25em] text-gray-900 select-all"
                data-testid="app-bind-code"
              >
                {bindInfo.code}
              </div>
              <div className="text-xs text-gray-500 mt-1.5">
                有效期至：<span className="font-medium text-gray-700">{formatExpiresAt(bindInfo.expiresAt)}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleCopy(bindInfo.code, 'code')}
                data-testid="app-bind-copy-code"
                className="border-primary-200 text-primary-700 bg-primary-50/70 hover:bg-primary-100"
              >
                {copyFeedback.target === 'code' && copyFeedback.status === 'copied' ? (
                  <>
                    <Check className="w-3.5 h-3.5 mr-1.5 text-success-600" />
                    已复制
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 mr-1.5" />
                    复制绑定码
                  </>
                )}
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={() => handleCopy(bindInfo.bindUrl, 'link')}
                data-testid="app-bind-copy-link"
              >
                {copyFeedback.target === 'link' && copyFeedback.status === 'copied' ? (
                  <>
                    <Check className="w-3.5 h-3.5 mr-1.5 text-success-600" />
                    已复制
                  </>
                ) : (
                  <>
                    <Link2 className="w-3.5 h-3.5 mr-1.5" />
                    复制链接
                  </>
                )}
              </Button>

              <span role="status" className="text-xs text-danger-600">
                {copyFeedback.status === 'failed' ? copyFeedback.announcement : ''}
                <span className="sr-only">
                  {copyFeedback.status === 'copied' ? copyFeedback.announcement : ''}
                </span>
              </span>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
