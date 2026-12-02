// The page of one issuance slip: details, items, buttons and history.
const content = document.getElementById('content');
const errorBox = document.getElementById('error');
const id = new URLSearchParams(location.search).get('id');
let user;

// The details box.
function info(s) {
  // The custodian cannot open requisition pages, so he gets the number as plain text.
  let requisition = s.RfNumber;
  if (user.role !== 'custodian') {
    requisition = h('a', { href: `/requisition.html?id=${s.RequisitionId}` }, s.RfNumber);
  }
  const pairs = [
    ['Requisition', requisition],
    ['Project', `${s.ProjectCode}, ${s.ProjectName}`],
    ['Requested by', s.RequestedByName],
    ['Purpose', s.Purpose],
    ['Prepared', `${s.PreparedAt} by ${s.PreparedByName}`],
  ];
  if (s.ReleasedAt) pairs.push(['Released', `${s.ReleasedAt} by ${s.ReleasedByName}`]);
  if (s.AcknowledgedAt) pairs.push(['Received', `${s.AcknowledgedAt} by ${s.AcknowledgedByName}`]);
  if (s.Remarks) pairs.push(['Remarks', s.Remarks]);
  const box = h('dl', { class: 'info-grid' });
  for (const pair of pairs) {
    const label = pair[0];
    const value = pair[1];
    box.append(h('dt', null, label), h('dd', null, value));
  }
  return box;
}

// The items table.
function linesTable(s) {
  const body = h('tbody', null);
  for (const l of s.lines) {
    body.append(h('tr', null,
      h('td', null, l.Code), h('td', null, l.Description), h('td', null, l.Unit), h('td', { class: 'num' }, qty(l.Quantity))));
  }
  return h('div', { class: 'panel table-responsive mt-4' },
    h('table', { class: 'table mb-0' },
      h('thead', null, h('tr', null, h('th', null, 'Code'), h('th', null, 'Description'), h('th', null, 'Unit'), h('th', { class: 'num' }, 'Quantity'))),
      body));
}

// Who changed what, and when.
function historyTable(s) {
  const body = h('tbody', null);
  for (const e of s.history) {
    let change = 'Prepared'; // the first entry has no earlier status
    if (e.FromStatus) change = `${SLIP_LABELS[e.FromStatus]} to ${SLIP_LABELS[e.ToStatus]}`;
    body.append(h('tr', null,
      h('td', null, e.ChangedAt), h('td', null, e.ChangedByName),
      h('td', null, change),
      h('td', null, e.Reason || '')));
  }
  return h('div', null,
    h('h2', { class: 'h6 mt-4' }, 'History'),
    h('div', { class: 'panel table-responsive' },
      h('table', { class: 'table mb-0' },
        h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Who'), h('th', null, 'Change'), h('th', null, 'Remarks'))),
        body)));
}

// Runs a button, then reloads the page content.
async function act(path, body, confirmText) {
  if (confirmText && !window.confirm(confirmText)) return;
  try {
    await api(`/api/slips/${id}/${path}`, { method: 'POST', body });
    await load();
  } catch (err) {
    showError(errorBox, err.message);
  }
}

// The custodian releases or cancels. The foreman confirms receipt.
function actions(s) {
  if (user.role === 'custodian' && s.Status === 'prepared') {
    return h('div', { class: 'panel p-3 mt-4' },
      h('p', { class: 'mb-2' }, 'Hand the items to the requestor, then release the slip. Stock is deducted only after the requestor confirms receipt.'),
      h('div', { class: 'd-flex gap-2' },
        h('button', { class: 'btn btn-ximon', type: 'button', onclick: () => act('release') }, 'Release items'),
        h('button', { class: 'btn btn-outline-secondary', type: 'button',
          onclick: () => act('cancel', {}, 'Cancel this slip? You can prepare a new one afterwards.') }, 'Cancel slip')));
  }
  if (user.role === 'custodian' && s.Status === 'released') {
    return h('p', { class: 'hint mt-3 mb-0' }, 'Released. Waiting for the requestor to confirm receipt.');
  }
  if (user.role === 'foreman' && s.Status === 'released' && s.RequestedBy === user.id) {
    const remarks = h('input', { class: 'form-control', id: 'remarks', maxLength: 200, placeholder: 'Remarks (optional)' });
    const sure = h('input', { class: 'form-check-input', type: 'checkbox', id: 'sure' });
    const button = h('button', { class: 'btn btn-ximon', type: 'button', disabled: true,
      onclick: () => act('acknowledge', { remarks: remarks.value }) }, 'Confirm receipt');
    // The button works only after the box is ticked.
    sure.addEventListener('change', () => { button.disabled = !sure.checked; });
    return h('div', { class: 'panel p-3 mt-4' },
      h('p', { class: 'mb-3' }, 'Check the items you received against this slip, then confirm.'),
      h('div', { class: 'mb-3' }, remarks),
      h('div', { class: 'form-check mb-3' }, sure,
        h('label', { class: 'form-check-label', htmlFor: 'sure' }, 'I received these items and checked them against the slip.')),
      button);
  }
  return null;
}

// Gets the slip and builds the page.
async function load() {
  showError(errorBox, '');
  try {
    const s = await api(`/api/slips/${encodeURIComponent(id)}`);
    const blocks = [
      h('div', { class: 'd-flex align-items-center gap-3 mb-3' }, h('h1', { class: 'h5 mb-0' }, s.SlipNumber), slipBadge(s.Status)),
      h('div', { class: 'panel p-3' }, info(s)),
      linesTable(s),
      actions(s), // null when this person has nothing to do on this slip
      historyTable(s),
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
  user = await startPage(['owner', 'custodian', 'foreman']);
  if (!id) {
    showError(errorBox, 'No slip chosen.');
    return;
  }
  await load();
}

start();
