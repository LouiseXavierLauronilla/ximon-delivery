// Shared by every page after login: API calls, the top bar, small helpers.
// The words shown on screen for the codes saved in the database.
const ROLE_NAMES = {
  owner: 'Owner or manager',
  foreman: 'Foreman or project in charge',
  custodian: 'Warehouse custodian',
  purchaser: 'Purchaser',
  verifier: 'Delivery verifier',
};

const STATUS_LABELS = {
  pending: 'Pending approval',
  approved: 'Approved',
  returned: 'Returned',
  cancelled: 'Cancelled',
  partly_fulfilled: 'Partly fulfilled',
  fulfilled: 'Fulfilled',
};
const STATUS_CLASSES = {
  pending: 'text-bg-warning',
  approved: 'text-bg-success',
  returned: 'text-bg-info',
  cancelled: 'text-bg-secondary',
  partly_fulfilled: 'text-bg-primary',
  fulfilled: 'text-bg-success',
};

// Builds an element without innerHTML, so text from the database can never run as code.
// tag is the HTML tag, props are its settings (class, onclick, ...), children go inside it.
// Example: h('p', { class: 'hint' }, 'Hello') makes <p class="hint">Hello</p>.
// All the pages use h() to build what you see.
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  const settings = props || {};
  for (const key of Object.keys(settings)) {
    const value = settings[key];
    if (value === false || value === null || value === undefined) continue;
    if (key === 'class') {
      el.className = value;
    } else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2), value); // for example, onclick listens for "click"
    } else if (key in el) {
      el[key] = value;
    } else {
      el.setAttribute(key, value);
    }
  }
  // A child can also be a list of elements. flat() opens those lists into one list.
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) {
      el.append(child);
    } else {
      el.append(document.createTextNode(String(child)));
    }
  }
  return el;
}

// Calls the server. options can be left out, or be like { method: 'POST', body: { ... } }.
// Every page uses this to talk to the server. It sends and receives JSON.
// When something fails, it throws an error with the server's message.
async function api(path, options = {}) {
  const request = { method: 'GET', headers: {} };
  if (options.method) request.method = options.method;
  if (options.body) {
    request.headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, request);
  // 401: not logged in any more, so go back to the login page.
  if (res.status === 401) {
    location.href = '/';
    throw new Error('Please log in.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  if (!res.ok) {
    let message = 'Something went wrong.';
    if (data && data.error) message = data.error;
    throw new Error(message);
  }
  return data;
}

// The Log out button.
async function logout() {
  await fetch('/api/logout', { method: 'POST' });
  location.href = '/';
}

// The red number on the Notifications button in the top bar (created in startPage).
let bellBadge = null;

// Call first on every page. Sends the person back if their role may not open the page.
async function startPage(allowedRoles) {
  const user = await api('/api/me');
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    location.href = '/app.html';
    // This never finishes, so the rest of the page's code does not run while the browser leaves.
    return new Promise(() => {});
  }
  const bar = document.getElementById('topbar');
  bar.className = 'brandbar';
  bellBadge = h('span', { class: 'badge text-bg-danger ms-1', hidden: true }, '0');
  bar.replaceChildren(
    h('div', { class: 'container d-flex justify-content-between align-items-center py-2' },
      h('div', null,
        h('a', { href: '/app.html', class: 'text-white text-decoration-none fw-semibold' }, 'Ximon'),
        h('span', { class: 'muted ms-2 small' }, `${user.fullName}, ${ROLE_NAMES[user.role] || user.role}`)),
      h('div', { class: 'd-flex gap-2' },
        h('a', { class: 'btn btn-sm btn-outline-light', href: '/notifications.html' }, 'Notifications', bellBadge),
        h('button', { class: 'btn btn-sm btn-outline-light', type: 'button', onclick: logout }, 'Log out')))
  );
  refreshBell();
  setInterval(refreshBell, 30000);  // check again every 30 seconds
  return user;
}

// Asks the server how many notifications are unread and shows that number in the top bar.
async function refreshBell() {
  try {
    const data = await api('/api/notifications/count');
    bellBadge.textContent = data.unread;
    bellBadge.hidden = data.unread === 0;
  } catch { /* the bell is not worth an error message */ }
}

// A coloured label for a requisition status.
function statusBadge(status) {
  const color = STATUS_CLASSES[status] || 'text-bg-light';
  const label = STATUS_LABELS[status] || status;
  return h('span', { class: `badge ${color}` }, label);
}

// Shows a quantity with at most 2 decimals, like 1,234.5.
function qty(n) {
  return Number(n).toLocaleString('en-PH', { maximumFractionDigits: 2 });
}

// Makes the first letter a capital: "urgent" becomes "Urgent".
function sentence(text) {
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Today's date on this device, written like 2026-11-29.
function todayLocal() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0'); // months start at 0
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Shows the message in the box. An empty message hides the box.
function showError(box, message) {
  box.textContent = message;
  box.hidden = !message;
}

// Issuance slip statuses have their own labels and colours.
const SLIP_LABELS = { prepared: 'Prepared', released: 'Released', acknowledged: 'Received', cancelled: 'Cancelled' };
const SLIP_CLASSES = {
  prepared: 'text-bg-warning',
  released: 'text-bg-info',
  acknowledged: 'text-bg-success',
  cancelled: 'text-bg-secondary',
};
// A coloured label for a slip status.
function slipBadge(status) {
  const color = SLIP_CLASSES[status] || 'text-bg-light';
  const label = SLIP_LABELS[status] || status;
  return h('span', { class: `badge ${color}` }, label);
}
