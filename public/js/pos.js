// The list of purchase orders.
const rows = document.getElementById('rows');
const empty = document.getElementById('empty');
const errorBox = document.getElementById('error');
const statusSelect = document.getElementById('status');
// The delivery verifier sees the POs without money, and cannot open a PR.
let isVerifier = false;

// Gets the list for the chosen status and shows it.
async function load() {
  showError(errorBox, '');
  const status = statusSelect.value;
  try {
    let url = '/api/purchasing/pos';
    if (status) url = `/api/purchasing/pos?status=${encodeURIComponent(status)}`;
    const list = await api(url);

    rows.replaceChildren(); // empty the table, then add one row for each purchase order
    for (const p of list) {
      let prNumber = p.PrNumber || '';
      if (p.PrNumber && !isVerifier) {
        prNumber = h('a', { href: `/pr.html?id=${p.PurchaseRequisitionId}` }, p.PrNumber);
      }
      const row = h('tr', null,
        h('td', null, h('a', { href: `/po.html?id=${p.PurchaseOrderId}` }, p.PoNumber)),
        h('td', null, prNumber),
        h('td', null, p.SupplierName),
        h('td', null, p.ProjectCode),
        h('td', null, p.ExpectedDeliveryDate || ''));
      if (!isVerifier) row.append(h('td', { class: 'num' }, pesos(p.TotalCentavos))); // no money for the verifier
      row.append(
        h('td', null, poBadge(p.Status)),
        h('td', null, p.CreatedAt));
      rows.append(row);
    }
    empty.hidden = list.length > 0;
  } catch (err) {
    showError(errorBox, err.message);
  }
}

// Runs when the page opens: fills the status filter, then loads the list.
async function start() {
  const user = await startPage(['purchaser', 'owner', 'verifier']);
  isVerifier = user.role === 'verifier';
  document.getElementById('total-head').hidden = isVerifier;
  statusSelect.replaceChildren(h('option', { value: '' }, 'All statuses'));
  for (const status of Object.keys(PO_LABELS)) {
    statusSelect.append(h('option', { value: status }, PO_LABELS[status]));
  }
  statusSelect.addEventListener('change', load);
  await load();
}

start();
