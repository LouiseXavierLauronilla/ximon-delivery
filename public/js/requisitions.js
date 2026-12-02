// The requisition list page (owner and foreman).
const rows = document.getElementById('rows');
const empty = document.getElementById('empty');
const errorBox = document.getElementById('error');
const statusSelect = document.getElementById('status');

// Gets the list for the chosen status and shows it.
async function load() {
  showError(errorBox, '');
  const status = statusSelect.value;
  try {
    let url = '/api/requisitions';
    if (status) url = `/api/requisitions?status=${encodeURIComponent(status)}`;
    const list = await api(url);

    rows.replaceChildren(); // empty the table, then add one row for each requisition
    for (const r of list) {
      rows.append(h('tr', null,
        h('td', null, h('a', { href: `/requisition.html?id=${r.RequisitionId}` }, r.RfNumber)),
        h('td', null, r.ProjectCode),
        h('td', null, r.DateNeeded),
        h('td', null, sentence(r.Urgency)),
        h('td', null, statusBadge(r.Status)),
        h('td', null, r.RequestedByName),
        h('td', null, r.CreatedAt)));
    }
    empty.hidden = list.length > 0;
  } catch (err) {
    showError(errorBox, err.message);
  }
}

// Runs when the page opens. The title and the first filter depend on the role.
async function start() {
  const user = await startPage(['owner', 'foreman']);
  const isOwner = user.role === 'owner';
  const title = document.getElementById('title');
  if (isOwner) {
    title.textContent = 'Requisitions to review';
  } else {
    title.textContent = 'My requisitions';
  }
  document.getElementById('new').hidden = isOwner;

  statusSelect.replaceChildren(h('option', { value: '' }, 'All statuses'));
  for (const status of Object.keys(STATUS_LABELS)) {
    statusSelect.append(h('option', { value: status }, STATUS_LABELS[status]));
  }
  // The owner starts with the ones waiting for a decision.
  if (isOwner) {
    statusSelect.value = 'pending';
  } else {
    statusSelect.value = '';
  }
  statusSelect.addEventListener('change', load);
  await load();
}

start();
