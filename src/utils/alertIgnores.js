import { request } from '../store/api';

// 报错忽略统一口径：已忽略的课不计报错（教师卡/统一报错列表/教师门户/课程页一致），不删课不改状态
// throwOnError: 调用方要显式展示失败时传 true（教师门户/教师卡），默认保持旧静默空名单兼容排课/上课记录页
export async function loadAlertIgnores({ throwOnError = false } = {}) {
  try {
    const r = await request('/dashboard/alert-ignores');
    const rows = Array.isArray(r?.data?.data) ? r.data.data : (Array.isArray(r?.data) ? r.data : []); // 后端 ok({data:rows}) 双层包装，兼容单层
    return {
      missingLink: new Set(rows.filter(x => x.alert_type === 'missing_link').map(x => Number(x.class_id))),
      overdueFeedback: new Set(rows.filter(x => x.alert_type === 'overdue_feedback').map(x => Number(x.class_id))),
    };
  } catch (err) {
    if (throwOnError) throw err;
    return { missingLink: new Set(), overdueFeedback: new Set() };
  }
}
