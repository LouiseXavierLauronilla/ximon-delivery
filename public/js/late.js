// POs past their expected delivery date and still open.
const rows = document.getElementById('rows');
const empty = document.getElementById('empty');
const errorBox = document.getElementById('error');

async function load() {
  showError(errorBox, '');
  try {
    const list = await api('/api/delivery/late');
    rows.replaceChildren();
    for (const po of list) {
      rows.append(h('tr', null,
        h('td', null, h('a', { href: `/po.html?id=${po.PurchaseOrderId}` }, po.PoNumber)),
        h('td', null, po.SupplierName),
        h('td', null, po.ExpectedDeliveryDate),
        h('td', { class: 'num' }, po.DaysLate),
        h('td', { class: 'num' }, qty(po.Outstanding))));
    }
    empty.hidden = list.length > 0;
  } catch (err) {
    showError(errorBox, err.message);
  }
}

async function start() {
  await startPage(['purchaser', 'owner']);
  await load();
}

start();
