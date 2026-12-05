// All receiving reports, newest first.
const rows = document.getElementById('rows');
const empty = document.getElementById('empty');
const errorBox = document.getElementById('error');
const search = document.getElementById('search');

async function load() {
  showError(errorBox, '');
  try {
    const query = search.value.trim();
    const url = query ? `/api/delivery/reports?q=${encodeURIComponent(query)}` : '/api/delivery/reports';
    const list = await api(url);
    rows.replaceChildren();
    for (const rr of list) {
      const items = rr.HasRejected ? h('span', { class: 'badge text-bg-danger' }, 'Rejected items') : '';
      rows.append(h('tr', null,
        h('td', null, h('a', { href: `/rr.html?id=${rr.ReportId}` }, rr.ReportNumber)),
        h('td', null, h('a', { href: `/po.html?id=${rr.PurchaseOrderId}` }, rr.PoNumber)),
        h('td', null, rr.ReceivedAt),
        h('td', null, rr.ReceivedByName),
        h('td', null, items)));
    }
    empty.hidden = list.length > 0;
  } catch (err) {
    showError(errorBox, err.message);
  }
}

async function start() {
  await startPage(['verifier', 'purchaser', 'owner', 'custodian']);
  search.addEventListener('input', load);
  await load();
}

start();
