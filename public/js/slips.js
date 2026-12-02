// The issuance slip list. The custodian also sees what is ready to be released.
const errorBox = document.getElementById('error');
const statusSelect = document.getElementById('status');
let user;

// Custodian only: requisitions that are waiting for a slip.
async function loadReady() {
  const list = await api('/api/slips/releasable');
  const readyRows = document.getElementById('ready-rows');
  readyRows.replaceChildren();
  for (const r of list) {
    const button = h('button', { class: 'btn btn-sm btn-ximon', type: 'button', onclick: () => prepare(r.RequisitionId) }, 'Prepare slip');
    readyRows.append(h('tr', null,
      h('td', null, r.RfNumber), h('td', null, r.ProjectCode), h('td', null, r.RequestedByName),
      h('td', null, r.DateNeeded), h('td', null, sentence(r.Urgency)), h('td', { class: 'num' }, r.LinesToRelease),
      h('td', { class: 'text-end' }, button)));
  }
  document.getElementById('ready-empty').hidden = list.length > 0;
}

// Makes a slip, then opens it.
async function prepare(requisitionId) {
  showError(errorBox, '');
  try {
    const result = await api('/api/slips', { method: 'POST', body: { requisitionId } });
    location.href = `/slip.html?id=${result.id}`;
  } catch (err) {
    showError(errorBox, err.message);
    await loadReady();
  }
}

// The table of all slips.
async function loadSlips() {
  const status = statusSelect.value;
  let url = '/api/slips';
  if (status) url = `/api/slips?status=${encodeURIComponent(status)}`;
  const list = await api(url);

  const rows = document.getElementById('rows');
  rows.replaceChildren();
  for (const s of list) {
    rows.append(h('tr', null,
      h('td', null, h('a', { href: `/slip.html?id=${s.SlipId}` }, s.SlipNumber)),
      h('td', null, s.RfNumber), h('td', null, s.ProjectCode), h('td', null, s.RequestedByName),
      h('td', null, slipBadge(s.Status)), h('td', null, s.PreparedAt), h('td', { class: 'num' }, s.LineCount)));
  }
  document.getElementById('empty').hidden = list.length > 0;
}

// Loads the tables. Only the custodian gets the "ready to release" one.
async function load() {
  showError(errorBox, '');
  try {
    if (user.role === 'custodian') await loadReady();
    await loadSlips();
  } catch (err) {
    showError(errorBox, err.message);
  }
}

// Runs when the page opens. What shows depends on the role.
async function start() {
  user = await startPage(['owner', 'custodian', 'foreman']);
  const isForeman = user.role === 'foreman';
  const title = document.getElementById('title');
  if (isForeman) {
    title.textContent = 'Confirm issued items';
  } else {
    title.textContent = 'Issuance slips';
  }
  document.getElementById('ready').hidden = user.role !== 'custodian';
  const note = document.getElementById('note');
  if (isForeman) {
    note.textContent = 'Slips marked Released are waiting for you. Open one, check the items, and confirm that you received them.';
    note.hidden = false;
  }
  statusSelect.replaceChildren(h('option', { value: '' }, 'All statuses'));
  for (const status of Object.keys(SLIP_LABELS)) {
    statusSelect.append(h('option', { value: status }, SLIP_LABELS[status]));
  }
  // The foreman starts with the slips waiting for him.
  if (isForeman) {
    statusSelect.value = 'released';
  } else {
    statusSelect.value = '';
  }
  statusSelect.addEventListener('change', load);
  await load();
}

start();
