// One receiving report, with a phone-friendly print view.
const content = document.getElementById('content');
const errorBox = document.getElementById('error');
const params = new URLSearchParams(location.search);
const id = params.get('id');

async function load() {
  showError(errorBox, '');
  try {
    const rr = await api(`/api/delivery/reports/${encodeURIComponent(id)}`);
    const header = h('div', { class: 'd-flex flex-wrap align-items-center gap-3 mb-3' },
      h('h1', { class: 'h5 mb-0' }, rr.ReportNumber),
      h('button', { class: 'btn btn-outline-secondary btn-sm no-print', type: 'button', onclick: () => window.print() }, 'Print'));

    const pairs = [
      ['Purchase order', h('a', { href: `/po.html?id=${rr.PurchaseOrderId}` }, rr.PoNumber)],
      ['Supplier', rr.SupplierName],
      ['Project', `${rr.ProjectCode}, ${rr.ProjectName}`],
      ['Received by', rr.ReceivedByName],
      ['Received at', rr.ReceivedAt],
      ['Supplier delivery receipt', rr.DeliveryReceiptNo || 'Not recorded'],
      ['Remarks', rr.Remarks || 'None'],
      ['Requisition', rr.rf ? rr.rf.rfNumber : 'None'],
    ];
    const info = h('dl', { class: 'info-grid' });
    for (const pair of pairs) info.append(h('dt', null, pair[0]), h('dd', null, pair[1]));

    const body = h('tbody', null);
    for (const line of rr.lines) {
      let rejected = '';
      if (Number(line.QtyRejected) > 0) rejected = `${sentence(line.RejectKind === 'wrong_item' ? 'Wrong item' : line.RejectKind)}: ${line.RejectNote}`;
      body.append(h('tr', null,
        h('td', null, line.Code),
        h('td', null, line.Description),
        h('td', null, line.Unit),
        h('td', { class: 'num' }, qty(line.QtyAccepted)),
        h('td', { class: 'num' }, qty(line.QtyRejected)),
        h('td', null, rejected)));
    }
    const table = h('div', { class: 'panel table-responsive mt-3' },
      h('table', { class: 'table mb-0' },
        h('thead', null, h('tr', null, h('th', null, 'Code'), h('th', null, 'Description'), h('th', null, 'Unit'), h('th', { class: 'num' }, 'Accepted'), h('th', { class: 'num' }, 'Rejected'), h('th', null, 'Reason'))),
        body));

    const photos = h('div', { class: 'mt-3' });
    if (rr.photos.length) {
      photos.append(h('h2', { class: 'h6' }, 'Photos'));
      for (const photo of rr.photos) {
        photos.append(h('img', { src: `/api/delivery/photos/${photo.AttachmentId}`, alt: photo.OriginalName, class: 'img-thumbnail me-2 mb-2', style: 'max-width: 12rem;' }));
      }
    }

    const newMessage = params.get('new') ? h('p', { class: 'status-ok', role: 'status' }, 'Receiving report saved.') : null;
    content.replaceChildren(header, newMessage, h('div', { class: 'panel p-3' }, info), table, photos);
  } catch (err) {
    showError(errorBox, err.message);
  }
}

async function start() {
  await startPage(['verifier', 'purchaser', 'owner', 'custodian']);
  if (!id) {
    showError(errorBox, 'No receiving report chosen.');
    return;
  }
  await load();
}

start();
