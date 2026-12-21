/**
 * TeacherShare 纯函数（HUB-003 分身产出 TS 转 JS，逻辑原样保留）。
 * 拆到 utils 是为过 react-refresh only-export-components，与 HUB-004/005 先例一致。
 */

/**
 * 只放行 http(s) 与站内相对路径，挡住 javascript: 等不安全协议。
 * 反斜杠一律拒绝：浏览器会把 "/\evil.com"、"\/evil.com"、"/\/evil.com"
 * 等解析为站外地址（等价于协议相对 URL），不能只查 "//" 前缀。
 * 控制字符（含制表符/换行）一律拒绝：浏览器会剥除它们，
 * "/<TAB>/evil.com" 同样会被拼成 "//evil.com"。
 */
export function safeShareUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.includes('\\')) return null;
  // eslint-disable-next-line no-control-regex -- 安全校验：控制字符必须拒绝（见上）
  if (/[\u0000-\u0020\u007f]/.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  return null;
}

/** 可解析的日期按北京时间格式化；解析不了的非空字符串原样保留；空值返回 null。 */
export function formatShareDate(createdAt) {
  if (typeof createdAt !== 'string') return null;
  const trimmed = createdAt.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return trimmed;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function cleanShareText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}
