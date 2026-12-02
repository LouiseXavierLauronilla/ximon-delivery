// The notifications page.
const list = document.getElementById('list');
const empty = document.getElementById('empty');
const errorBox = document.getElementById('error');
const markAll = document.getElementById('mark-all');

// Marks it as read, then opens the page it is about.
async function openNotification(n) {
  try {
    if (!n.IsRead) await api(`/api/notifications/${n.NotificationId}/read`, { method: 'POST' });
  } catch { /* still go to the page */ }
  if (n.LinkUrl) {
    location.href = n.LinkUrl;
  } else {
    await load();
    refreshBell();
  }
}

// Makes one notification row.
function row(n) {
  // An unread notification is highlighted and its text is bold.
  let boxClass = 'screen-item note-unread';
  let textClass = 'fw-semibold';
  if (n.IsRead) {
    boxClass = 'screen-item';
    textClass = '';
  }

  // Use our own function instead of just following the link.
  function whenClicked(event) {
    event.preventDefault();
    openNotification(n);
  }

  return h('a', { class: boxClass, href: n.LinkUrl || '#', onclick: whenClicked },
    h('span', { class: textClass }, n.Message),
    h('span', { class: 'note text-nowrap' }, n.CreatedAt));
}

// Gets my notifications from the server and shows them.
async function load() {
  showError(errorBox, '');
  try {
    const data = await api('/api/notifications');
    list.replaceChildren(); // empty the list, then add one row for each notification
    for (const n of data.items) {
      list.append(row(n));
    }
    list.hidden = data.items.length === 0;
    empty.hidden = data.items.length > 0;
    markAll.disabled = data.unread === 0;
  } catch (err) {
    showError(errorBox, err.message);
  }
}

// The "Mark all as read" button.
markAll.addEventListener('click', async () => {
  await api('/api/notifications/read-all', { method: 'POST' });
  await load();
  refreshBell();
});

// Runs when the page opens.
async function start() {
  await startPage();
  await load();
}

start();
