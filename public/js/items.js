// The item list page: search, add, edit, adjust a count and see the stock history.
// A "modal" is a pop-up window.
const rows = document.getElementById('rows');
const search = document.getElementById('search');
const empty = document.getElementById('empty');
const form = document.getElementById('item-form');
const formError = document.getElementById('form-error');
const modal = new bootstrap.Modal(document.getElementById('item-modal'));
const lowOnly = document.getElementById('low-only');
const adjustForm = document.getElementById('adjust-form');
const adjustError = document.getElementById('adjust-error');
const adjustModal = new bootstrap.Modal(document.getElementById('adjust-modal'));
const historyModal = new bootstrap.Modal(document.getElementById('history-modal'));
const historyRows = document.getElementById('history-rows');
const historyError = document.getElementById('history-error');

// A short way to find a part of the page by its id.
function field(id) {
  return document.getElementById(id);
}

// The items from the server, and what the logged-in person may do.
let items = [];
let canEdit = false;
let canAdjust = false;
let canHistory = false;
let editingId = null;
let adjustingId = null;

// Draws the table. It runs again each time the search box changes.
function render() {
  const text = search.value.trim().toLowerCase();
  rows.replaceChildren(); // empty the table, then add one row for each item that matches
  let shownCount = 0;

  for (const i of items) {
    // Skip the item if it does not match the search box or the "Low stock only" box.
    const words = `${i.Code} ${i.Description} ${i.Location || ''}`.toLowerCase();
    if (!words.includes(text)) continue;
    if (lowOnly.checked && !i.IsLow) continue;
    shownCount += 1;

    const codeCell = h('td', null, h('strong', null, i.Code));
    if (i.IsTool) codeCell.append(h('span', { class: 'badge text-bg-light ms-2' }, 'tool'));
    if (!i.IsActive) codeCell.append(h('span', { class: 'badge text-bg-secondary ms-2' }, 'inactive'));
    if (i.IsLow) codeCell.append(h('span', { class: 'badge text-bg-danger ms-2' }, 'Low'));

    // Which buttons appear depends on the role of the person logged in.
    const buttons = h('td', { class: 'text-end text-nowrap' });
    if (canHistory) {
      buttons.append(h('button', { class: 'btn btn-sm btn-outline-secondary', type: 'button', onclick: () => openHistory(i) }, 'History'));
    }
    if (canEdit) {
      buttons.append(h('button', { class: 'btn btn-sm btn-outline-secondary ms-1', type: 'button', onclick: () => openForm(i) }, 'Edit'));
    }
    if (canAdjust) {
      buttons.append(h('button', { class: 'btn btn-sm btn-outline-secondary ms-1', type: 'button', onclick: () => openAdjust(i) }, 'Adjust'));
    }

    let rowClass = '';
    if (!i.IsActive) rowClass = 'text-muted';
    rows.append(h('tr', { class: rowClass },
      codeCell,
      h('td', null, i.Description),
      h('td', null, i.Unit),
      h('td', null, i.Location || ''),
      h('td', { class: 'num' }, qty(i.OnHand)),
      h('td', { class: 'num' }, qty(i.Reserved)),
      h('td', { class: 'num' }, qty(i.Available)),
      h('td', { class: 'num' }, qty(i.ReorderPoint)),
      h('td', { class: 'num' }, i.LeadTimeDays),
      buttons));
  }

  empty.hidden = shownCount > 0;
}

// Opens the add or edit window. item is null when adding.
function openForm(item) {
  const title = document.getElementById('modal-title');
  if (item) {
    // Editing: fill the form with the saved values.
    editingId = item.ItemId;
    title.textContent = `Edit ${item.Code}`;
    field('f-code').value = item.Code;
    field('f-description').value = item.Description;
    field('f-unit').value = item.Unit;
    field('f-location').value = item.Location || '';
    field('f-reorder').value = item.ReorderPoint;
    field('f-lead').value = item.LeadTimeDays;
    field('f-tool').checked = Boolean(item.IsTool);
    field('f-active').checked = Boolean(item.IsActive);
  } else {
    // Adding: start with an empty form.
    editingId = null;
    title.textContent = 'Add item';
    field('f-code').value = '';
    field('f-description').value = '';
    field('f-unit').value = '';
    field('f-location').value = '';
    field('f-reorder').value = 0;
    field('f-lead').value = 0;
    field('f-tool').checked = false;
    field('f-active').checked = true;
  }
  field('f-code').disabled = Boolean(item); // the code never changes once documents use it
  field('active-wrap').hidden = !item;
  showError(formError, '');
  modal.show();
}

// Saves the add or edit window.
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(formError, '');
  const body = {
    code: field('f-code').value,
    description: field('f-description').value,
    unit: field('f-unit').value,
    location: field('f-location').value,
    reorderPoint: field('f-reorder').value,
    leadTimeDays: field('f-lead').value,
    isTool: field('f-tool').checked,
    isActive: field('f-active').checked,
  };
  try {
    let url = '/api/items';
    let method = 'POST';
    if (editingId) {
      url = `/api/items/${editingId}`;
      method = 'PUT';
    }
    await api(url, { method: method, body: body });
    modal.hide();
    await load();
  } catch (err) {
    showError(formError, err.message);
  }
});

// The custodian fixes a wrong count: he types what he counted, and the server works out the difference.
function openAdjust(item) {
  adjustingId = item.ItemId;
  document.getElementById('adjust-code').textContent = item.Code;
  document.getElementById('adjust-description').textContent = item.Description;
  document.getElementById('adjust-current').textContent = `${qty(item.OnHand)} ${item.Unit}`;
  document.getElementById('adjust-reserved').textContent = `${qty(item.Reserved)} ${item.Unit}`;
  field('a-counted').value = '';
  field('a-reason').value = '';
  showError(adjustError, '');
  adjustModal.show();
}

// Sends the counted quantity to the server.
adjustForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(adjustError, '');
  const counted = field('a-counted').value;
  if (counted.trim() === '') { // an empty box must not be read as a count of zero
    showError(adjustError, 'Enter the counted quantity.');
    return;
  }
  try {
    await api(`/api/items/${adjustingId}/adjust`, { method: 'POST', body: { counted: Number(counted), reason: field('a-reason').value } });
    adjustModal.hide();
    await load();
  } catch (err) {
    showError(adjustError, err.message);
  }
});

// Read-only stock history of one item: every movement in the stock log, newest first.
// Reserved units are not movements, so they are not listed.
const MOVEMENT_LABELS = { opening: 'Opening balance', receipt: 'Received', issue: 'Issued', return: 'Returned', adjustment: 'Adjusted' };

// A quantity with a "+" in front when stock went up.
function signed(n) {
  if (n > 0) return `+${qty(n)}`;
  return `${qty(n)}`;
}

// Opens the stock history window of one item.
async function openHistory(item) {
  document.getElementById('history-code').textContent = item.Code;
  document.getElementById('history-description').textContent = item.Description;
  document.getElementById('history-check').textContent = '';
  document.getElementById('history-empty').hidden = true;
  document.getElementById('history-more').hidden = true;
  historyRows.replaceChildren();
  showError(historyError, '');
  historyModal.show();
  try {
    const data = await api(`/api/items/${item.ItemId}/history`);
    const check = document.getElementById('history-check');
    if (data.matches) {
      check.className = 'small mb-3 status-ok';
      check.textContent = `The stock log adds up to On hand: ${qty(data.logTotal)} ${data.item.Unit}.`;
    } else {
      check.className = 'small mb-3 status-bad';
      check.textContent = `The stock log adds up to ${qty(data.logTotal)} but On hand is ${qty(data.item.OnHand)}. A movement is missing from the log. Ask the warehouse to check it.`;
    }

    historyRows.replaceChildren();
    for (const r of data.rows) {
      // The last column shows the document number or reason, and the project, when there is one.
      const details = [];
      if (r.Note) details.push(r.Note);
      if (r.ProjectCode) details.push(r.ProjectCode);
      historyRows.append(h('tr', null,
        h('td', { class: 'text-nowrap' }, r.CreatedAt.slice(0, 16)),
        h('td', { class: 'text-nowrap' }, MOVEMENT_LABELS[r.TxType] || r.TxType),
        h('td', { class: 'num' }, signed(r.Quantity)),
        h('td', { class: 'num' }, qty(r.OnHandAfter)),
        h('td', null, r.CreatedByName),
        h('td', null, details.join(' · '))));
    }
    document.getElementById('history-empty').hidden = data.rows.length > 0;
    document.getElementById('history-more').hidden = !data.truncated;
  } catch (err) {
    showError(historyError, err.message);
  }
}

// Gets the items from the server, then draws them.
async function load() {
  let url = '/api/items';
  if (canEdit) url = '/api/items?all=1'; // editors also see inactive items
  items = await api(url);
  render();
}

// Runs when the page opens.
async function start() {
  const user = await startPage();
  canEdit = user.role === 'owner' || user.role === 'custodian';
  canAdjust = user.role === 'custodian';
  canHistory = ['owner', 'custodian', 'purchaser'].includes(user.role);
  const add = document.getElementById('add');
  add.hidden = !canEdit;
  add.addEventListener('click', () => openForm(null));
  search.addEventListener('input', render);
  lowOnly.addEventListener('change', render);
  await load();
}

start();