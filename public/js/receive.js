// The open purchase orders that a verifier can receive against.
const rows = document.getElementById('rows');
const empty = document.getElementById('empty');
const errorBox = document.getElementById('error');

async function load() {
  showError(errorBox, '');
  try {
    const list = await api('/api/purchasing/pos');
    rows.replaceChildren();
    for (const po of list) {
      if (!['open', 'partly_delivered'].includes(po.Status)) continue;
      const late = po.ExpectedDeliveryDate && po.ExpectedDeliveryDate < todayLocal();
      const status = h('td', null, poBadge(po.Status));
      if (late) status.append(h('span', { class: 'badge text-bg-danger ms-2' }, 'Late'));
      rows.append(h('tr', null,
        h('td', null, h('a', { href: `/po.html?id=${po.PurchaseOrderId}` }, po.PoNumber)),
        h('td', null, po.SupplierName),
        h('td', null, po.ProjectCode),
        h('td', null, po.ExpectedDeliveryDate || ''),
        status,
        h('td', null, h('a', { class: 'btn btn-ximon btn-sm', href: `/receive-form.html?po=${po.PurchaseOrderId}` }, 'Receive'))));
    }
    empty.hidden = rows.children.length > 0;
  } catch (err) {
    showError(errorBox, err.message);
  }
}

async function start() {
  await startPage(['verifier', 'purchaser', 'owner']);
  await load();
}

start();
