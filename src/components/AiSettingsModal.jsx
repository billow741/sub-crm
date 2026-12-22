import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Play, Save, Sparkles, Trash2 } from 'lucide-react';
import Modal from './Modal';
import PasswordInput from './PasswordInput';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { showToast } from './toast';
import { aiSettingsOps } from '../store/api';

/**
 * AiSettingsModal — AI 设置弹窗，按 scope 分两份独立配置（2026-12-22 双配置）。
 *
 * scope=textbooks（教材库，管教材提取）与 scope=stage-reports（智能教研，
 * 管阶段报告生成）各一份服务端配置（GET/PUT/DELETE /settings/ai/:scope，
 * POST /settings/ai/:scope/test），保存/清除只影响本处，不影响另一处；
 * 两个入口打开同一组件但 scope 不同，表单互不串值（每次打开按本 scope
 * 重新加载，服务端回读 scope 不符即报错停显）。
 * API Key 只写不读：服务端永不回显，输入框留空 = 保留已存密钥，
 * 更换接口地址时必须填新密钥（不把已存密钥发往新地址，测试/保存同守卫）。
 * 旧版教材页存在浏览器 localStorage 的 sb_llm_config 打开时直接清理、不迁移。
 */

const SCOPE_META = {
  textbooks: {
    title: '教材库 AI 设置', place: '教材库', usage: '教材提取',
    other: '智能教研', otherUsage: '阶段报告生成',
  },
  'stage-reports': {
    title: '智能教研 AI 设置', place: '智能教研', usage: '阶段报告生成',
    other: '教材库', otherUsage: '教材提取',
  },
};

const PRESETS = [
  { id: 'nvidia', name: 'NVIDIA NIM', baseUrl: 'https://integrate.api.nvidia.com/v1', model: 'minimaxai/minimax-m3.1-flash' },
  { id: 'gemini', name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.0-flash' },
  { id: 'zhipu', name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4v-flash' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'qwen', name: '阿里通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-vl-plus' },
];

const SOURCE_META = {
  database: { label: '服务端保存', variant: 'success' },
  environment: { label: '环境变量', variant: 'warning' },
  none: { label: '未配置', variant: 'danger' },
};

const inputCls = 'w-full min-w-0 px-3.5 py-2 text-sm border border-gray-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-gray-50 disabled:text-gray-400';
const labelCls = 'block text-xs font-bold text-gray-700 mb-1.5';

// updated_at 可能是 ISO 或 SQLite datetime('now') 的 "YYYY-MM-DD HH:MM:SS"（UTC）
function fmtUpdatedAt(v) {
  if (!v) return '';
  const s = String(v).trim();
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return s;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(d).replace(/\//g, '-');
}

export default function AiSettingsModal({ scope, onClose, onChanged }) {
  const meta = SCOPE_META[scope] || {
    title: 'AI 设置', place: '本处', usage: '本处功能', other: '另一处', otherUsage: '另一处功能',
  };
  const [settings, setSettings] = useState(null); // GET /settings/ai/:scope 的 data
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState(''); // 只写不读，永不回显已存密钥
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [result, setResult] = useState(null); // {kind:'success'|'error', text}

  const busy = testing || saving || clearing;
  const loaded = settings != null;
  const encryptionReady = settings?.encryption_ready !== false;
  const sourceMeta = SOURCE_META[settings?.source] || SOURCE_META.none;
  const endpointChanged = loaded && baseUrl.trim() !== String(settings.base_url || '').trim();
  const needsKeyForEndpoint = endpointChanged && !!settings?.api_key_set && !apiKey.trim();
  const needsKeyInitial = loaded && !settings?.api_key_set && !apiKey.trim();

  // Modal 的焦点陷阱依赖 onClose 身份稳定：用 ref 守 busy，避免输入时重跑聚焦
  const busyRef = useRef(false);
  busyRef.current = busy;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const handleClose = useCallback(() => {
    if (!busyRef.current) onCloseRef.current();
  }, []);

  const applySettings = useCallback((data) => {
    setSettings(data || null);
    setBaseUrl(data?.base_url || '');
    setModel(data?.model || '');
    setApiKey('');
  }, []);

  // 服务端回读的 scope 必须与当前入口一致，不符即报错停显，绝不串配置
  const assertScope = useCallback((data) => {
    if (data?.scope && data.scope !== scope) {
      throw new Error(`服务端返回的配置范围（${data.scope}）与当前入口（${scope}）不一致，已停止显示以免串配置。`);
    }
    return data;
  }, [scope]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    // 先清空上一份表单，切换入口/scope 时不残留另一处的填写值
    setSettings(null);
    setBaseUrl('');
    setModel('');
    setApiKey('');
    setResult(null);
    setConfirmClear(false);
    try {
      applySettings(assertScope(await aiSettingsOps.get(scope)));
    } catch (e) {
      setSettings(null);
      setLoadError(e?.message || 'AI 配置加载失败');
    } finally {
      setLoading(false);
    }
  }, [applySettings, assertScope, scope]);

  useEffect(() => {
    // 旧本地偏好清理：不迁移其中的任何值（密钥更不迁移），配置以服务端为准
    try { localStorage.removeItem('sb_llm_config'); } catch { /* 隐私模式等场景忽略 */ }
    load();
  }, [load]);

  const editField = (setter) => (e) => {
    setter(e.target.value);
    setResult(null);
  };

  const validate = (action) => {
    if (!loaded) return `${meta.place} AI 配置尚未加载成功，请先重试加载。`;
    if (!baseUrl.trim()) return '请填写 Base URL。';
    if (!/^https:\/\//i.test(baseUrl.trim())) return 'Base URL 须为 https:// 开头的公网接口地址。';
    if (!model.trim()) return '请填写模型名称。';
    if (needsKeyForEndpoint) return `已更换接口地址：${action}前请填写新接口的 API Key（不会把已存密钥发往新地址）。`;
    if (needsKeyInitial) return `尚未设置 API Key：请填写后再${action}。`;
    return '';
  };

  const buildBody = () => ({
    base_url: baseUrl.trim(),
    model: model.trim(),
    // 留空不下发 api_key = 保留已存密钥
    ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
  });

  const handleTest = async () => {
    const err = validate('测试');
    if (err) { setResult({ kind: 'error', text: err }); return; }
    setTesting(true);
    setResult(null);
    try {
      const res = await aiSettingsOps.test(scope, buildBody());
      if (res?.ok === false) {
        setResult({ kind: 'error', text: `测试连接失败：${res.message || '接口未返回成功'}` });
        return;
      }
      const latency = res?.latency_ms ?? res?.elapsed_ms;
      setResult({
        kind: 'success',
        text: `连接成功：模型 ${res?.model || model.trim()}${latency != null ? `，耗时 ${latency} ms` : ''}。保存后只生效于${meta.place}（${meta.usage}），不影响${meta.other}。`,
      });
    } catch (e) {
      setResult({ kind: 'error', text: `测试连接失败：${e?.message || e}` });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!encryptionReady) return; // 按钮已禁用，双保险
    const err = validate('保存');
    if (err) { setResult({ kind: 'error', text: err }); return; }
    setSaving(true);
    setResult(null);
    try {
      const res = assertScope(await aiSettingsOps.save(scope, buildBody()));
      // PUT 返回更新后配置则直接用（缺字段按「已存入服务端」补齐），
      // 否则回读 GET 确认生效状态，不假成功
      const fresh = (res && (res.source || res.base_url !== undefined))
        ? {
          ...res,
          scope: res.scope ?? scope,
          configured: res.configured ?? true,
          source: res.source ?? 'database',
          base_url: res.base_url ?? baseUrl.trim(),
          model: res.model ?? model.trim(),
          api_key_set: res.api_key_set ?? true,
          encryption_ready: res.encryption_ready ?? settings?.encryption_ready,
        }
        : assertScope(await aiSettingsOps.get(scope));
      applySettings(fresh); // 含清空密钥输入
      setConfirmClear(false);
      setResult({
        kind: 'success',
        text: `已保存并生效：${meta.place}现在用这份配置（模型 ${fresh?.model || model.trim()}），只影响${meta.usage}，${meta.other}的配置不受影响。`,
      });
      showToast(`${meta.place} AI 设置已保存，只生效于${meta.place}，不影响${meta.other}`, 'success');
      onChanged?.(fresh);
    } catch (e) {
      setResult({ kind: 'error', text: `保存失败：${e?.message || e}。配置未改动。` });
      showToast(`${meta.place} AI 设置保存失败：${e?.message || e}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    setResult(null);
    try {
      await aiSettingsOps.remove(scope);
      const fresh = assertScope(await aiSettingsOps.get(scope));
      applySettings(fresh);
      setConfirmClear(false);
      const text = fresh?.source === 'environment'
        ? `已清除${meta.place}服务端保存的配置，已回落环境变量配置。${meta.other}的配置不受影响。`
        : `已清除${meta.place}服务端保存的配置，当前${meta.place}未配置 AI。${meta.other}的配置不受影响。`;
      setResult({ kind: 'success', text });
      showToast(text, 'success');
      onChanged?.(fresh);
    } catch (e) {
      setResult({ kind: 'error', text: `清除失败：${e?.message || e}。配置未改动。` });
      showToast(`清除${meta.place} AI 配置失败：${e?.message || e}`, 'error');
    } finally {
      setClearing(false);
    }
  };

  const applyPreset = (preset) => {
    setBaseUrl(preset.baseUrl);
    setModel(preset.model);
    setResult(null);
  };

  return (
    <Modal open onClose={handleClose} title={meta.title} maxWidth="max-w-2xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-start gap-3">
          <div className="w-9 h-9 shrink-0 bg-indigo-100 rounded-xl flex items-center justify-center text-indigo-700 border border-indigo-200">
            <Sparkles className="w-5 h-5" aria-hidden="true" />
          </div>
          <p className="flex-1 min-w-[200px] text-sm text-gray-600 leading-relaxed">
            只影响{meta.place}的{meta.usage}，保存后立即生效；{meta.other}（{meta.otherUsage}）用另一份独立配置，不受影响。
          </p>
          {loading
            ? <Badge variant="default" className="shrink-0">加载中</Badge>
            : loaded && (
              <Badge variant={sourceMeta.variant} className="shrink-0">
                来源：{sourceMeta.label}
              </Badge>
            )}
        </div>

        {loaded && !encryptionReady && (
          <div className="flex items-start gap-2 bg-danger-50 border border-danger-200 text-danger-700 text-sm rounded-xl px-4 py-3" role="alert">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              服务端加密密钥尚未就绪：部署注入加密密钥后才可保存 AI 配置，当前{meta.place}保存已禁用。
              在此之前仍可测试连接（测表单填写的接口与密钥）。
            </span>
          </div>
        )}

        {loadError && (
          <div className="flex flex-wrap items-center gap-3 bg-danger-50 border border-danger-200 text-danger-700 text-sm rounded-xl px-4 py-3" role="alert">
            <span className="flex-1 min-w-[200px]">{meta.place} AI 配置加载失败：{loadError}</span>
            <Button variant="outline" size="sm" onClick={load} disabled={loading} className="bg-white shrink-0">
              重试加载
            </Button>
          </div>
        )}

        {loading && !loaded ? (
          <p className="flex items-center gap-2 text-sm text-gray-500 py-6 justify-center">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            正在加载{meta.place}服务端 AI 配置…
          </p>
        ) : (
          <>
            <div>
              <span className={labelCls}>常用接口（点击填入地址与模型）</span>
              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p)}
                    disabled={busy || !loaded}
                    className={`text-xs px-2.5 py-1.5 rounded-lg border transition-colors disabled:opacity-50 ${
                      baseUrl.trim() === p.baseUrl
                        ? 'bg-indigo-50 border-indigo-500 text-indigo-700 font-bold'
                        : 'bg-white border-gray-200 text-gray-600 hover:border-indigo-300 hover:bg-gray-50'
                    }`}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor={`ai-settings-${scope}-base-url`} className={labelCls}>Base URL（接口地址）</label>
              <input
                id={`ai-settings-${scope}-base-url`}
                type="text"
                value={baseUrl}
                onChange={editField(setBaseUrl)}
                placeholder="如 https://integrate.api.nvidia.com/v1"
                autoComplete="off"
                spellCheck={false}
                disabled={busy || !loaded}
                className={inputCls}
              />
            </div>

            <div>
              <label htmlFor={`ai-settings-${scope}-model`} className={labelCls}>模型名称</label>
              <input
                id={`ai-settings-${scope}-model`}
                type="text"
                value={model}
                onChange={editField(setModel)}
                placeholder="如 minimaxai/minimax-m3.1-flash"
                autoComplete="off"
                spellCheck={false}
                disabled={busy || !loaded}
                className={inputCls}
              />
            </div>

            <div>
              <label htmlFor={`ai-settings-${scope}-api-key`} className={labelCls}>API Key（密钥）</label>
              <PasswordInput
                id={`ai-settings-${scope}-api-key`}
                value={apiKey}
                onChange={editField(setApiKey)}
                placeholder={settings?.api_key_set
                  ? '已设置（留空保留已存密钥，填入则更换）'
                  : '未设置，请输入 API Key'}
                autoComplete="new-password"
                spellCheck={false}
                disabled={busy || !loaded}
                className={inputCls}
              />
              <p className="text-xs text-gray-400 mt-1.5 leading-relaxed">
                {settings?.api_key_set
                  ? '已存密钥加密保存在服务端、不会回显；留空保留，填入则更换。更换接口地址时必须填新密钥。'
                  : '密钥加密保存在服务端，不会回显。'}
              </p>
              {needsKeyForEndpoint && (
                <p className="text-xs text-warning-700 mt-1.5 flex items-start gap-1" role="alert">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                  已更换接口地址：测试/保存前请填写新接口的 API Key，不会把已存密钥发往新地址。
                </p>
              )}
            </div>

            {loaded && settings.updated_at && (
              <p className="text-xs text-gray-400">最近保存：{fmtUpdatedAt(settings.updated_at)}</p>
            )}
          </>
        )}

        {result && (
          <div
            role={result.kind === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-2 text-sm rounded-xl px-4 py-3 border break-words ${
              result.kind === 'success'
                ? 'bg-success-50 border-success-200 text-success-800'
                : 'bg-danger-50 border-danger-200 text-danger-800'
            }`}
          >
            {result.kind === 'success'
              ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              : <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />}
            <span className="flex-1 min-w-0">{result.text}</span>
          </div>
        )}

        {confirmClear && (
          <div className="bg-danger-50 border border-danger-200 rounded-xl px-4 py-3 space-y-3" role="alert">
            <p className="text-sm text-danger-800">
              确定清除{meta.place}服务端保存的 AI 配置？清除后{meta.place}回落环境变量配置（若有）；{meta.other}的配置不受影响。
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" size="sm" onClick={handleClear} disabled={busy} className="whitespace-nowrap">
                {clearing
                  ? <Loader2 size={14} className="mr-1.5 animate-spin" aria-hidden="true" />
                  : <Trash2 size={14} className="mr-1.5" aria-hidden="true" />}
                {clearing ? '正在清除…' : '确认清除'}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmClear(false)} disabled={busy} className="whitespace-nowrap">
                取消
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-4">
          <Button
            variant="outline"
            onClick={handleTest}
            disabled={busy || !loaded}
            className="border-indigo-300 text-indigo-700 hover:bg-indigo-50 bg-white whitespace-nowrap flex-1 sm:flex-none"
          >
            {testing
              ? <Loader2 size={15} className="mr-1.5 animate-spin" aria-hidden="true" />
              : <Play size={15} className="mr-1.5" aria-hidden="true" />}
            {testing ? '正在测试…' : '测试连接'}
          </Button>
          {loaded && settings.source === 'database' && !confirmClear && (
            <Button
              variant="outline"
              onClick={() => { setConfirmClear(true); setResult(null); }}
              disabled={busy}
              className="border-danger-200 text-danger-600 hover:bg-danger-50 bg-white whitespace-nowrap flex-1 sm:flex-none"
            >
              <Trash2 size={15} className="mr-1.5" aria-hidden="true" />
              清除服务端配置
            </Button>
          )}
          <div className="flex gap-2 flex-1 sm:flex-none sm:ml-auto">
            <Button variant="ghost" onClick={handleClose} disabled={busy} className="whitespace-nowrap flex-1 sm:flex-none">
              取消
            </Button>
            <Button
              onClick={handleSave}
              disabled={busy || !loaded || !encryptionReady}
              className="bg-indigo-600 hover:bg-indigo-700 whitespace-nowrap flex-1 sm:flex-none"
            >
              {saving
                ? <Loader2 size={15} className="mr-1.5 animate-spin" aria-hidden="true" />
                : <Save size={15} className="mr-1.5" aria-hidden="true" />}
              {saving ? '正在保存…' : '保存并生效'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
