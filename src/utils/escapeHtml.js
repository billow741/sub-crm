// HTML 转义（包A：评估报告打印窗存储型 XSS 修复）。
// 凡拼进 document.write / innerHTML 的用户可写字段（教师评估、学生/教师名）必须经此转义。
const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(s) {
  if (s == null) return '';
  return String(s).replace(/[&<>"']/g, (c) => ESCAPE_MAP[c]);
}
export const newIdempotencyKey = (prefix) =>
  `${prefix}-${window.crypto?.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
