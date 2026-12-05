// One receiving report form for one purchase order.
const content = document.getElementById('content');
const errorBox = document.getElementById('error');
const poId = new URLSearchParams(location.search).get('po');

async function load() {
  showError(errorBox, '');
  try {
    const po = await api(`/api/purchasing/pos/${encodeURIComponent(poId)}`);
    if (po.Status === 'closed') {
      content.replaceChildren(h('p', { class: 'status-bad' }, `${po.PoNumber} is already closed.`));
      return;
    }

    const receipt = h('input', { class: 'form-control', id: 'delivery-receipt', maxLength: 100 });
    const remarks = h('textarea', { class: 'form-control', id: 'remarks', rows: 2, maxLength: 500 });
    const photo = h('input', { class: 'form-control', id: 'photos', type: 'file', accept: 'image/*', capture: 'environment', multiple: true });

    const body = h('tbody', null);
    for (const line of po.lines) {
      const outstanding = Math.round((Number(line.Quantity) - Number(line.QtyReceived)) * 100) / 100;
      const accepted = h('input', { class: 'form-control form-control-sm num', type: 'number', min: '0', step: '0.01', inputmode: 'decimal', value: String(outstanding) });
      const rejected = h('input', { class: 'form-control form-control-sm num', type: 'number', min: '0', step: '0.01', inputmode: 'decimal', value: '0' });
      const reason = h('select', { class: 'form-select form-select-sm' },
        h('option', { value: '' }, 'Choose reason'),
        h('option', { value: 'damaged' }, 'Damaged'),
        h('option', { value: 'wrong_item' }, 'Wrong item'));
      const note = h('input', { class: 'form-control form-control-sm', maxLength: 200, placeholder: 'Short note' });
      const rejectBox = h('div', { class: 'mt-2', hidden: true }, reason, note);

      rejected.addEventListener('input', () => { rejectBox.hidden = Number(rejected.value) <= 0; });
      body.append(h('tr', null,
        h('td', { class: 'text-nowrap' }, line.Code),
        h('td', null, line.Description),
        h('td', null, line.Unit),
        h('td', { class: 'num' }, qty(line.Quantity)),
        h('td', { class: 'num' }, qty(line.QtyReceived)),
        h('td', { class: 'num' }, qty(outstanding)),
        h('td', null, accepted),
        h('td', null, rejected, rejectBox),
        h('td', { hidden: true }, String(line.QtyReceived))));
    }

    const save = h('button', { class: 'btn btn-ximon', type: 'submit', id: 'save-report' }, 'Save receiving report');
    const form = h('form', { novalidate: true },
      h('div', { class: 'd-flex flex-wrap align-items-center gap-3 mb-3' },
        h('h1', { class: 'h5 mb-0' }, po.PoNumber),
        poBadge(po.Status)),
      h('div', { class: 'panel p-3 mb-3' },
        h('div', { class: 'row g-3' },
          h('div', { class: 'col-md-6' }, h('label', { class: 'form-label', htmlFor: 'delivery-receipt' }, 'Supplier delivery receipt number'), receipt),
          h('div', { class: 'col-md-6' }, h('label', { class: 'form-label', htmlFor: 'photos' }, 'Delivery photos'), photo),
          h('div', { class: 'col-12' }, h('label', { class: 'form-label', htmlFor: 'remarks' }, 'Remarks'), remarks))),
      h('div', { class: 'panel table-responsive' },
        h('table', { class: 'table mb-0 align-middle' },
          h('thead', null, h('tr', null,
            h('th', null, 'Code'), h('th', null, 'Description'), h('th', null, 'Unit'),
            h('th', { class: 'num' }, 'Ordered'), h('th', { class: 'num' }, 'Received'),
            h('th', { class: 'num' }, 'Outstanding'), h('th', null, 'Accepted'), h('th', null, 'Rejected'))),
          body)),
      h('div', { class: 'mt-3' }, save));

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      save.disabled = true;
      showError(errorBox, '');
      const lines = [];
      const rows = body.querySelectorAll('tr');
      let poLineIndex = 0;
      for (const row of rows) {
        const line = po.lines[poLineIndex++];
        const fields = row.querySelectorAll('input, select');
        const accepted = fields[0].value === '' ? 0 : Number(fields[0].value);
        const rejected = fields[1].value === '' ? 0 : Number(fields[1].value);
        if (accepted === 0 && rejected === 0) continue;
        lines.push({
          poLineId: line.PoLineId,
          accepted,
          rejected,
          rejectKind: rejected > 0 ? fields[2].value : null,
          rejectNote: rejected > 0 ? fields[3].value.trim() : null,
          seenReceived: Number(line.QtyReceived),
        });
      }
      try {
        const saved = await api('/api/delivery/reports', {
          method: 'POST',
          body: { poId: Number(poId), deliveryReceiptNo: receipt.value, remarks: remarks.value, lines },
        });
        for (const file of photo.files) {
          const formData = new FormData();
          formData.append('photo', file);
          const upload = await fetch(`/api/delivery/reports/${saved.id}/photos`, { method: 'POST', body: formData });
          let data = null;
          try { data = await upload.json(); } catch {}
          if (!upload.ok) throw new Error(data && data.error ? data.error : 'The photo could not be uploaded.');
        }
        location.href = `/rr.html?id=${saved.id}&new=1`;
      } catch (err) {
        showError(errorBox, err.message);
        save.disabled = false;
      }
    });

    content.replaceChildren(form);
  } catch (err) {
    showError(errorBox, err.message);
  }
}

async function start() {
  await startPage(['verifier']);
  if (!poId) {
    showError(errorBox, 'No purchase order chosen.');
    return;
  }
  await load();
}

start();
