import { request } from '../store/api';

// 报错忽略统一口径：已忽略的课不计报错（教师卡/统一报错列表/教师门户/课程页一致），不删课不改状态
export async function loadAlertIgnores() {
  try {
    const r = await request('/dashboard/alert-ignores');
    const rows = Array.isArray(r?.data?.data) ? r.data.data : (Array.isArray(r?.data) ? r.data : []); // 后端 ok({data:rows}) 双层包装，兼容单层
    return {
      missingLink: new Set(rows.filter(x => x.alert_type === 'missing_link').map(x => Number(x.class_id))),
      overdueFeedback: new Set(rows.filter(x => x.alert_type === 'overdue_feedback').map(x => Number(x.class_id))),
    };
  } catch {
    return { missingLink: new Set(), overdueFeedback: new Set() };
  }
}
