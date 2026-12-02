// The list of purchase requisitions (purchaser and owner).
const rows = document.getElementById('rows');
const empty = document.getElementById('empty');
const errorBox = document.getElementById('error');
const statusSelect = document.getElementById('status');

// Gets the list for the chosen status and shows it.
async function load() {
  showError(errorBox, '');
  const status = statusSelect.value;
  try {
    let url = '/api/purchasing/prs';
    if (status) url = `/api/purchasing/prs?status=${encodeURIComponent(status)}`;
    const list = await api(url);

    rows.replaceChildren(); // empty the table, then add one row for each purchase requisition
    for (const p of list) {
      const rfCell = h('td', null, p.RfNumber || '');
      if (p.RfStatus === 'cancelled') rfCell.append(h('span', { class: 'badge text-bg-secondary ms-1' }, 'RF cancelled'));

      let total = ''; // there is no total until it is priced
      if (p.TotalCentavos != null) total = pesos(p.TotalCentavos);

      const statusCell = h('td', null, prBadge(p.Status));
      if (p.OverBudget) statusCell.append(h('span', { class: 'badge text-bg-danger ms-1' }, 'Over budget'));

      rows.append(h('tr', null,
        h('td', null, h('a', { href: `/pr.html?id=${p.PurchaseRequisitionId}` }, p.PrNumber)),
        rfCell,
        h('td', null, p.ProjectCode),
        h('td', null, p.SupplierName || ''),
        h('td', { class: 'num' }, `${p.PricedCount} of ${p.LineCount}`),
        h('td', { class: 'num' }, total),
        statusCell,
        h('td', null, p.CreatedAt)));
    }
    empty.hidden = list.length > 0;
  } catch (err) {
    showError(errorBox, err.message);
  }
}

// Runs when the page opens. The title and the first filter depend on the role.
async function start() {
  const user = await startPage(['purchaser', 'owner']);
  const isOwner = user.role === 'owner';
  const title = document.getElementById('title');
  if (isOwner) {
    title.textContent = 'Purchase requisitions to approve';
  } else {
    title.textContent = 'Purchase requisitions';
  }

  statusSelect.replaceChildren(h('option', { value: '' }, 'All statuses'));
  for (const status of Object.keys(PR_LABELS)) {
    statusSelect.append(h('option', { value: status }, PR_LABELS[status]));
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
