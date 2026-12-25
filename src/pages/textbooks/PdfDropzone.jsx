/**
 * PdfDropzone.jsx — 教材向导 PDF 上传区纯展示组件（隔离产出，未接生产）。
 *
 * 只做选文件层：拖拽/点击/键盘选择、类型与多文件拒绝提示。
 * 不写 pdfjs 切页/上传/后端逻辑；选中文件经 onFile(file) 交回 Echo。
 * react-dropzone 20.2.3：accept 只认 application/pdf + .pdf，
 * multiple:false，不设大小上限（整本教材 PDF 可很大）。
 */
import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";

import { formatFileSize, rejectionMessage } from "./pdfFileModel.js";

/**
 * props:
 * - onFile(file)：选中合法 PDF 时回调（单个 File 对象）
 * - onReject(message)：可选，拒绝时回调中文一句话（组件内同时显示）
 * - disabled：不可点不可拖
 * - busyLabel：非空时显示忙碌文案并禁用交互（如「正在切页识别…」）
 * - fileLabel：已选文件名+页数文案，null 时显示默认提示
 * - hint：默认提示文案，缺省「拖入 PDF，或点击选择」
 * - selectedFile：可选，已选 File 对象，仅用于显示大小（formatFileSize）
 */
export function PdfDropzone({
  onFile,
  onReject,
  disabled = false,
  busyLabel = null,
  fileLabel = null,
  hint = "拖入 PDF，或点击选择",
  selectedFile = null,
}) {
  const [error, setError] = useState("");
  const busy = Boolean(busyLabel);
  const locked = disabled || busy;

  const handleAccepted = useCallback(
    (acceptedFiles) => {
      const file = acceptedFiles?.[0];
      if (!file) return;
      setError("");
      onFile?.(file);
    },
    [onFile],
  );

  const handleRejected = useCallback(
    (fileRejections) => {
      const message = rejectionMessage(fileRejections);
      setError(message);
      if (message) onReject?.(message);
    },
    [onReject],
  );

  const { getRootProps, getInputProps, isDragActive, isDragReject } =
    useDropzone({
      accept: { "application/pdf": [".pdf"] },
      multiple: false,
      disabled: locked,
      onDropAccepted: handleAccepted,
      onDropRejected: handleRejected,
    });

  const stateClass = isDragReject
    ? "border-red-400 bg-red-50 text-red-600"
    : isDragActive
      ? "border-primary-600 bg-[#e3f0ff] text-primary-700"
      : "border-[#9fc3ea] bg-[#f2f8ff] text-primary-700";

  return (
    <div>
      <div
        {...getRootProps({
          role: "button",
          "aria-label": "选择教材 PDF 文件，可拖入或点击选择",
          "aria-disabled": locked || undefined,
          className: `rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${stateClass} ${
            locked
              ? "cursor-not-allowed opacity-60"
              : "cursor-pointer hover:border-primary-600"
          } focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600`,
        })}
      >
        <input {...getInputProps()} />
        {busy ? (
          <p className="text-sm font-medium">{busyLabel}</p>
        ) : isDragReject ? (
          <p className="text-sm font-medium">只支持 PDF 文件</p>
        ) : isDragActive ? (
          <p className="text-sm font-medium">松开即可选择这本 PDF</p>
        ) : fileLabel ? (
          <p className="break-words text-sm font-medium">
            {fileLabel}
            {selectedFile ? (
              <span className="mt-1 block text-xs font-normal opacity-80">
                {formatFileSize(selectedFile.size)} · 点击或拖入可更换
              </span>
            ) : null}
          </p>
        ) : (
          <p className="text-sm font-medium">{hint}</p>
        )}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}
