// The suppliers page (purchaser): add, edit and set prices.
const rows = document.getElementById('rows');
const empty = document.getElementById('empty');
const errorBox = document.getElementById('error');
const form = document.getElementById('supplier-form');
const formError = document.getElementById('form-error');
const pricesSection = document.getElementById('prices');
const priceRows = document.getElementById('price-rows');

// A short way to find a part of the page by its id.
function field(id) {
  return document.getElementById(id);
}

let suppliers = [];
let editingId = null;
let pricedSupplierId = null;

// Draws the supplier table.
function render() {
  rows.replaceChildren(); // empty the table, then add one row for each supplier
  for (const s of suppliers) {
    const contact = [];
    if (s.ContactPerson) contact.push(s.ContactPerson);
    if (s.Phone) contact.push(s.Phone);

    // An inactive supplier is shown in grey with a badge.
    let rowClass = '';
    let status = 'Active';
    if (!s.IsActive) {
      rowClass = 'text-muted';
      status = h('span', { class: 'badge text-bg-secondary' }, 'Inactive');
    }

    rows.append(h('tr', { class: rowClass },
      h('td', null, h('strong', null, s.Name)),
      h('td', null, contact.join(', ')),
      h('td', null, s.PaymentTerms || ''),
      h('td', { class: 'num' }, s.LeadTimeDays),
      h('td', { class: 'num' }, s.PriceCount),
      h('td', null, status),
      h('td', { class: 'text-end text-nowrap' },
        h('button', { class: 'btn btn-sm btn-outline-secondary me-2', type: 'button', onclick: () => openForm(s) }, 'Edit'),
        h('button', { class: 'btn btn-sm btn-outline-secondary', type: 'button', onclick: () => showPrices(s.SupplierId) }, 'Prices'))));
  }
  empty.hidden = suppliers.length > 0;
}

// Shows the form. supplier is null when adding.
function openForm(supplier) {
  const title = document.getElementById('form-title');
  if (supplier) {
    // Editing: fill the form with the saved values.
    editingId = supplier.SupplierId;
    title.textContent = `Edit ${supplier.Name}`;
    field('f-name').value = supplier.Name;
    field('f-contact').value = supplier.ContactPerson || '';
    field('f-phone').value = supplier.Phone || '';
    field('f-email').value = supplier.Email || '';
    field('f-address').value = supplier.Address || '';
    field('f-terms').value = supplier.PaymentTerms || '';
    field('f-lead').value = supplier.LeadTimeDays;
    field('f-active').checked = Boolean(supplier.IsActive);
  } else {
    // Adding: start with an empty form.
    editingId = null;
    title.textContent = 'Add supplier';
    field('f-name').value = '';
    field('f-contact').value = '';
    field('f-phone').value = '';
    field('f-email').value = '';
    field('f-address').value = '';
    field('f-terms').value = '';
    field('f-lead').value = 0;
    field('f-active').checked = true;
  }
  field('active-wrap').hidden = !supplier;
  showError(formError, '');
  form.hidden = false;
  field('f-name').focus();
}

// Hides the form.
function closeForm() {
  form.hidden = true;
  editingId = null;
}

// Saves the form.
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(formError, '');
  const body = {
    name: field('f-name').value,
    contactPerson: field('f-contact').value,
    phone: field('f-phone').value,
    email: field('f-email').value,
    address: field('f-address').value,
    paymentTerms: field('f-terms').value,
    leadTimeDays: field('f-lead').value,
    isActive: field('f-active').checked,
  };
  try {
    let url = '/api/purchasing/suppliers';
    let method = 'POST';
    if (editingId) {
      url = `/api/purchasing/suppliers/${editingId}`;
      method = 'PUT';
    }
    await api(url, { method: method, body: body });
    closeForm();
    await load();
  } catch (err) {
    showError(formError, err.message);
  }
});

// One price row: a box for the peso amount and its own Save button.
function priceRow(supplierId, price) {
  let startPrice = '';
  if (price.UnitPriceCentavos != null) startPrice = pesosPlain(price.UnitPriceCentavos);
  const input = h('input', {
    class: 'form-control form-control-sm num', inputMode: 'decimal', autocomplete: 'off',
    value: startPrice,
    placeholder: 'No price yet', 'aria-label': `Price of ${price.Code}`,
  });
  const note = h('span', { class: 'hint ms-2' });
  // Saves the price typed in this row.
  async function save() {
    const centavos = toCentavos(input.value);
    if (centavos === null) {
      note.textContent = PRICE_ERROR;
      note.className = 'status-bad small ms-2';
      return;
    }
    try {
      await api(`/api/purchasing/suppliers/${supplierId}/prices/${price.ItemId}`, { method: 'PUT', body: { unitPriceCentavos: centavos } });
      input.value = pesosPlain(centavos);
      note.textContent = 'Saved';
      note.className = 'status-ok small ms-2';
      refreshCounts();
    } catch (err) {
      note.textContent = err.message;
      note.className = 'status-bad small ms-2';
    }
  }
  // Pressing Enter in the box saves, the same as the Save button.
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') save();
  });
  return h('tr', null,
    h('td', null, h('strong', null, price.Code)),
    h('td', null, price.Description),
    h('td', null, price.Unit),
    h('td', null, input),
    h('td', { class: 'text-nowrap' }, h('button', { class: 'btn btn-sm btn-outline-secondary', type: 'button', onclick: save }, 'Save'), note));
}

// Shows the price list of one supplier.
async function showPrices(supplierId) {
  showError(errorBox, '');
  try {
    const supplier = await api(`/api/purchasing/suppliers/${supplierId}`);
    pricedSupplierId = supplierId;
    document.getElementById('prices-title').textContent = `Prices from ${supplier.Name}`;
    priceRows.replaceChildren();
    for (const price of supplier.prices) {
      priceRows.append(priceRow(supplierId, price));
    }
    pricesSection.hidden = false;
    pricesSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    showError(errorBox, err.message);
  }
}

// The "Items priced" column follows the saves, without losing what is typed in the price boxes.
async function refreshCounts() {
  try {
    suppliers = await api('/api/purchasing/suppliers');
    render();
  } catch { /* the next full load will show it */ }
}

// Gets the suppliers from the server, then draws them.
async function load() {
  showError(errorBox, '');
  try {
    suppliers = await api('/api/purchasing/suppliers');
    render();
    // Hide the price list if its supplier is no longer in the table.
    if (pricedSupplierId) {
      let stillListed = false;
      for (const s of suppliers) {
        if (s.SupplierId === pricedSupplierId) stillListed = true;
      }
      if (!stillListed) pricesSection.hidden = true;
    }
  } catch (err) {
    showError(errorBox, err.message);
  }
}

// Runs when the page opens.
async function start() {
  await startPage(['purchaser']);
  document.getElementById('add').addEventListener('click', () => openForm(null));
  document.getElementById('cancel').addEventListener('click', closeForm);
  await load();
}

start();
