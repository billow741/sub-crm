// --- Teacher Notification System ---

const PUBLIC_VAPID_KEY = "BOA2LGHT-fbTvPMpNOahcwDtsDJRMebMSXGf99sGONyOO7sE3_CkPPvl4sQxsP_dQK3rxt8feaJ4Ryfjt_e1hyo";

function getPortalApiBase() {
  if (typeof API_BASE !== 'undefined') return API_BASE;
  if (window.API_BASE) return window.API_BASE;
  return 'https://api.sunnybridge.qzz.io/api/v1';
}


function setupNotifications() {
  const bellBtn = document.getElementById('notify-bell-btn');
  const badge = document.getElementById('notify-badge');
  if (!bellBtn) return;
  bellBtn.setAttribute('aria-haspopup', 'true');
  bellBtn.setAttribute('aria-expanded', 'false');
  bellBtn.setAttribute('aria-controls', 'notify-dropdown');
  
  // Create Dropdown
  const dropdown = document.createElement('div');
  dropdown.id = 'notify-dropdown';
  dropdown.setAttribute('role', 'region');
  dropdown.setAttribute('aria-label', 'Notifications');
  dropdown.style.cssText = 'position:absolute; right:12px; top:70px; width:min(320px,calc(100vw - 24px)); max-height:400px; background:#fff; border-radius:12px; box-shadow:0 10px 25px rgba(0,0,0,0.15); z-index:9999; display:none; flex-direction:column; overflow:hidden; border:1px solid #e2e8f0;';
  
  const header = document.createElement('div');
  header.style.cssText = 'padding:12px 16px; border-bottom:1px solid #e2e8f0; font-weight:700; font-size:14px; color:#1e293b; display:flex; justify-content:space-between; align-items:center; background:#f8fafc;';
  header.innerHTML = '<span>Notifications<span style="display:block;font-weight:400;font-size:11px;color:#64748b;margin-top:2px;">Schedule changes only. Parent messages are in the Parent Feedback tab.</span></span><button id="notify-enable-btn" style="background:#1D6FB8; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer;">Enable push</button>';
  
  const list = document.createElement('div');
  list.id = 'notify-list';
  list.style.cssText = 'overflow-y:auto; flex:1; max-height:320px; background:#fff; text-align:left;';
  
  dropdown.appendChild(header);
  dropdown.appendChild(list);
  document.body.appendChild(dropdown);
  
  let isOpen = false;
  function setOpen(open) {
    isOpen = open;
    dropdown.style.display = isOpen ? 'flex' : 'none';
    bellBtn.setAttribute('aria-expanded', String(isOpen));
  }
  bellBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!isOpen);
    if (isOpen) {
      loadNotifications().then(() => {
        if (!isOpen) return;
        const first = dropdown.querySelector('#notify-list button') || dropdown.querySelector('#notify-enable-btn');
        if (first) first.focus();
      });
    }
  });

  document.addEventListener('click', (e) => {
    if (isOpen && !dropdown.contains(e.target) && !bellBtn.contains(e.target)) {
      setOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) {
      setOpen(false);
      bellBtn.focus();
    }
  });

  const enableBtn = header.querySelector('#notify-enable-btn');
  function refreshEnableBtn() {
    if (!window.Notification) { enableBtn.style.display = 'none'; return; }
    if (Notification.permission === 'granted') {
      enableBtn.style.display = 'none';
    } else if (Notification.permission === 'denied') {
      // No dead-end button: explain where to re-allow instead.
      const note = document.createElement('span');
      note.style.cssText = 'font-size:11px; color:#475569; font-weight:400; text-align:right; max-width:170px;';
      note.textContent = 'Push blocked — allow notifications in your browser settings';
      enableBtn.replaceWith(note);
    }
  }
  enableBtn.addEventListener('click', async () => {
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        const teacherId = getTeacherId();
        
        if ('serviceWorker' in navigator && 'PushManager' in window) {
          const swReg = await navigator.serviceWorker.ready;
          const subscription = await swReg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: PUBLIC_VAPID_KEY
          });
          
          await fetch(`${getPortalApiBase()}/notifications/subscribe`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(localStorage.getItem('crm_token')?{Authorization:'Bearer '+localStorage.getItem('crm_token')}:{}) },
            body: JSON.stringify({
              user_type: 'teacher',
              user_id: parseInt(teacherId, 10),
              subscription: subscription
            })
          });
        }
        
        if (window.toast) toast('Push notifications are on. Schedule changes will notify you here.','success');
        enableBtn.style.display = 'none';
      } else {
        if (window.toast) toast('Push notification permission was denied. You can allow it in your browser settings.','error');
        refreshEnableBtn();
      }
    } catch (e) {
      console.error('Subscribe push error:', e);
      if (window.toast) toast('Failed to enable push: ' + (e.message || e),'error');
    }
  });
  
  // Initial check
  refreshEnableBtn();
  
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(err => {
      console.warn('Service Worker registration failed:', err);
    });
  }
  
  // Load unread count
  loadNotifications(true);
}

function formatNotifyTime(dateStr) {
  if (!dateStr) return '';
  var str = String(dateStr).trim();
  if (!str.includes('Z') && !str.includes('+')) {
    str = str.replace(' ', 'T') + 'Z';
  }
  var date = new Date(str);
  if (isNaN(date.getTime())) return '';

  var now = new Date();
  var diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
  
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return Math.floor(diffSec / 60) + ' min ago';
  
  var isSameDay = (now.getFullYear() === date.getFullYear() &&
                   now.getMonth() === date.getMonth() &&
                   now.getDate() === date.getDate());
  
  var hours = String(date.getHours()).padStart(2, '0');
  var mins = String(date.getMinutes()).padStart(2, '0');
  
  if (isSameDay) {
    return 'Today ' + hours + ':' + mins;
  }
  
  var year = date.getFullYear();
  var month = String(date.getMonth() + 1).padStart(2, '0');
  var day = String(date.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day + ' ' + hours + ':' + mins;
}

// Simple escape function for UI to prevent XSS
function encHtml(str) {
  return window.escapeHtml ? window.escapeHtml(str) : String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function loadNotifications(onlyCount = false) {
  const teacherId = getTeacherId();
  if (!teacherId) return;
  if (!onlyCount) {
    const listEl = document.getElementById('notify-list');
    if (listEl) listEl.innerHTML = '<div role="status" style="padding:24px 16px; text-align:center; color:#475569; font-size:12px;">Loading notifications…</div>';
  }
  try {
    const res = await apiGet('/notifications/history?user_type=teacher&user_id=' + teacherId);
    let data = [];
    if (Array.isArray(res)) {
      data = res;
    } else if (res && Array.isArray(res.data)) {
      data = res.data;
    } else if (res && res.data && Array.isArray(res.data.data)) {
      data = res.data.data;
    }
    
    const unreadCount = data.filter(n => !n.is_read).length;
    const badge = document.getElementById('notify-badge');
    if (unreadCount > 0) {
      badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
      badge.style.display = 'inline-block';
    } else {
      badge.style.display = 'none';
    }
    
    if (onlyCount) return;
    
    const list = document.getElementById('notify-list');
    if (!list) return;

    if (data.length === 0) {
      list.innerHTML = '<div style="padding:32px 16px; text-align:center; color:#475569; font-size:12px;">No notifications yet</div>';
      return;
    }
    
    let html = '';
    data.forEach(n => {
      const bg = n.is_read ? '#fff' : '#EFF6FC';
      const iconSvg = function(p){return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#175A94" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';};
      const icon = n.action_type === 'cancelled' ? iconSvg('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>')
        : (n.action_type === 'updated' ? iconSvg('<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>')
        : iconSvg('<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>'));
      html += `<button type="button" onclick="markNotifyRead(${Number(n.id) || 0})" style="display:block; width:100%; text-align:left; font:inherit; border:none; padding:12px 16px; border-bottom:1px solid #f1f5f9; background:${bg}; cursor:pointer; transition:background 0.2s;">
        <div style="display:flex; align-items:start; gap:10px;">
          <span style="margin-top:2px; display:inline-flex;">${icon}</span>
          <div style="flex:1;">
            <div style="font-size:13px; font-weight:${n.is_read ? '600' : '800'}; color:#1e293b; margin-bottom:4px;">${!n.is_read ? '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;">Unread: </span>' : ''}${encHtml(n.title)}</div>
            <div style="font-size:12px; color:#475569; line-height:1.4;">${encHtml(n.body)}</div>
            <div style="font-size:11px; color:#475569; margin-top:6px;">${formatNotifyTime(n.created_at)}</div>
          </div>
          ${!n.is_read ? '<span aria-hidden="true" style="width:8px; height:8px; background:#2E7FC2; border-radius:50%; margin-top:6px; flex-shrink:0;"></span>' : ''}
        </div>
      </button>`;
    });
    list.innerHTML = html;
    
  } catch (e) {
    console.error('Failed to load notifications:', e);
    if (!onlyCount) {
      const listEl = document.getElementById('notify-list');
      if (listEl) {
        listEl.innerHTML = '<div role="alert" style="padding:24px 16px; text-align:center; color:#475569; font-size:12px;">' +
          '<div style="margin-bottom:10px;">Could not load notifications.</div>' +
          '<button type="button" onclick="loadNotifications()" style="background:#1D6FB8; color:#fff; border:none; padding:6px 14px; border-radius:6px; font-size:12px; cursor:pointer;">Retry</button></div>';
      }
    }
  }
}

window.markNotifyRead = async function(id) {
  try {
    await fetch(`${getPortalApiBase()}/notifications/${id}/read`, {
      method: 'PATCH',
      headers: { ...(localStorage.getItem('crm_token')?{Authorization:'Bearer '+localStorage.getItem('crm_token')}:{}) }
    });
    loadNotifications(); // Reload list
  } catch (e) {
    console.error(e);
  }
};

// Call setup on load
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setupNotifications);
} else {
  setupNotifications();
}
