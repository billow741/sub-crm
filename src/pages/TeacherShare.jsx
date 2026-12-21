/**
 * TeacherShare — HUB-003 分身产出 TeacherSharePage.tsx 转 JSX 接入管理端预览。
 *
 * 四状态（loading / error / empty / list）与安全链接逻辑原样保留，
 * 纯函数拆至 ../utils/teacherShare（react-refresh 约束）。
 *
 * 数据现状（2026-12-21 实读）：后端有 teacher_share_tokens 表，
 * 但无分享列表/新建端点，前端亦无可复用端点。故默认页只渲染明确空状态，
 * 不编造数据；onCreate 未接后端时按钮禁用并注明，不假装可用。
 * 后端端点就绪后：数据层映射为 items 传入，onCreate/onRetry 接真实流程即可。
 *
 * 样式：内联 style（分身原样），手机屏优先单列、主入口不藏小字、触达 >= 52px。
 */
import { safeShareUrl, formatShareDate, cleanShareText } from '../utils/teacherShare';

const styles = {
  page: {
    boxSizing: 'border-box',
    width: '100%',
    maxWidth: 560,
    margin: '0 auto',
    padding: '20px 16px 32px',
    background: '#FFF7ED',
    color: '#1C1917',
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  },
  title: { margin: '0 0 16px', fontSize: 22, lineHeight: 1.3, fontWeight: 700 },
  primaryButton: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    minHeight: 52,
    padding: '14px 20px',
    border: 'none',
    borderRadius: 14,
    background: '#9A3412',
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: 600,
    cursor: 'pointer',
  },
  primaryButtonDisabled: { opacity: 0.45, cursor: 'not-allowed' },
  disabledNote: {
    margin: '8px 0 0',
    fontSize: 13,
    lineHeight: 1.5,
    color: '#78716C',
    textAlign: 'center',
  },
  centerBox: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 16,
    padding: '40px 8px 8px',
    textAlign: 'center',
  },
  hintText: { margin: 0, fontSize: 16, lineHeight: 1.5, color: '#44403C' },
  errorText: { margin: 0, fontSize: 16, lineHeight: 1.5, color: '#991B1B' },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    margin: '0 0 16px',
    padding: 0,
    listStyle: 'none',
  },
  card: {
    boxSizing: 'border-box',
    padding: '16px',
    border: '1px solid #E7E5E4',
    borderRadius: 14,
    background: '#FFFFFF',
  },
  cardTitle: { margin: 0, fontSize: 17, lineHeight: 1.4, fontWeight: 600 },
  cardMeta: { margin: '6px 0 0', fontSize: 14, lineHeight: 1.5, color: '#57534E' },
  openLink: {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: 48,
    marginTop: 8,
    padding: '0 4px',
    fontSize: 16,
    fontWeight: 600,
    color: '#9A3412',
    textDecoration: 'none',
  },
  skeletonCard: {
    boxSizing: 'border-box',
    padding: 16,
    border: '1px solid #E7E5E4',
    borderRadius: 14,
    background: '#FFFFFF',
  },
  skeletonBar: { height: 16, borderRadius: 8, background: '#E7E5E4' },
  visuallyHidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
  },
  previewNotice: {
    boxSizing: 'border-box',
    width: 'calc(100% - 32px)',
    maxWidth: 528,
    margin: '16px auto 0',
    padding: '12px 16px',
    border: '1px solid #FDBA74',
    borderRadius: 14,
    background: '#FFEDD5',
    color: '#7C2D12',
    fontSize: 14,
    lineHeight: 1.6,
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  },
};

function EmptyIllustration() {
  return (
    <svg
      width="120"
      height="96"
      viewBox="0 0 120 96"
      role="img"
      aria-label="暂无分享"
      focusable="false"
    >
      <circle cx="34" cy="30" r="13" fill="#FDBA74" />
      <circle cx="88" cy="24" r="10" fill="#FED7AA" />
      <circle cx="62" cy="66" r="15" fill="#FB923C" />
      <path
        d="M45 36 L76 28 M42 40 L54 55 M80 32 L70 54"
        stroke="#9A3412"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="34" cy="30" r="5" fill="#FFF7ED" />
      <circle cx="88" cy="24" r="4" fill="#FFF7ED" />
      <circle cx="62" cy="66" r="6" fill="#FFF7ED" />
    </svg>
  );
}

function CreateButton({ onCreate }) {
  const disabled = typeof onCreate !== 'function';
  return (
    <div style={{ width: '100%' }}>
      <button
        type="button"
        onClick={onCreate}
        disabled={disabled}
        style={
          disabled
            ? { ...styles.primaryButton, ...styles.primaryButtonDisabled }
            : styles.primaryButton
        }
      >
        新建分享
      </button>
      {disabled ? (
        <p style={styles.disabledNote}>新建分享待后端接口接入后开启</p>
      ) : null}
    </div>
  );
}

export function TeacherSharePage({ items, loading = false, error = null, onRetry, onCreate }) {
  const safeItems = (Array.isArray(items) ? items : []).filter(
    (item) => item !== null && typeof item === 'object',
  );
  const errorMessage =
    error instanceof Error ? cleanShareText(error.message) : cleanShareText(error);

  return (
    <main style={styles.page} aria-label="教师分享">
      <h1 style={styles.title}>教师分享</h1>

      {loading ? (
        <section aria-busy="true" aria-label="加载中">
          <p role="status" style={styles.visuallyHidden}>
            加载中
          </p>
          <div style={styles.list} aria-hidden="true">
            {[0, 1, 2].map((index) => (
              <div key={index} style={styles.skeletonCard}>
                <div style={{ ...styles.skeletonBar, width: '62%' }} />
                <div style={{ ...styles.skeletonBar, width: '38%', marginTop: 12 }} />
              </div>
            ))}
          </div>
        </section>
      ) : error ? (
        <section style={styles.centerBox} role="alert">
          <p style={styles.errorText}>{errorMessage ?? '加载失败，请重试'}</p>
          <button
            type="button"
            onClick={onRetry}
            disabled={typeof onRetry !== 'function'}
            style={
              typeof onRetry !== 'function'
                ? { ...styles.primaryButton, ...styles.primaryButtonDisabled }
                : styles.primaryButton
            }
          >
            重新加载
          </button>
        </section>
      ) : safeItems.length === 0 ? (
        <section style={styles.centerBox}>
          <EmptyIllustration />
          <p style={styles.hintText}>
            {typeof onCreate === 'function'
              ? '还没有分享，点下面新建第一条。'
              : '暂无可显示的分享。'}
          </p>
          <CreateButton onCreate={onCreate} />
        </section>
      ) : (
        <section>
          <ul style={styles.list}>
            {safeItems.map((item, index) => {
              const title = cleanShareText(item.title) ?? '未命名分享';
              const teacherName = cleanShareText(item.teacherName);
              const dateText = formatShareDate(item.createdAt);
              const url = safeShareUrl(item.url);
              const meta = [teacherName, dateText]
                .filter((part) => part !== null)
                .join(' · ');
              return (
                <li key={`${item.id ?? 'item'}-${index}`} style={styles.card}>
                  <p style={styles.cardTitle}>{title}</p>
                  {meta ? <p style={styles.cardMeta}>{meta}</p> : null}
                  {url ? (
                    <a
                      href={url}
                      style={styles.openLink}
                      {...(/^https?:\/\//i.test(url)
                        ? { target: '_blank', rel: 'noopener noreferrer' }
                        : {})}
                    >
                      打开
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <CreateButton onCreate={onCreate} />
        </section>
      )}
    </main>
  );
}

/**
 * 管理端路由页（/teacher-share）。
 * 后端暂无分享列表/新建端点：明确空状态 + 禁用新建，不编造数据、不假装可用。
 */
export default function TeacherShare() {
  return (
    <div>
      <p style={styles.previewNotice} role="note">
        预览接入：分享列表接口尚未接入（后端暂无分享列表端点），下方为空状态；
        新建分享待接口就绪后开启，现为禁用态。
      </p>
      <TeacherSharePage items={[]} />
    </div>
  );
}
