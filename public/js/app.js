// Each screen a role may open. When a module builds a screen, set its href.
const ROLE_SCREENS = {
  owner: [
    { label: 'Approve or return requisitions', href: '/requisitions.html' },
    { label: 'Approve purchase requisitions', href: '/prs.html' },
    { label: 'Purchase orders', href: '/pos.html' },
    { label: 'Receiving reports', href: '/rrs.html' },
    { label: 'Item list', href: '/items.html' },
    { label: 'Issuance slips', href: '/slips.html' },
    { label: 'Projects', href: '/projects.html' },
  ],
  foreman: [
    { label: 'File a requisition', href: '/rf-form.html' },
    { label: 'My requisitions', href: '/requisitions.html' },
    { label: 'Confirm issued items', href: '/slips.html' },
  ],
  custodian: [
    { label: 'Item list and stock', href: '/items.html' },
    { label: 'Release items on the issuance slip', href: '/slips.html' },
    { label: 'Receiving reports', href: '/rrs.html' },
    { label: 'Reorder points', href: '/items.html' },
  ],
  purchaser: [
    { label: 'Suppliers', href: '/suppliers.html' },
    { label: 'Purchase requisitions', href: '/prs.html' },
    { label: 'Purchase orders', href: '/pos.html' },
    { label: 'Receiving reports', href: '/rrs.html' },
    { label: 'Late and outstanding deliveries', href: '/late.html' },
  ],
  verifier: [
    { label: 'Open purchase orders', href: '/pos.html' },
    { label: 'Receive a delivery', href: '/receive.html' },
    { label: 'Receiving reports', href: '/rrs.html' },
  ],
};

// Makes one row of the home menu.
function screenRow(screen) {
  let tag = 'div';
  if (screen.href) tag = 'a'; // only a screen that is built can be clicked
  const row = h(tag, { class: 'screen-item', href: screen.href }, h('span', null, screen.label));
  if (!screen.href) row.append(h('span', { class: 'note' }, 'Not built yet'));
  return row;
}

// The home page: show this role's screens, then check that the database answers.
async function start() {
  const user = await startPage();
  const screensBox = document.getElementById('screens');
  const screens = ROLE_SCREENS[user.role] || [];
  for (const screen of screens) {
    screensBox.append(screenRow(screen));
  }

  const health = document.getElementById('health');
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    if (data.ok) {
      health.textContent = `Database connected: ${data.database}`;
      health.className = 'small mb-0 status-ok';
    } else {
      health.textContent = `Database problem: ${data.error}`;
      health.className = 'small mb-0 status-bad';
    }
  } catch {
    health.textContent = 'Cannot reach the server.';
    health.className = 'small mb-0 status-bad';
  }
}

start();
