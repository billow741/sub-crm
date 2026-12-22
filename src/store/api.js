// API 配置
// 本地测试: http://127.0.0.1:8787/api/v1
// 生产环境: https://api.sunnybridge.qzz.io/api/v1
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'https://api.sunnybridge.qzz.io/api/v1';
// A方案：共享 API Key 已移除，身份只走服务端会话 token（Bearer+HttpOnly cookie）
let _sessionToken = localStorage.getItem('crm_token') || '';
export function getSessionToken(){return _sessionToken;}
export function authHeaders(extra={}){return {...(_sessionToken?{Authorization:`Bearer ${_sessionToken}`}:{}),...extra};}
// 教师门户审核 A1：管理端登录带 portal=crm，后端据此只认 admin/org（教师账号在此拒绝）；
// 前端 SessionGate 再按 /auth/me 角色弹回，双保险。
export async function login(username,password,portal){const body=portal?{username,password,portal}:{username,password};const r=await request('/auth/login',{method:'POST',body});const d=r.data||r;if(d.token){_sessionToken=d.token;localStorage.setItem('crm_token',d.token);}return d;}
// 角色不符弹回时清本地会话（不调服务端 logout，避免广播 401 把提示冲掉）
export function clearSessionToken(){_sessionToken='';localStorage.removeItem('crm_token');clearSalaryToken();_userRole='';}
export async function bindWithCode(code){const r=await request('/auth/bind',{method:'POST',body:{code}});const d=r.data||r;if(d.token){_sessionToken=d.token;localStorage.setItem('crm_token',d.token);}return d;}
export async function logout(){try{await request('/auth/logout',{method:'POST'});}catch{/* 会话已失效也照常本地登出 */}finally{_sessionToken='';localStorage.removeItem('crm_token');clearSalaryToken();clearOrgSession();_userRole='';window.dispatchEvent(new CustomEvent('crm:unauthorized',{detail:{scope:'admin',message:''}}));}}
export async function me(){const r=await request('/auth/me');return r.data||r;}
// must_change_password 可能在 data 顶层或 data.account 内，布尔或 0/1
export function mustChangePassword(d){const v=d?.must_change_password??d?.account?.must_change_password;return v===true||v===1||v==='1';}
// 改密：显式带目标账号 token（管理端会话/机构端会话），不走 request() 的机构 token 覆盖，避免改错账号
export async function changePassword(oldPassword,newPassword,token=''){
  const t=token||_sessionToken;
  const response=await fetch(`${API_BASE_URL}/auth/change-password`,{
    method:'POST',credentials:'include',
    headers:{'Content-Type':'application/json',...(t?{Authorization:`Bearer ${t}`}:{})},
    body:JSON.stringify({old_password:oldPassword,new_password:newPassword}),
  });
  let data=null;try{data=await response.json();}catch{/* 空响应 */}
  if(response.status===401) notifyUnauthorized();
  if(!response.ok){
    const details=data?.error?.details?`: ${data.error.details.map(d=>`${d.field}: ${d.message}`).join(', ')}`:'';
    throw new Error((data?.error?.message||data?.message||`HTTP ${response.status}`)+details);
  }
  return data?.data||data;
}


// 薪资凭证：verify 成功返回 {valid,salary_token,expires_in:1800}，存 sessionStorage（关标签页即失效）
// /teacher-payments 请求自动带 X-Salary-Token；403 SALARY_LOCKED 时清凭证并广播回锁
const SALARY_TOKEN_KEY = 'crm_salary_token';
const SALARY_EXPIRES_KEY = 'crm_salary_token_expires_at';
export function setSalaryToken(token, expiresIn = 1800) {
  if (!token) return;
  sessionStorage.setItem(SALARY_TOKEN_KEY, token);
  sessionStorage.setItem(SALARY_EXPIRES_KEY, String(Date.now() + (Number(expiresIn) || 1800) * 1000));
}
export function getSalaryToken() {
  const token = sessionStorage.getItem(SALARY_TOKEN_KEY) || '';
  const expiresAt = Number(sessionStorage.getItem(SALARY_EXPIRES_KEY) || 0);
  if (!token || (expiresAt && Date.now() >= expiresAt)) {
    if (token) clearSalaryToken();
    return '';
  }
  return token;
}
export function clearSalaryToken() {
  sessionStorage.removeItem(SALARY_TOKEN_KEY);
  sessionStorage.removeItem(SALARY_EXPIRES_KEY);
}
export function isSalaryUnlocked() { return !!getSalaryToken(); }

// 当前选中的机构 ID（用于多机构数据隔离）
let _selectedOrgId = '';
let _userRole = ''; // A方案：角色只从服务端 claims 取，前端不自报

// 机构端登录 token（localStorage 持久化）
let _orgToken = localStorage.getItem('org_token') || '';
let _orgId = localStorage.getItem('org_id') || '';
let _orgName = localStorage.getItem('org_name') || '';

export function setSelectedOrg(orgId) { _selectedOrgId = orgId; }
export function getSelectedOrg() { return _selectedOrgId; }
export function setUserRole(role) { _userRole = role; }
export function getUserRole() { return _userRole; }

// 机构端登录/登出
export function setOrgSession(token, orgId, orgName) {
  _orgToken = token;
  _orgId = String(orgId);
  _orgName = orgName;
  localStorage.setItem('org_token', token);
  localStorage.setItem('org_id', String(orgId));
  localStorage.setItem('org_name', orgName);
  // 机构端：角色名与后端对齐为 org，锁定 orgId
  _userRole = 'org';
  _selectedOrgId = String(orgId);
}
export function clearOrgSession() {
  _orgToken = '';
  _orgId = '';
  _orgName = '';
  localStorage.removeItem('org_token');
  localStorage.removeItem('org_id');
  localStorage.removeItem('org_name');
  // 恢复超管
  _userRole = '';
  _selectedOrgId = '';
}
export function getOrgSession() {
  return { token: _orgToken, orgId: _orgId, orgName: _orgName };
}
export function isOrgLoggedIn() {
  return !!_orgToken;
}

// 401 统一处理（包C）：清失效 token 并广播，SessionGate/OrgPortal 监听后跳登录。
// 登录/绑定接口本身的 401 是凭证错误，不踢人（调用方 exempt）。
const AUTH_401_EXEMPT = ['/auth/login', '/auth/bind', '/org/login', '/auth/logout'];
export function notifyUnauthorized() {
  const onOrgPortal = window.location.pathname.startsWith('/portal');
  if (onOrgPortal && _orgToken) {
    clearOrgSession();
    window.dispatchEvent(new CustomEvent('crm:unauthorized', { detail: { scope: 'org', message: '登录已过期，请重新登录' } }));
    return;
  }
  _sessionToken = '';
  localStorage.removeItem('crm_token');
  clearSalaryToken();
  _userRole = '';
  window.dispatchEvent(new CustomEvent('crm:unauthorized', { detail: { scope: 'admin', message: '登录已过期，请重新登录' } }));
}

// 通用请求函数
export async function request(endpoint, options = {}) {
  const url = `${API_BASE_URL}${endpoint}`;
  const headers = {
    'Content-Type': 'application/json',
    ...authHeaders(),
    ...(_selectedOrgId ? { 'X-Organization-Id': _selectedOrgId } : {}),
    ...options.headers,
  };
  // 机构端登录后附加 Authorization
  if (_orgToken) {
    headers['Authorization'] = `Bearer ${_orgToken}`;
  }
  // 薪资接口与报表财务区自动带薪资凭证（同门；未验证时无凭证，后端 403 SALARY_LOCKED）
  if (endpoint.startsWith('/teacher-payments')
    || endpoint.startsWith('/reports/financial')
    || endpoint.startsWith('/reports/overview')) {
    const salaryToken = getSalaryToken();
    if (salaryToken) headers['X-Salary-Token'] = salaryToken;
  }
  const config = { credentials: 'include', ...options, headers };
  // 性能 P0：任何写操作清参考数据/todos 缓存（同标签页口径即时一致）
  if (config.method && config.method !== 'GET') clearRefCache();

  if (config.body && typeof config.body === 'object') {
    config.body = JSON.stringify(config.body);
  }

  const response = await fetch(url, config);

  // 处理空响应（204 No Content）
  if (response.status === 204) {
    return null;
  }

  let data = null;
  try { data = await response.json(); } catch { /* 非 JSON 响应按空处理 */ }
  if (response.status === 401 && !AUTH_401_EXEMPT.some((p) => endpoint.startsWith(p))) {
    // 残留的机构 token 会覆盖管理员 Authorization：非机构端页面先清机构会话、用管理员 token 重试一次
    if (_orgToken && _sessionToken && !window.location.pathname.startsWith('/portal') && !options._retriedAfterOrgClear) {
      clearOrgSession();
      const { headers: _drop, ...rest } = options;
      return request(endpoint, { ...rest, _retriedAfterOrgClear: true });
    }
    notifyUnauthorized();
  }
  if (!response.ok) {
    const rawDetails = Array.isArray(data?.error?.details) ? data.error.details : [];
    // details 可能带 blockers/existing_student_id 等结构化字段，只拼有 field/message 的，避免 undefined: undefined
    const detailText = rawDetails
      .filter(d => d && (d.field || d.message))
      .map(d => (d.field && d.message ? `${d.field}: ${d.message}` : (d.message || d.field)))
      .join(', ');
    const err = new Error(((data?.error?.message || data?.message) || `HTTP ${response.status}`) + (detailText ? `: ${detailText}` : ''));
    err.status = response.status;
    err.code = data?.error?.code || data?.code || '';
    // 结构化错误原样透传给页面接线（删除 blockers / 查重 existing_student_id / 状态流转 409），不静默丢弃
    err.details = rawDetails;
    err.data = data;
    err.error = data?.error || null;
    err.blockers = rawDetails.flatMap(d => (Array.isArray(d?.blockers) ? d.blockers : []));
    err.existing_student_id = data?.error?.existing_student_id ?? data?.existing_student_id
      ?? rawDetails.find(d => d?.existing_student_id != null)?.existing_student_id ?? null;
    err.existing_teacher_id = data?.error?.existing_teacher_id ?? data?.existing_teacher_id
      ?? rawDetails.find(d => d?.existing_teacher_id != null)?.existing_teacher_id ?? null;
    // 409 排课冲突契约：冲突课列表原样透传（页面展示 + force 确认）
    err.conflicts = data?.error?.conflicts ?? data?.conflicts
      ?? rawDetails.flatMap(d => (Array.isArray(d?.conflicts) ? d.conflicts : []));
    if (response.status === 403 && err.code === 'SALARY_LOCKED') {
      clearSalaryToken();
      window.dispatchEvent(new CustomEvent('crm:salary-locked'));
    }
    if (response.status === 403 && err.code === 'MUST_CHANGE_PASSWORD') {
      window.dispatchEvent(new CustomEvent('crm:must-change-password'));
    }
    throw err;
  }
  return data;
}


// 分页拉全：page_size 拉大 + 按 pagination 元数据循环翻页，避免后端默认 20 条静默截断
// pick(result) 取本页数组；无分页元数据且本页未满 page_size 时单页返回
export async function fetchAllPages(endpoint, params = {}, pick = (r) => r.data?.data || r.data || []) {
  const pageSize = Number(params.page_size) || 500;
  const all = [];
  let page = 1;
  let firstResult = null;
  for (;;) {
    const query = new URLSearchParams({ ...params, page, pageSize, page_size: pageSize }).toString();
    const result = await request(`${endpoint}?${query}`);
    if (!firstResult) firstResult = result;
    const rows = pick(result);
    const list = Array.isArray(rows) ? rows : [];
    all.push(...list);
    const pagination = result?.data?.pagination || result?.pagination || null;
    const totalPages = pagination?.pages || (pagination?.total ? Math.ceil(pagination.total / (pagination.page_size || pageSize)) : 0);
    if (totalPages) {
      if (page >= totalPages) break;
    } else if (list.length < pageSize) {
      break;
    }
    page += 1;
    if (page > 200) break; // 安全上限，防异常分页元数据死循环
  }
  return { rows: all, firstResult };
}

// 性能 P0：参考数据/todos 60s 内存缓存 + in-flight 去重（切页不重复全量拉取）。
// 写操作由 request() 统一清缓存；失败不缓存（错误态照常抛给调用方）。
const _refCache = new Map();
export function clearRefCache() { _refCache.clear(); }
export function cachedRef(key, loader, ttlMs = 60000) {
  const hit = _refCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = Promise.resolve().then(loader).catch((e) => {
    if (_refCache.get(key)?.promise === promise) _refCache.delete(key);
    throw e;
  });
  _refCache.set(key, { at: Date.now(), promise });
  return promise;
}

// ============================================
// 学生相关操作
// ============================================
export const studentOps = {
  getAll: async (params = {}) => cachedRef(`students:${JSON.stringify(params)}`, async () => {
    const { rows } = await fetchAllPages('/students', { page_size: 1000, ...params });
    return rows;
  }),
  getById: async (id) => {
    const result = await request(`/students/${id}`);
    return result.data;
  },
  add: async (student) => {
    const result = await request('/students', {
      method: 'POST',
      body: student,
    });
    return result.data;
  },
  update: async (id, updates) => {
    const result = await request(`/students/${id}`, {
      method: 'PATCH',
      body: updates,
    });
    return result.data;
  },
  delete: async (id) => {
    await request(`/students/${id}`, { method: 'DELETE' });
    return true;
  },
  // 返回完整响应：{ data: [...], pagination: { total, page, page_size, pages } }
  getPaginated: async (page = 1, pageSize = 20, filters = {}) => {
    const params = { page, page_size: pageSize, ...filters };
    const query = new URLSearchParams(params).toString();
    const result = await request(`/students?${query}`);
    return result.data || { data: [], pagination: { total: 0, pages: 0 } };
  },
  search: async (searchTerm, status = '') => {
    const params = { search: searchTerm };
    if (status) params.status = status;
    const { rows } = await fetchAllPages('/students', params);
    return rows;
  },
  // 增加学生课时
  addHours: async (studentId, hours) => {
    const result = await request(`/students/${studentId}/add-hours`, {
      method: 'PATCH',
      body: { hours },
    });
    return result.data;
  },
  // 调整学生课时（可增可减）
  adjustHours: async (studentId, adjustment, reason) => {
    const result = await request(`/students/${studentId}/adjust-hours`, {
      method: 'PATCH',
      body: { adjustment, reason },
    });
    return result.data;
  },
};

// ============================================
// 课时包相关操作
// ============================================
export const packageOps = {
  getByStudent: async (studentId) => {
    const result = await request(`/packages/student/${studentId}`);
    return result.data?.data || result.data || [];
  },
  getAll: async () => cachedRef('packages', async () => {
    const result = await request('/packages');
    return result.data?.data || result.data || [];
  }),
  add: async (studentId, pkg) => {
    // 使用正确的路由: /packages/student/:student_id
    const result = await request(`/packages/student/${studentId}`, {
      method: 'POST',
      body: pkg,
    });
    return result.data;
  },
  update: async (id, updates) => {
    const result = await request(`/packages/${id}`, {
      method: 'PATCH',
      body: updates,
    });
    return result.data;
  },
  delete: async (id) => {
    await request(`/packages/${id}`, { method: 'DELETE' });
    return true;
  },
  // 调整课时（管理员使用）
  adjust: async (packageId, adjustment, reason, notes = '') => {
    const result = await request(`/packages/${packageId}/adjust`, {
      method: 'POST',
      body: { adjustment, reason, notes },
    });
    return result.data;
  },
};

// ============================================
// 上课记录相关操作
// ============================================
export const classOps = {
  getByStudent: async (studentId, params = {}) => {
    const { rows } = await fetchAllPages('/classes', { page_size: 1000, ...params, student_id: studentId });
    return rows;
  },
  getAll: async (params = {}) => {
    const { rows } = await fetchAllPages('/classes', { page_size: 1000, ...params });
    return rows;
  },
  // Returns full response including pagination meta
  // 分页/搜索契约（与后端协调）：page / pageSize / search；同时带 page_size 兼容旧后端。
  // extraParams 可含 org_id/status/teacher/date_from/date_to/feedback/sort，后端不支持时由调用方兜底。
  // 性能 P0：KPI 计数后端回数（count_only），不再拉全量行数个数
  getCount: async (params = {}) => {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v != null));
    const query = new URLSearchParams({ ...clean, count_only: 1 }).toString();
    const result = await request(`/classes?${query}`);
    return result.data?.total ?? result.total ?? null;
  },
  getPage: async (page = 1, pageSize = 20, extraParams = {}) => {
    const clean = Object.fromEntries(Object.entries(extraParams).filter(([, v]) => v !== '' && v != null));
    const queryParams = { page, pageSize, page_size: pageSize, ...clean };
    const query = new URLSearchParams(queryParams).toString();
    const result = await request(`/classes?${query}`);
    return result.data || { data: [], pagination: { total: 0, pages: 0 } };
  },
  // 余额不足可排契约：响应 warning（顶层或 data 内）透传给页面提示，不丢弃
  add: async (studentId, cls) => {
    const result = await request(`/classes/student/${studentId}`, {
      method: 'POST',
      body: cls,
    });
    const data = result.data;
    if (result.warning && data && typeof data === 'object' && !data.warning) return { ...data, warning: result.warning };
    return data;
  },
  // 注意：PATCH 直写 status=completed/in_progress 后端返回 400，完课/开始走下方端点；
  // PATCH 只用于改期/备注/反馈与 cancelled/absent（机构取消/缺课保留可操作）。
  update: async (id, updates) => {
    const result = await request(`/classes/${id}`, {
      method: 'PATCH',
      body: updates,
    });
    const data = result.data;
    if (result.warning && data && typeof data === 'object' && !data.warning) return { ...data, warning: result.warning };
    return data;
  },
  // 完课端点：原子扣时。未来课 409 CLASS_IN_FUTURE；教师/机构无反馈 409 FEEDBACK_REQUIRED
  // （教师反馈表单 fb_*+status=completed 同单 PATCH 是另一条放行路径）；admin 无反馈完课带 warning。
  complete: async (id) => {
    const result = await request(`/classes/${id}/complete`, { method: 'POST', body: {} });
    const data = result.data;
    if (result.warning && data && typeof data === 'object' && !data.warning) return { ...data, warning: result.warning };
    return data;
  },
  // 开始上课端点：scheduled -> in_progress（未来课 409 CLASS_IN_FUTURE）
  start: async (id) => {
    const result = await request(`/classes/${id}/start`, { method: 'POST', body: {} });
    return result.data;
  },
  // 复制周/批量排课冲突预览：POST /classes/check-conflicts，不落库；
  // 返回 { results: [{index, ok, conflicts, error?}], has_conflict }。
  // 后端单次上限 200 节，超量分片合并（跨片批次内互撞由本地预览兜底，逐节建课仍走冲突引擎）
  checkConflicts: async (items) => {
    const list = Array.isArray(items) ? items : [];
    if (list.length <= 200) {
      const result = await request('/classes/check-conflicts', { method: 'POST', body: { items: list } });
      return result.data;
    }
    const results = [];
    let hasConflict = false;
    for (let i = 0; i < list.length; i += 200) {
      const result = await request('/classes/check-conflicts', {
        method: 'POST', body: { items: list.slice(i, i + 200) },
      });
      const data = result.data || {};
      (data.results || []).forEach((r) => results.push({ ...r, index: r.index + i }));
      if (data.has_conflict) hasConflict = true;
    }
    return { results, has_conflict: hasConflict };
  },
  delete: async (id) => {
    await request(`/classes/${id}`, { method: 'DELETE' });
    return true;
  },
};

// ============================================
// 应收账款相关操作
// ============================================
// 付款记录相关操作
// ============================================
export const paymentOps = {
  getByStudent: async (studentId) => {
    // 使用正确的路由: /payments/student/:student_id（分页拉全，防默认 20 条截断）
    const { rows } = await fetchAllPages(`/payments/student/${studentId}`, {});
    return rows;
  },
  getAll: async (params = {}) => {
    const { rows } = await fetchAllPages('/payments', params);
    return rows;
  },
  add: async (studentId, payment) => {
    // 使用正确的路由: /payments/student/:student_id
    const result = await request(`/payments/student/${studentId}`, {
      method: 'POST',
      body: payment,
    });
    return result.data;
  },
  delete: async (id) => {
    await request(`/payments/${id}`, { method: 'DELETE' });
    return true;
  },
}

// ============================================
// 课时变动记录
// ============================================
export const hourChangeOps = {
  getByStudent: async (studentId, params = {}) => {
    const { rows } = await fetchAllPages(`/hour-changes/student/${studentId}`, params);
    return rows;
  },
};

// ============================================
// 教师相关操作
// ============================================
export const teacherOps = {
  getAll: async (params = {}) => cachedRef(`teachers:${JSON.stringify(params)}`, async () => {
    const { rows } = await fetchAllPages('/teachers', params);
    return rows;
  }),
  getById: async (id) => {
    const result = await request(`/teachers/${id}`);
    return result.data;
  },
  add: async (teacher) => {
    const result = await request('/teachers', {
      method: 'POST',
      body: teacher,
    });
    return result.data;
  },
  update: async (id, updates) => {
    const result = await request(`/teachers/${id}`, {
      method: 'PATCH',
      body: updates,
    });
    return result.data;
  },
  delete: async (id) => {
    await request(`/teachers/${id}`, { method: 'DELETE' });
    return true;
  },
};

// ============================================
// 课程相关操作
// ============================================

// ============================================
// 教师薪资相关操作
// ============================================
export const teacherPaymentOps = {
  getAll: async (params = {}) => {
    const { rows } = await fetchAllPages('/teacher-payments', params);
    return rows;
  },
  getById: async (id) => {
    const result = await request(`/teacher-payments/${id}`);
    return result.data;
  },
  getBoardSummary: async () => {
    const result = await request('/teacher-payments/board-summary');
    return result.data;
  },
  getVouchers: async (params = {}) => {
    const cleanParams = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
    const { rows, firstResult } = await fetchAllPages(
      '/teacher-payments/vouchers', cleanParams,
      (r) => (Array.isArray(r.data?.vouchers) ? r.data.vouchers : (r.data?.data || r.data || []))
    );
    const data = firstResult?.data;
    // 保持原返回形状：{vouchers:[...]} 或数组
    if (data && !Array.isArray(data) && Array.isArray(data.vouchers)) return { ...data, vouchers: rows };
    return rows;
  },
  createVoucher: async (data) => {
    const result = await request('/teacher-payments/vouchers', {
      method: 'POST',
      body: data,
    });
    return result.data;
  },
  deleteVoucher: async (id) => {
    const result = await request(`/teacher-payments/vouchers/${id}`, {
      method: 'DELETE',
    });
    return result.data;
  },
  getStats: async (teacherId, startDate, endDate) => {
    let url = `/teacher-payments/stats/${teacherId}`;
    if (startDate && endDate) {
      url += `?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`;
    }
    const result = await request(url);
    return result.data;
  },
  getDetails: async (id) => {
    const result = await request(`/teacher-payments/${id}/details`);
    return result.data;
  },
  create: async (data) => {
    const result = await request('/teacher-payments', {
      method: 'POST',
      body: data,
    });
    return result.data;
  },
  markPaid: async (id, paymentData) => {
    const result = await request(`/teacher-payments/${id}/pay`, {
      method: 'PATCH',
      body: paymentData,
    });
    return result.data;
  },
  cancel: async (id, cancelReason) => {
    // 包C：取消须填原因，核销标记冲回不删
    const result = await request(`/teacher-payments/${id}/cancel`, {
      method: 'PATCH',
      body: { cancel_reason: cancelReason },
    });
    return result.data;
  },
  delete: async (id) => {
    await request(`/teacher-payments/${id}`, { method: 'DELETE' });
    return true;
  },
};
export const courseOps = {
  getAll: async () => {
    const result = await request('/courses');
    return result.data?.data || result.data || [];
  },
  getById: async (id) => {
    const result = await request(`/courses/${id}`);
    return result.data;
  },
  add: async (course) => {
    const result = await request('/courses', {
      method: 'POST',
      body: course,
    });
    return result.data;
  },
  update: async (id, updates) => {
    const result = await request(`/courses/${id}`, {
      method: 'PATCH',
      body: updates,
    });
    return result.data;
  },
  delete: async (id) => {
    await request(`/courses/${id}`, { method: 'DELETE' });
    return true;
  },
};

// ============================================
// 统计数据
// ============================================
export async function getStats() {
  // 课时预警与报错中心同口径（Roger 定）：在读学生剩余 ≤3 节，含 0 与负数。
  // 后端 /dashboard/stats 的 low_balance_students 旧口径为 >0 且 ≤3、不筛状态，
  // 故前端拉学员列表同口径计算；拉取失败才回落后端旧列表，不假空。
  const [result, students] = await Promise.all([
    request('/dashboard/stats'),
    studentOps.getAll().catch(() => null),
  ]);
  const data = result.data;
  const lowHours = Array.isArray(students)
    ? students
      .filter((s) => s.status === 'active')
      .map((s) => ({
        id: s.id, name: s.name, phone: s.phone ?? null,
        remaining_hours: Math.round(((parseFloat(s.total_hours) || 0)
          - (parseFloat(s.used_hours) || 0)) * 100) / 100,
      }))
      .filter((s) => s.remaining_hours <= 3)
      .sort((a, b) => a.remaining_hours - b.remaining_hours
        || String(a.name).localeCompare(String(b.name), 'zh-CN'))
    : null;

  return {
    todayClasses: data.today?.classes || 0,
    newStudentsThisMonth: data.this_month?.new_students || 0,
    activeStudents: data.this_month?.active_students || 0,
    classesThisMonth: data.this_month?.classes || 0,
    revenueThisMonth: data.this_month?.revenue || 0,
    revenueBreakdown: data.this_month?.revenue_breakdown || null,
    pendingReceivables: data.this_month?.pending_receivables || 0,
    pendingBreakdown: data.this_month?.pending_receivables_breakdown || null,
    warningStudents: lowHours ? lowHours.length
      : (data.warnings?.low_balance_students?.length || 0),
    warningStudentDetails: lowHours ? lowHours.slice(0, 10)
      : (data.warnings?.low_balance_students || []),
  };
}

// ============================================
// 今日课程
// ============================================
export async function getTodayClasses() {
  const result = await request('/dashboard/today');
  return result.data || [];
}

// 待办聚合（包E）：失败抛错由调用方显错误态，绝不回假 0
export async function getTodos() {
  return cachedRef('todos', async () => {
    const result = await request('/dashboard/todos');
    return result.data;
  });
}

// ============================================
// 搜索
// ============================================
export async function searchAll(query, type = '') {
  const params = { q: query };
  if (type) params.type = type;
  const queryString = new URLSearchParams(params).toString();
  const result = await request(`/search?${queryString}`);
  return result.data;
}

// ============================================
// 设置相关操作
// ============================================
export const settingsOps = {
  getAll: async () => {
    const result = await request('/settings');
    return result.data;
  },
  update: async (settings) => {
    const result = await request('/settings', {
      method: 'PATCH',
      body: settings,
    });
    return result.data;
  },
};

// ============================================
// AI 设置（settings/ai/:scope，2026-12-22 双配置真生效）
// 教材库（scope=textbooks）与智能教研（scope=stage-reports）各一份
// 独立服务端配置，互不影响：各自 DB 优先，清除后各自回落 env。
// GET data {scope, configured, source, base_url, model, api_key_set,
//   encryption_ready, updated_at}；密钥只写不读、永不回显。
// PUT/POST test body {base_url, model, api_key?}：api_key 留空不下发
//   = 保留已存密钥；换 endpoint 未填新密钥后端 400，加密未就绪 501。
// ============================================
export const aiSettingsOps = {
  get: async (scope) => {
    const result = await request(`/settings/ai/${scope}`);
    return result.data ?? result;
  },
  save: async (scope, body) => {
    const result = await request(`/settings/ai/${scope}`, { method: 'PUT', body });
    return result.data ?? result;
  },
  test: async (scope, body) => {
    const result = await request(`/settings/ai/${scope}/test`, { method: 'POST', body });
    return result.data ?? result;
  },
  remove: async (scope) => {
    const result = await request(`/settings/ai/${scope}`, { method: 'DELETE' });
    return result?.data ?? result;
  },
};

// ============================================
// 机构管理相关操作
// ============================================
export const organizationOps = {
  getAll: async (params = {}) => cachedRef(`orgs:${JSON.stringify(params)}`, async () => {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/organizations?${query}` : '/organizations';
    const result = await request(endpoint);
    return result.data?.data || result.data || [];
  }),
  getById: async (id) => {
    const result = await request(`/organizations/${id}`);
    return result.data;
  },
  add: async (org) => {
    const result = await request('/organizations', {
      method: 'POST',
      body: org,
    });
    return result.data;
  },
  update: async (id, updates) => {
    const result = await request(`/organizations/${id}`, {
      method: 'PATCH',
      body: updates,
    });
    return result.data;
  },
  delete: async (id) => {
    await request(`/organizations/${id}`, { method: 'DELETE' });
    return true;
  },
};

// ============================================
// 教材与学习进度操作
// ============================================
export const textbookOps = {
  getAll: async () => {
    const result = await request('/textbooks');
    return result.data || [];
  },
  getByCode: async (code) => {
    const result = await request(`/textbooks/${code}`);
    return result.data;
  },
  getProgress: async (studentId) => {
    const result = await request(`/textbooks/progress/${studentId}`);
    return result.data || [];
  },
  updateProgress: async (data) => {
    const result = await request('/textbooks/progress', {
      method: 'POST',
      body: data,
    });
    return result.data;
  },
  getPreviewNudge: async (studentId) => {
    const result = await request(`/textbooks/preview-nudge/${studentId}`);
    return result.data || { preview: null, review: null };
  },
  getSuggest: async (textbookCode, unitNumber) => {
    const result = await request(`/textbooks/suggest?textbook_code=${encodeURIComponent(textbookCode)}&unit_number=${unitNumber}`);
    return result.data;
  },
};

// ============================================
// 管理操作
// ============================================
export const adminOps = {
  getStats: async () => {
    const result = await request('/admin/stats');
    return result.data;
  },
};

// ============================================
// 兼容旧代码的 localStorage 回退
// ============================================
const STORAGE_KEY = 'sunnybridge_crm_data';
const USE_API = true;

export function loadData() {
  if (USE_API) {
    console.warn('loadData() is deprecated, use studentOps.getAll() instead');
    return { students: [], packages: [], payments: [], classes: [], settings: {} };
  }
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    if (data) return JSON.parse(data);
  } catch (e) {
    console.error('加载数据失败:', e);
  }
  return { students: [], packages: [], payments: [], classes: [], settings: {} };
}

export function saveData(data) {
  if (USE_API) {
    console.warn('saveData() is deprecated, use API operations instead');
    return true;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch (e) {
    console.error('保存数据失败:', e);
    return false;
  }
}

// ============================================
// 潜在客户/全渠道预约线索 (Leads)
// ============================================
export const leadOps = {
  async getAll() {
    const pageSize = 500;
    const all = [];
    for (let offset = 0; ; offset += pageSize) {
      const res = await request(`/leads?limit=${pageSize}&offset=${offset}`);
      const rows = Array.isArray(res?.data) ? res.data : [];
      all.push(...rows);
      if (rows.length < pageSize) break;
    }
    return all;
  },
  async create(data) {
    return request('/leads', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },
  async delete(id) {
    return request(`/leads/${id}`, {
      method: 'DELETE'
    });
  },
  async update(id, data) {
    return request(`/leads/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
  },
  async createManual(data) {
    return request('/leads/manual', { method: 'POST', body: JSON.stringify(data) });
  },
  async clear(ids = null) {
    return request('/leads/clear', {
      method: 'POST',
      body: JSON.stringify({ ids })
    });
  }
};

// ============================================
// 数据报表中心相关操作 (Reports)
// ============================================
export const reportOps = {
  getLearningSummary: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/reports/learning/summary?${query}` : '/reports/learning/summary';
    const result = await request(endpoint);
    return result.data;
  },
  getRiskStudents: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/reports/learning/risk-students?${query}` : '/reports/learning/risk-students';
    const result = await request(endpoint);
    return result.data;
  },
  getFinancialSummary: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/reports/financial/summary?${query}` : '/reports/financial/summary';
    const result = await request(endpoint);
    return result.data;
  },
  getFinancialTrend: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/reports/financial/trend?${query}` : '/reports/financial/trend';
    const result = await request(endpoint);
    return result.data;
  },
  getFxRates: async () => {
    const result = await request('/reports/fx-rates');
    return result.data;
  },
  updateFxRate: async (month, data) => {
    const result = await request(`/reports/fx-rates/${month}`, {
      method: 'PUT',
      body: data
    });
    return result.data;
  },
  getTeachingSummary: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/reports/teaching/summary?${query}` : '/reports/teaching/summary';
    const result = await request(endpoint);
    return result.data;
  },
  getTeachingWorkload: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/reports/teaching/workload?${query}` : '/reports/teaching/workload';
    const result = await request(endpoint);
    return result.data;
  },
  getOverview: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/reports/overview?${query}` : '/reports/overview';
    const result = await request(endpoint);
    return result.data;
  },
  getConversations: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const result = await request(`/communication/admin/conversations${query ? `?${query}` : ''}`);
    return result.data?.data || result.data || [];
  },
  getConversation: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const result = await request(`/communication/admin/conversation${query ? `?${query}` : ''}`);
    return result.data?.data || result.data || null;
  },
  forward: async ({ message_id, teacher_id, content_en }) => {
    const result = await request('/communication/admin/forward', {
      method: 'POST',
      body: { message_id, teacher_id, content_en },
    });
    return result.data?.data || result.data;
  },
  publish: async ({ message_id, content_zh }) => {
    const result = await request('/communication/admin/publish', {
      method: 'POST',
      body: { message_id, content_zh },
    });
    return result.data?.data || result.data;
  },
  directReply: async ({ conversation_id, content_zh }) => {
    const result = await request('/communication/admin/direct-reply', {
      method: 'POST',
      body: { conversation_id, content_zh },
    });
    return result.data?.data || result.data;
  },
  addInternalNote: async ({ conversation_id, content }) => {
    const result = await request('/communication/admin/internal-note', {
      method: 'POST',
      body: { conversation_id, content },
    });
    return result.data?.data || result.data;
  },
};

// 学伴二期④：老师作业布置/列表/撤下（管理端与教师端共用接口）
export const companionAssignmentOps = {
  list: async (studentId, status = 'all') => {
    const result = await request(`/bridge/assignments?student_id=${studentId}&status=${status}`);
    return result?.data ?? result;
  },
  create: async (payload) => {
    const result = await request('/bridge/assignments', {
      method: 'POST',
      body: payload,
    });
    return result?.data ?? result;
  },
  cancel: async (assignmentId) => {
    const result = await request(`/bridge/assignments/${assignmentId}/cancel`, {
      method: 'POST',
      body: {},
    });
    return result?.data ?? result;
  },
};

// 学伴二期阶段1：课后练习回流只读汇总（最近一次 + 近 7 天）
export const companionPracticeOps = {
  getSummary: async (studentId) => {
    const result = await request(`/bridge/students/${studentId}/practice-summary`);
    return result?.data ?? result;
  },
};
// ============================================
// 家校沟通（管理端）相关操作
// ============================================
export const commsOps = {
  getOverdue: async () => {
    const result = await request('/communication/admin/overdue');
    return result.data?.data || result.data || [];
  },
  getQueue: async () => {
    const result = await request('/communication/admin/queue');
    return result.data?.data || result.data || [];
  },
  getConversations: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const result = await request(`/communication/admin/conversations${query ? `?${query}` : ''}`);
    return result.data?.data || result.data || [];
  },
  getConversation: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const result = await request(`/communication/admin/conversation${query ? `?${query}` : ''}`);
    return result.data?.data || result.data || null;
  },
  forward: async ({ message_id, teacher_id, content_en }) => {
    const result = await request('/communication/admin/forward', {
      method: 'POST',
      body: { message_id, teacher_id, content_en },
    });
    return result.data?.data || result.data;
  },
  publish: async ({ message_id, content_zh }) => {
    const result = await request('/communication/admin/publish', {
      method: 'POST',
      body: { message_id, content_zh },
    });
    return result.data?.data || result.data;
  },
  directReply: async ({ conversation_id, content_zh }) => {
    const result = await request('/communication/admin/direct-reply', {
      method: 'POST',
      body: { conversation_id, content_zh },
    });
    return result.data?.data || result.data;
  },
  addInternalNote: async ({ conversation_id, content }) => {
    const result = await request('/communication/admin/internal-note', {
      method: 'POST',
      body: { conversation_id, content },
    });
    return result.data?.data || result.data;
  },
};

// 性能 P0：评估按本页课程批量取（class_ids），替代全量拉取
export async function getAssessmentsByClassIds(classIds) {
  const ids = [...new Set((classIds || []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
  if (!ids.length) return [];
  const chunks = [];
  for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200));
  const parts = await Promise.all(chunks.map(async (chunk) => {
    const query = new URLSearchParams({ class_ids: chunk.join(','), page_size: 500 }).toString();
    const result = await request(`/assessments?${query}`);
    return result.data?.data || result.data || [];
  }));
  return parts.flat();
}

// ============================================
// 智能教研 · 阶段评估报告（progress-reports，2026-12-22）
// 后端契约：列表分页/状态筛选、详情、ai-generate（只生成不落库）、
// 手动新建（默认 scheduled+24h）、publish-now、PATCH（已发布纠错须
// correction_reason）、DELETE（前端仅草稿调用）、stats（完课/词汇/已生成里程碑）
// ============================================
export const stageReportOps = {
  listAll: async () => {
    const { rows } = await fetchAllPages('/progress-reports', { page_size: 500 });
    return rows;
  },
  get: async (id) => {
    const result = await request(`/progress-reports/${id}`);
    return result.data;
  },
  stats: async (studentId) => {
    const result = await request(`/progress-reports/stats/${studentId}`);
    return result.data;
  },
  aiGenerate: async ({ student_id, milestone_type, teacher_id }) => {
    const result = await request('/progress-reports/ai-generate', {
      method: 'POST',
      body: { student_id, milestone_type, ...(teacher_id ? { teacher_id } : {}) },
    });
    return result.data;
  },
  create: async (body) => {
    const result = await request('/progress-reports', { method: 'POST', body });
    return result.data;
  },
  publishNow: async (id) => {
    const result = await request(`/progress-reports/${id}/publish-now`, { method: 'POST' });
    return result.data;
  },
  aiStatus: async () => {
    const result = await request('/progress-reports/ai-status');
    return result.data;
  },
  regenerate: async (id, body = {}) => {
    const result = await request(`/progress-reports/${id}/regenerate`, {
      method: 'POST', body,
    });
    return result.data;
  },
  update: async (id, body) => {
    const result = await request(`/progress-reports/${id}`, { method: 'PATCH', body });
    return result.data;
  },
  remove: async (id) => {
    await request(`/progress-reports/${id}`, { method: 'DELETE' });
    return true;
  },
};
