// The projects page (owner): add, edit, set the material budget and delete.
const rows = document.getElementById('rows');
const empty = document.getElementById('empty');
const errorBox = document.getElementById('error');
const form = document.getElementById('project-form');
const formError = document.getElementById('form-error');
const modal = new bootstrap.Modal(document.getElementById('project-modal'));

// A short way to find a part of the page by its id.
function field(id) {
  return document.getElementById(id);
}

let editingId = null;
let editingCode = '';

// What is left of the budget. It turns red when below zero.
function leftCell(p) {
  if (p.LeftCentavos === null) return h('td', { class: 'num text-muted' }, '-');
  if (p.LeftCentavos < 0) return h('td', { class: 'num status-bad' }, pesos(p.LeftCentavos), h('span', { class: 'badge text-bg-danger ms-2' }, 'Over'));
  return h('td', { class: 'num' }, pesos(p.LeftCentavos));
}

// Draws the project table.
function render(projects) {
  rows.replaceChildren(); // empty the table, then add one row for each project
  for (const p of projects) {
    // A closed project is shown in grey.
    let rowClass = 'text-muted';
    let status = h('span', { class: 'badge text-bg-secondary' }, 'Closed');
    if (p.Status === 'active') {
      rowClass = '';
      status = h('span', { class: 'badge text-bg-success' }, 'Active');
    }

    let budgetCell = h('td', { class: 'num text-muted' }, 'Not set');
    if (p.MaterialBudgetCentavos > 0) budgetCell = h('td', { class: 'num' }, pesos(p.MaterialBudgetCentavos));

    rows.append(h('tr', { class: rowClass },
      h('td', null, h('strong', null, p.Code)),
      h('td', null, p.Name),
      h('td', null, status),
      budgetCell,
      h('td', { class: 'num' }, pesos(p.PromisedCentavos)),
      leftCell(p),
      h('td', { class: 'text-end' },
        h('button', { class: 'btn btn-sm btn-outline-secondary', type: 'button', onclick: () => openForm(p) }, 'Edit'))));
  }
  empty.hidden = projects.length > 0;
}

// Shows the window. project is null when adding.
function openForm(project) {
  const title = document.getElementById('modal-title');
  if (project) {
    // Editing: fill the form with the saved values.
    editingId = project.ProjectId;
    editingCode = project.Code;
    title.textContent = `Edit ${project.Code}`;
    field('f-code').value = project.Code;
    field('f-name').value = project.Name;
    field('f-budget').value = '';
    if (project.MaterialBudgetCentavos > 0) field('f-budget').value = pesosPlain(project.MaterialBudgetCentavos);
    field('f-status').value = project.Status;
  } else {
    // Adding: start with an empty form.
    editingId = null;
    editingCode = '';
    title.textContent = 'Add project';
    field('f-code').value = '';
    field('f-name').value = '';
    field('f-budget').value = '';
    field('f-status').value = 'active';
  }
  field('f-code').disabled = Boolean(project); // the code never changes once documents use it
  field('status-wrap').hidden = !project;
  field('delete').hidden = !project;
  showError(formError, '');
  modal.show();
}

// Saves the window.
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(formError, '');
  const budget = toBudgetCentavos(field('f-budget').value);
  if (budget === null) {
    showError(formError, 'Enter the material budget in pesos with at most 2 decimals, or leave it empty.');
    return;
  }
  // Editing can change the status. Adding sets the code.
  const body = { name: field('f-name').value, materialBudgetCentavos: budget };
  let url = '/api/projects';
  let method = 'POST';
  if (editingId) {
    body.status = field('f-status').value;
    url = `/api/projects/${editingId}`;
    method = 'PUT';
  } else {
    body.code = field('f-code').value;
  }
  try {
    await api(url, { method: method, body: body });
    modal.hide();
    await load();
  } catch (err) {
    showError(formError, err.message);
  }
});

// An old message stays on screen until the next Save, so clear it as soon as the owner changes the form.
form.addEventListener('input', () => showError(formError, ''));

// Delete for good. The server refuses while any document uses the project, and says so in the form.
async function deleteProject() {
  if (!editingId) return;
  if (!window.confirm(`Delete ${editingCode} for good? This cannot be undone.`)) return;
  showError(formError, '');
  try {
    await api(`/api/projects/${editingId}`, { method: 'DELETE' });
    modal.hide();
    await load();
  } catch (err) {
    showError(formError, err.message);
  }
}

// Gets the projects from the server, then draws them.
async function load() {
  showError(errorBox, '');
  try {
    const projects = await api('/api/projects/all');
    render(projects);
  } catch (err) {
    showError(errorBox, err.message);
  }
}

// Runs when the page opens.
async function start() {
  await startPage(['owner']);
  document.getElementById('add').addEventListener('click', () => openForm(null));
  field('delete').addEventListener('click', deleteProject);
  await load();
}

start();
