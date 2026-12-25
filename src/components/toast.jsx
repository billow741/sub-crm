/**
 * toast.jsx — CRM toast 桥接层（隔离产出，未接生产，替换现文件）。
 *
 * 硬约束落实：
 * - showToast(message, type) 签名与全站调用点零改动；
 * - Sonner 不进主包：ToastHost 动态 import SonnerHost（独立 chunk，
 *   首屏后加载），本文件静态依赖只有 react 与纯逻辑队列；
 * - 宿主未就绪时 showToast 入队（上限 20，溢出丢最旧），
 *   就绪后按序补发，首屏立即 toast 不丢；
 * - 动态 import 失败降级：console.error + 极简手写兜底渲染
 *   （右下角/三色/手动关/时长对齐），不白屏、toast 不静默丢。
 *   取舍：兜底约几十行进主包（远小于 sonner 本体），换失败时
 *   仍有可见反馈；若 Echo 更在意主包字节，可删 FallbackHost
 *   只留 console.error，但失败期间 toast 将不可见。
 *
 * 事件机制：不再派发 window CustomEvent，改模块内队列+handler 注册，
 * 避免宿主未挂载时事件无人监听而丢失（旧机制的固有风险）。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { createToastQueue, normalizeToast } from "./toastQueueModel.js";

const queue = createToastQueue();
let activeHandler = null;

/** 全站调用签名不变：showToast(message, type='info'|'success'|'error')。 */
export function showToast(message, type = "info") {
  const item = normalizeToast(message, type);
  if (!item) return;
  if (activeHandler) {
    activeHandler(item);
    return;
  }
  queue.enqueue(item.message, item.type);
}

function registerHandler(handler) {
  activeHandler = handler;
  if (!handler) return;
  for (const item of queue.drain()) {
    handler(item);
  }
}

const FALLBACK_COLORS = {
  success: "bg-green-600",
  error: "bg-red-600",
  info: "bg-gray-800",
};

/** 动态 import 失败时的极简兜底宿主，行为对齐现站手写 toast。 */
function FallbackHost() {
  const [items, setItems] = useState([]);
  const nextId = useRef(0);

  useEffect(() => {
    const handler = (item) => {
      const id = ++nextId.current;
      setItems((prev) => [...prev, { ...item, id }]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((entry) => entry.id !== id));
      }, item.duration);
    };
    registerHandler(handler);
    return () => registerHandler(null);
  }, []);

  return (
    <div className="fixed right-4 bottom-4 z-[9999] flex flex-col gap-2">
      {items.map((item) => (
        <div
          key={item.id}
          role="status"
          className={`flex items-start gap-3 rounded-lg px-4 py-3 text-sm text-white shadow-lg ${FALLBACK_COLORS[item.type]}`}
        >
          <span className="whitespace-pre-line">{item.message}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() =>
              setItems((prev) => prev.filter((entry) => entry.id !== item.id))
            }
            className="shrink-0 opacity-80 hover:opacity-100"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * ToastHost：App.jsx 挂载一次、零改动。挂载后动态加载 Sonner 宿主；
 * 加载完成前 showToast 排队，完成后按序补发；加载失败切兜底渲染。
 */
export function ToastHost() {
  const [Host, setHost] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    import("./SonnerHost.jsx")
      .then((mod) => {
        if (!cancelled) setHost(() => mod.default);
      })
      .catch((error) => {
        console.error("[toast] Sonner 宿主加载失败，启用兜底渲染", error);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleReady = useCallback((handler) => {
    registerHandler(handler);
  }, []);

  if (failed) return <FallbackHost />;
  if (!Host) return null;
  return <Host onReady={handleReady} />;
}
