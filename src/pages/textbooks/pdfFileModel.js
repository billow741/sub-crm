/**
 * pdfFileModel.js — 教材 PDF 选文件纯逻辑（隔离产出，未接生产）。
 * 零依赖、纯函数；不做 pdfjs/上传，只判类型、映射拒绝文案、格式化大小。
 */

/**
 * 是否 PDF 文件。定版口径（不是简单的「有一即可」）：
 * - type 为 application/pdf → true（扩展名被改也认，内容类型优先）；
 * - 扩展名 .pdf（大小写不敏感）且 type 为空或 application/octet-stream
 *   → true（部分浏览器/系统对 PDF 给空 type，靠扩展名放行）；
 * - 扩展名 .pdf 但 type 是明确的其它类型（如 image/png）→ false
 *   （疑似改名伪装，拒绝比让 pdfjs 切页时才报错更早、更清楚）；
 * - 其余 → false。最终内容真伪由 pdfjs 切页把关，本函数只做选文件层过滤。
 */
export function isPdfFile(fileLike) {
  if (!fileLike || typeof fileLike !== "object") return false;
  const type = String(fileLike.type ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (type === "application/pdf") return true;
  const name = String(fileLike.name ?? "").trim();
  const hasPdfExt = /\.pdf$/i.test(name);
  if (!hasPdfExt) return false;
  return type === "" || type === "application/octet-stream";
}

/**
 * react-dropzone fileRejections → 中文一句话。
 * 优先级：多文件 > 类型不对 > 大小问题 > 未知。
 * 本试点不设大小上限，file-too-large 只作防御映射。
 */
export function rejectionMessage(rejections) {
  const list = Array.isArray(rejections) ? rejections : [];
  if (list.length === 0) return "";
  const codes = list.flatMap((item) =>
    Array.isArray(item?.errors)
      ? item.errors.map((error) => error?.code).filter(Boolean)
      : [],
  );
  if (list.length > 1 || codes.includes("too-many-files")) {
    return "一次只能选择一本 PDF，请只拖入一个文件";
  }
  if (codes.includes("file-invalid-type")) {
    return "只支持 PDF 文件";
  }
  if (codes.includes("file-too-large")) {
    return "文件太大了，请换一本 PDF";
  }
  if (codes.includes("file-too-small")) {
    return "文件是空的，请重新选择 PDF";
  }
  return "文件无法接受，请重新选择 PDF";
}

const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"];

/**
 * 文件大小显示：1024 进制，一位小数（整数不带 .0）。
 * 0 → "0 B"；非法（负数/非有限）→ "—"，不编数。
 */
export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = value >= 100 ? String(Math.round(value)) : value.toFixed(1);
  return `${text.replace(/\.0$/, "")} ${SIZE_UNITS[unit]}`;
}
