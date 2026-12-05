// The page of one purchase order.
const content = document.getElementById('content');
const errorBox = document.getElementById('error');
const params = new URLSearchParams(location.search);
const id = params.get('id');
// The delivery verifier sees the PO without money, cannot open the PR or the print view.
let isVerifier = false;

// The details box.
function info(po) {
  // Join the supplier details that were filled in, with commas.
  const details = [];
  for (const detail of [po.SupplierContact, po.SupplierPhone, po.SupplierEmail, po.SupplierAddress]) {
    if (detail) details.push(detail);
  }
  const supplierDetails = details.join(', ');

  let prCell = 'None';
  if (po.PrNumber) {
    if (isVerifier) {
      prCell = po.PrNumber; // plain text, because the verifier cannot open it
    } else {
      prCell = h('a', { href: `/pr.html?id=${po.PurchaseRequisitionId}` }, po.PrNumber);
    }
  }
  const pairs = [
    ['Purchase requisition', prCell],
    ['Supplier', po.SupplierName],
    ['Supplier details', supplierDetails || 'None saved'],
    ['Project', `${po.ProjectCode}, ${po.ProjectName}`],
    ['Payment terms', po.PaymentTerms || 'Not set'],
    ['Expected delivery', po.ExpectedDeliveryDate || 'Not set'],
    ['Delivery point', po.DeliveryPoint || 'Not set'],
    ['Made by', `${po.CreatedByName}, ${po.CreatedAt}`],
  ];
  const box = h('dl', { class: 'info-grid' });
  for (const pair of pairs) {
    const label = pair[0];
    const value = pair[1];
    box.append(h('dt', null, label), h('dd', null, value));
  }
  return box;
}

// The lines, then the totals laid out like the client's PO: subtotal, discount, other discounts, shipping, total.
function linesTable(po) {
  // One of the total rows under the lines. The last one is bold.
  function totalRow(label, value, bold) {
    let tag = 'td';
    if (bold) tag = 'th';
    return h('tr', null,
      h(tag, { colSpan: 6, class: 'text-end' }, label),
      h(tag, { class: 'num' }, value));
  }

  // The verifier sees the quantities only, so the money columns are added for the others.
  const headRow = h('tr', null,
    h('th', null, 'Code'), h('th', null, 'Description'), h('th', null, 'Unit'),
    h('th', { class: 'num' }, 'Ordered'), h('th', { class: 'num' }, 'Received'));
  if (!isVerifier) {
    headRow.append(h('th', { class: 'num' }, 'Unit price (PHP)'), h('th', { class: 'num' }, 'Line total (PHP)'));
  }

  const body = h('tbody', null);
  for (const l of po.lines) {
    const row = h('tr', null,
      h('td', { class: 'text-nowrap' }, l.Code), h('td', null, l.Description), h('td', null, l.Unit),
      h('td', { class: 'num' }, qty(l.Quantity)), h('td', { class: 'num' }, qty(l.QtyReceived)));
    if (!isVerifier) {
      row.append(h('td', { class: 'num' }, pesos(l.UnitPriceCentavos)), h('td', { class: 'num' }, pesos(l.LineTotalCentavos)));
    }
    body.append(row);
  }

  if (!isVerifier) {
    body.append(
      totalRow('Subtotal', pesos(po.SubtotalCentavos)),
      totalRow(`Less: ${qty(po.DiscountPercent)}% discount`, pesosOrDash(po.DiscountCentavos)),
      totalRow('Other discounts', pesosOrDash(po.OtherDiscountCentavos)),
      totalRow('Shipping', pesosOrDash(po.ShippingCentavos)),
      totalRow('Total', pesos(po.TotalCentavos), true));
  }

  return h('div', { class: 'panel table-responsive mt-4' },
    h('table', { class: 'table mb-0' },
      h('thead', null, headRow),
      body));
}

// Who changed what, and when.
function historyTable(po) {
  const body = h('tbody', null);
  for (const e of po.history) {
    let change;
    if (e.FromStatus) {
      change = `${PO_LABELS[e.FromStatus]} to ${PO_LABELS[e.ToStatus]}`;
    } else {
      change = `Made as ${PO_LABELS[e.ToStatus].toLowerCase()}`;
    }
    body.append(h('tr', null,
      h('td', null, e.ChangedAt),
      h('td', null, e.ChangedByName),
      h('td', null, change)));
  }
  return h('div', null,
    h('h2', { class: 'h6 mt-4' }, 'History'),
    h('div', { class: 'panel table-responsive' },
      h('table', { class: 'table mb-0' },
        h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Who'), h('th', null, 'Change'))),
        body)));
}

// Gets the purchase order and builds the page.
async function load() {
  showError(errorBox, '');
  try {
    const po = await api(`/api/purchasing/pos/${encodeURIComponent(id)}`);
    const header = h('div', { class: 'd-flex flex-wrap align-items-center gap-3 mb-3' },
      h('h1', { class: 'h5 mb-0' }, po.PoNumber), poBadge(po.Status));
    if (!isVerifier) {
      header.append(h('a', { class: 'btn btn-outline-secondary btn-sm', href: `/po-print.html?id=${po.PurchaseOrderId}` }, 'Print view'));
    } else if (po.Status !== 'closed') {
      header.append(h('a', { class: 'btn btn-ximon btn-sm', href: `/receive-form.html?po=${po.PurchaseOrderId}` }, 'Receive delivery'));
    }

    // Shown only right after the purchase order was made.
    let madeMessage = null;
    if (params.get('new')) {
      madeMessage = h('p', { class: 'status-ok', role: 'status' }, 'Purchase order made. Open the print view to print it.');
    }

    const blocks = [
      header,
      madeMessage,
      h('div', { class: 'panel p-3' }, info(po)),
      linesTable(po),
      historyTable(po),
    ];
    content.replaceChildren();
    for (const block of blocks) {
      if (block) content.append(block); // skip null, or the page would print the word "null"
    }
  } catch (err) {
    content.replaceChildren();
    showError(errorBox, err.message);
  }
}

// Runs when the page opens.
async function start() {
  const user = await startPage(['purchaser', 'owner', 'verifier']);
  isVerifier = user.role === 'verifier';
  if (!id) {
    showError(errorBox, 'No purchase order chosen.');
    return;
  }
  await load();
}

start();
