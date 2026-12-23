// 教材库统一请求契约：所有教材端点经此出门。
// - JSON 请求走 store request()（统一鉴权/401/错误形状，body 传对象不手写 stringify）
// - FormData / 裸 fetch 场景走 fetchChecked()：查 res.ok、解析错误体、
//   把后端报错原文抛给调用方显式呈现（如退课/无授权 403），不吞错不假成功。
// - code/单元号拼路径前统一校验+编码。
import { request, API_BASE_URL, authHeaders, notifyUnauthorized } from '../../store/api';
import { encodeBookCode, encodeUnitNum } from './textbookUtils';

export const tb = {
  listBooks: () => request('/textbooks'),
  unitsManage: (code) => request(`/textbooks/units-manage/${encodeBookCode(code)}`),
  initUnits: (code, structureType) =>
    request(`/textbooks/init-units/${encodeBookCode(code)}`, { method: 'POST', body: { structure_type: structureType } }),
  patchUnitTitle: (code, num, title) =>
    request(`/textbooks/units-manage/${encodeBookCode(code)}/${encodeUnitNum(num)}`, { method: 'PATCH', body: { unit_title: title } }),
  addUnit: (code, unitNumber, title) =>
    request(`/textbooks/units-manage/${encodeBookCode(code)}`, { method: 'POST', body: { unit_number: unitNumber, unit_title: title, lesson_count: 1 } }),
  deleteUnit: (code, num) =>
    request(`/textbooks/units-manage/${encodeBookCode(code)}/${encodeUnitNum(num)}`, { method: 'DELETE' }),
  batchDeleteUnits: (code, body) =>
    request(`/textbooks/units-manage/${encodeBookCode(code)}/batch-delete`, { method: 'POST', body }),
  getContent: (code, num) => request(`/textbooks/content/${encodeBookCode(code)}/${encodeUnitNum(num)}`),
  saveContent: (code, num, body) =>
    request(`/textbooks/content/${encodeBookCode(code)}/${encodeUnitNum(num)}`, { method: 'POST', body }),
  unitPages: (code, num) => request(`/textbooks/unit-pages/${encodeBookCode(code)}/${encodeUnitNum(num)}?_t=${Date.now()}`),
  // 单页切图删除只按受限路径（code/单元/页码），不传任意 R2 key（旧死按钮根因）。
  deletePageImg: (code, num, pageNum) =>
    request(`/textbooks/page-img/${encodeBookCode(code)}/${encodeUnitNum(num)}/${encodeUnitNum(pageNum)}`, { method: 'DELETE' }),
  clearUnitPages: (code, num) =>
    request(`/textbooks/unit-pages/${encodeBookCode(code)}/${encodeUnitNum(num)}`, { method: 'DELETE' }),
  saveBook: (editingCode, payload) =>
    editingCode
      ? request(`/textbooks/books-manage/${encodeBookCode(editingCode)}`, { method: 'PATCH', body: payload })
      : request('/textbooks/books-manage', { method: 'POST', body: payload }),
  dualReadCheck: () => request('/textbooks/dual-read-check?limit=2000'),
  orphans: () => request('/textbooks/orphans'),
  legacyUsage: () => request('/textbooks/legacy-usage'),
  flagReadiness: () => request('/textbooks/flag-readiness'),
  deleteBook: (code) => request(`/textbooks/books-manage/${encodeBookCode(code)}`, { method: 'DELETE' }),

  // 以下为 FormData / 大载荷端点，统一 fetchChecked 真校验。
  previewUnit: (code, num, formData) =>
    fetchChecked(`/textbooks/preview-unit/${encodeBookCode(code)}/${encodeUnitNum(num)}`, { method: 'POST', body: formData }),
  detectToc: (code, body) =>
    fetchChecked(`/textbooks/detect-toc/${encodeBookCode(code)}`, { method: 'POST', json: body }),
  uploadUnitSlices: (code, num, slices) =>
    fetchChecked(`/textbooks/upload-unit-slices/${encodeBookCode(code)}/${encodeUnitNum(num)}`, { method: 'POST', json: { slices } }),
  commitUnits: (code, units) =>
    fetchChecked(`/textbooks/commit-units/${encodeBookCode(code)}`, { method: 'POST', json: { units } }),
};

// 裸 fetch 统一封装：json 选项自动序列化+Content-Type；
// 非 2xx 或响应非 JSON 一律抛错（带后端 message/code/status），401 触发统一登出广播。
export async function fetchChecked(path, { method = 'GET', body, json } = {}) {
  const headers = { ...authHeaders() };
  let payload = body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(json);
  }
  const res = await fetch(`${API_BASE_URL}${path}`, { method, headers, body: payload, credentials: 'include' });
  if (res.status === 401) notifyUnauthorized();
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON 在下方按异常响应抛 */ }
  if (!res.ok) {
    const err = new Error(data?.error?.message || data?.message || `请求失败（HTTP ${res.status}）`);
    err.status = res.status;
    err.code = data?.error?.code || data?.code || '';
    throw err;
  }
  if (data === null) throw new Error('服务器响应异常（非 JSON），无法确认操作结果');
  return data;
}
