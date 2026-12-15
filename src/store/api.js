// API 配置
// 本地测试: http://127.0.0.1:8787/api/v1
// 生产环境: https://api.sunnybridge.qzz.io/api/v1
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'https://api.sunnybridge.qzz.io/api/v1';
// A方案：共享 API Key 已移除，身份只走服务端会话 token（Bearer+HttpOnly cookie）
let _sessionToken = localStorage.getItem('crm_token') || '';
export function getSessionToken(){return _sessionToken;}
export function authHeaders(extra={}){return {...(_sessionToken?{Authorization:`Bearer ${_sessionToken}`}:{}),...extra};}
export async function login(username,password){const r=await request('/auth/login',{method:'POST',body:{username,password}});const d=r.data||r;if(d.token){_sessionToken=d.token;localStorage.setItem('crm_token',d.token);}return d;}
export async function bindWithCode(code){const r=await request('/auth/bind',{method:'POST',body:{code}});const d=r.data||r;if(d.token){_sessionToken=d.token;localStorage.setItem('crm_token',d.token);}return d;}
export async function logout(){try{await request('/auth/logout',{method:'POST'});}finally{_sessionToken='';localStorage.removeItem('crm_token');}}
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
  if(!response.ok){
    const details=data?.error?.details?`: ${data.error.details.map(d=>`${d.field}: ${d.message}`).join(', ')}`:'';
    throw new Error((data?.error?.message||data?.message||`HTTP ${response.status}`)+details);
  }
  return data?.data||data;
}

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
  // 机构端：设置角色为 org_admin，锁定 orgId
  _userRole = 'org_admin';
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
  const config = { credentials: 'include', ...options, headers };

  if (config.body && typeof config.body === 'object') {
    config.body = JSON.stringify(config.body);
  }

  const response = await fetch(url, config);

  // 处理空响应（204 No Content）
  if (response.status === 204) {
    return null;
  }

  const data = await response.json();
  if (!response.ok) {
    const details = data.error?.details ? `: ${data.error.details.map(d => `${d.field}: ${d.message}`).join(', ')}` : '';
    throw new Error((data.error?.message || data.message || `HTTP ${response.status}`) + details);
  }
  return data;
}

// ============================================
// 学生相关操作
// ============================================
export const studentOps = {
  getAll: async (params = {}) => {
    const fullParams = { page_size: 1000, ...params };
    const query = new URLSearchParams(fullParams).toString();
    const endpoint = `/students?${query}`;
    const result = await request(endpoint);
    return result.data?.data || result.data || [];
  },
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
    const query = new URLSearchParams(params).toString();
    const result = await request(`/students?${query}`);
    return result.data?.data || [];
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
  getAll: async () => {
    const result = await request('/packages');
    return result.data?.data || result.data || [];
  },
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
    const queryParams = { page_size: 1000, ...params, student_id: studentId };
    const query = new URLSearchParams(queryParams).toString();
    const result = await request(`/classes?${query}`);
    return result.data?.data || result.data || [];
  },
  getAll: async (params = {}) => {
    const queryParams = { page_size: 1000, ...params };
    const query = new URLSearchParams(queryParams).toString();
    const result = await request(`/classes?${query}`);
    return result.data?.data || result.data || [];
  },
  // Returns full response including pagination meta
  getPage: async (page = 1, pageSize = 20, extraParams = {}) => {
    const queryParams = { page, page_size: pageSize, ...extraParams };
    const query = new URLSearchParams(queryParams).toString();
    const result = await request(`/classes?${query}`);
    return result.data || { data: [], pagination: { total: 0, pages: 0 } };
  },
  add: async (studentId, cls) => {
    const result = await request(`/classes/student/${studentId}`, {
      method: 'POST',
      body: cls,
    });
    return result.data;
  },
  update: async (id, updates) => {
    const result = await request(`/classes/${id}`, {
      method: 'PATCH',
      body: updates,
    });
    return result.data;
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
    // 使用正确的路由: /payments/student/:student_id
    const result = await request(`/payments/student/${studentId}`);
    return result.data?.data || result.data || [];
  },
  getAll: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const result = await request(query ? `/payments?${query}` : '/payments');
    return result.data?.data || result.data || [];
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
    const queryParams = { page_size: 100, ...params };
    const query = new URLSearchParams(queryParams).toString();
    const result = await request(`/hour-changes/student/${studentId}?${query}`);
    return result.data?.data || result.data || [];
  },
};

// ============================================
// 教师相关操作
// ============================================
export const teacherOps = {
  getAll: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const result = await request(query ? `/teachers?${query}` : '/teachers');
    return result.data?.data || result.data || [];
  },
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
  getAll: async () => {
    const result = await request('/teacher-payments');
    return result.data?.data || result.data || [];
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
    const cleanParams = Object.fromEntries(Object.entries(params).filter(([_, v]) => v !== undefined && v !== ''));
    const q = new URLSearchParams(cleanParams).toString();
    const result = await request('/teacher-payments/vouchers' + (q ? '?' + q : ''));
    return result.data;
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
  cancel: async (id) => {
    const result = await request(`/teacher-payments/${id}/cancel`, {
      method: 'PATCH',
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
  const result = await request('/dashboard/stats');
  const data = result.data;

  return {
    todayClasses: data.today?.classes || 0,
    newStudentsThisMonth: data.this_month?.new_students || 0,
    activeStudents: data.this_month?.active_students || 0,
    classesThisMonth: data.this_month?.classes || 0,
    revenueThisMonth: data.this_month?.revenue || 0,
    pendingReceivables: data.this_month?.pending_receivables || 0,
    warningStudents: data.warnings?.low_balance_students?.length || 0,
    warningStudentDetails: data.warnings?.low_balance_students || [],
  };
}

// ============================================
// 今日课程
// ============================================
export async function getTodayClasses() {
  const result = await request('/dashboard/today');
  return result.data || [];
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
// 数据导出/导入
// ============================================
export async function exportData(){throw new Error('全库导出已下线（A方案），备份走 D1 导出');}
export async function importData(){throw new Error('全库导入已下线（A方案）');}

// ============================================
// 机构管理相关操作
// ============================================
export const organizationOps = {
  getAll: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/organizations?${query}` : '/organizations';
    const result = await request(endpoint);
    return result.data?.data || result.data || [];
  },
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
  clearAll: async () => { throw new Error('清库入口已下线（A方案）'); },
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
  async getAll(limit = 50, offset = 0) {
    const res = await request(`/leads?limit=${limit}&offset=${offset}`);
    return res?.data || [];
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
  exportReportCsv: async () => { throw new Error('报表导出已下线（A方案：备份走 D1 导出）'); },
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

// ============================================
// App 绑定（学伴）相关操作
// ============================================
export const appBindOps = {
  createBindCode: async (studentId) => {
    const result = await request('/bridge/bind-codes', {
      method: 'POST',
      body: { student_id: studentId },
    });
    return result?.data ?? result;
  },
  // 学伴二期③多孩：一次为多名学员各生成一枚绑定码
  createBindCodes: async (studentIds) => {
    const result = await request('/bridge/bind-codes', {
      method: 'POST',
      body: { student_ids: studentIds },
    });
    return result?.data ?? result;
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
