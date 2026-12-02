// The page to file a requisition, or to revise a returned one.
const linesBox = document.getElementById('lines');
const errorBox = document.getElementById('error');
const form = document.getElementById('rf-form');
// "?id=5" in the address means we are revising requisition 5.
const editId = new URLSearchParams(location.search).get('id');
let items = [];

// Makes one row: item, quantity and a Remove button.
function lineRow(line = {}) {
  const select = h('select', { class: 'form-select', 'aria-label': 'Item' },
    h('option', { value: '' }, 'Choose an item'));
  for (const i of items) {
    select.append(h('option', { value: String(i.ItemId), selected: i.ItemId === line.itemId },
      `${i.Code}, ${i.Description} (${i.Unit})`));
  }

  // A new line starts empty. A line being revised starts with its old quantity.
  let startQuantity = '';
  if (line.quantity !== undefined && line.quantity !== null) startQuantity = line.quantity;
  const quantity = h('input', { class: 'form-control', type: 'number', min: '0.01', step: 'any',
    'aria-label': 'Quantity', value: startQuantity });

  const unit = h('span', { class: 'input-group-text', style: 'min-width: 3.5rem;' });
  // Shows the unit of the chosen item next to the quantity box.
  function showUnit() {
    unit.textContent = '';
    for (const i of items) {
      if (String(i.ItemId) === select.value) unit.textContent = i.Unit;
    }
  }
  select.addEventListener('change', showUnit);
  showUnit();
  const row = h('div', { class: 'row g-2 mb-2 line-row' },
    h('div', { class: 'col-md-7' }, select),
    h('div', { class: 'col-8 col-md-3' }, h('div', { class: 'input-group' }, quantity, unit)),
    h('div', { class: 'col-4 col-md-2' },
      h('button', { class: 'btn btn-outline-secondary w-100', type: 'button', onclick: () => {
        if (linesBox.children.length > 1) row.remove();
      } }, 'Remove')));
  row.select = select;
  row.quantity = quantity;
  return row;
}

// Reads the whole form into one object, ready to send.
function collect() {
  const lines = [];
  for (const row of linesBox.children) {
    if (!row.select.value && !row.quantity.value) continue; // skip a row left completely empty
    lines.push({ itemId: Number(row.select.value), quantity: Number(row.quantity.value) });
  }
  return {
    projectId: Number(document.getElementById('project').value),
    dateNeeded: document.getElementById('date-needed').value,
    urgency: document.getElementById('urgency').value,
    purpose: document.getElementById('purpose').value,
    lines: lines,
  };
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(errorBox, '');
  try {
    // Revising changes the old requisition (PUT). Otherwise a new one is made (POST).
    let url = '/api/requisitions';
    let method = 'POST';
    if (editId) {
      url = `/api/requisitions/${editId}`;
      method = 'PUT';
    }
    const result = await api(url, { method: method, body: collect() });
    let rfId = editId;
    if (!rfId) rfId = result.id;
    location.href = `/requisition.html?id=${rfId}`;
  } catch (err) {
    showError(errorBox, err.message);
  }
});

// Revise mode: fill the form with the returned requisition so the foreman can fix it and send it again.
async function fillFormForRevision() {
  document.getElementById('title').textContent = 'Revise requisition';
  document.getElementById('submit').textContent = 'Resubmit requisition';
  try {
    const rf = await api(`/api/requisitions/${encodeURIComponent(editId)}`);
    if (!rf.canRevise) {
      form.hidden = true;
      showError(errorBox, 'This requisition cannot be revised.');
      return;
    }
    document.getElementById('project').value = String(rf.ProjectId);
    document.getElementById('date-needed').value = rf.DateNeeded;
    document.getElementById('urgency').value = rf.Urgency;
    document.getElementById('purpose').value = rf.Purpose;
    linesBox.replaceChildren();
    for (const l of rf.lines) {
      linesBox.append(lineRow({ itemId: l.ItemId, quantity: l.Quantity }));
    }
    if (rf.DateNeeded < todayLocal()) showError(errorBox, 'The old date needed has passed. Choose a new date.');
  } catch (err) {
    form.hidden = true;
    showError(errorBox, err.message);
  }
}

// Fills the project list, then shows one empty line, or the old requisition when revising.
async function start() {
  await startPage(['foreman']);
  const projects = await api('/api/projects');
  items = await api('/api/items');

  const projectSelect = document.getElementById('project');
  projectSelect.replaceChildren();
  for (const p of projects) {
    projectSelect.append(h('option', { value: String(p.ProjectId) }, `${p.Code}, ${p.Name}`));
  }
  document.getElementById('date-needed').min = todayLocal();
  document.getElementById('add-line').addEventListener('click', () => linesBox.append(lineRow()));

  if (editId) {
    await fillFormForRevision();
  } else {
    linesBox.append(lineRow());
  }
}

start();
