/**
 * SonnerHost.jsx — Sonner 宿主（隔离产出，未接生产）。
 *
 * 本文件只被 toast.jsx 动态 import，sonner 本体与样式只进独立 chunk，
 * 不进主包。样式：sonner 2.0.8 包内 exports 暴露 ./dist/styles.css，
 * 须显式 import（JS 本体不自带注入），写在这里随宿主 chunk 加载。
 *
 * 样式取舍：richColors（success 绿/error 红/info 默认）贴现站三色口径，
 * 不再自定义 class 逐项调色；closeButton 保留手动关，position 右下角。
 */
import { useEffect } from "react";
import { Toaster, toast } from "sonner";
import "sonner/dist/styles.css";

/**
 * props.onReady(handler)：挂载后把派发函数交回 toast.jsx 桥接层，
 * 桥接层据此补发排队 toast 并切换为直发；卸载时 onReady(null) 注销，
 * 之后 showToast 重新排队不丢。message 的 pre-line 由 toastOptions
 * className 保留现站多行文案行为。
 */
export default function SonnerHost({ onReady }) {
  useEffect(() => {
    const handler = ({ message, type, duration }) => {
      const options = { duration };
      if (type === "success") toast.success(message, options);
      else if (type === "error") toast.error(message, options);
      else toast.info(message, options);
    };
    onReady?.(handler);
    return () => onReady?.(null);
  }, [onReady]);

  return (
    <Toaster
      position="bottom-right"
      richColors
      closeButton
      toastOptions={{ className: "whitespace-pre-line" }}
    />
  );
}
