// The page of one purchase requisition (PR).
// The purchaser prices it and makes the purchase order. The owner decides on it.
// Each function builds one part of the page, and load() near the bottom puts them together.
const content = document.getElementById('content');
const errorBox = document.getElementById('error');
const id = new URLSearchParams(location.search).get('id');
let user;
let flash = ''; // a short "Saved" line shown once after the page reloads

// The details box.
function info(pr) {
  // The purchaser cannot open RF pages, so the RF number is plain text for them.
  let rfCell = 'None';
  if (pr.RfNumber) {
    if (user.role === 'owner') {
      rfCell = h('a', { href: `/requisition.html?id=${pr.RequisitionId}` }, pr.RfNumber);
    } else {
      rfCell = pr.RfNumber;
    }
  }
  if (pr.RfStatus === 'cancelled') {
    rfCell = h('span', null, rfCell, h('span', { class: 'badge text-bg-secondary ms-2' }, 'RF cancelled'));
  }
  const pairs = [
    ['Requisition form', rfCell],
    ['Project', `${pr.ProjectCode}, ${pr.ProjectName}`],
    ['Created', pr.CreatedAt],
    ['Supplier', pr.SupplierName || 'Not chosen yet'],
  ];
  if (pr.Status === 'on_hold' && pr.Reason) pairs.push(['Hold reason', pr.Reason]);
  if (pr.Status === 'cancelled' && pr.Reason) pairs.push(['Cancel reason', pr.Reason]);
  if (pr.DecidedByName) pairs.push(['Decided by', `${pr.DecidedByName}, ${pr.DecidedAt}`]);
  if (pr.OverBudget) pairs.push(['Budget', 'Approved over the project budget']);
  if (pr.OwnerNote) pairs.push(['Owner\'s note', pr.OwnerNote]);
  const box = h('dl', { class: 'info-grid' });
  for (const pair of pairs) {
    const label = pair[0];
    const value = pair[1];
    box.append(h('dt', null, label), h('dd', null, value));
  }
  return box;
}

// The owner can cancel an RF after its purchase requisition was made. The PR is left as it was,
// so say so here, where the purchaser prices it and the owner decides on it.
function rfCancelledNote(pr) {
  if (pr.RfStatus !== 'cancelled' || pr.Status === 'cancelled') return null;
  const open = pr.Status === 'pending' || pr.Status === 'on_hold';
  let next = ''; // what can still be done, only while the owner has not finished with it
  if (open) {
    if (user.role === 'owner') {
      next = ' You can cancel this purchase requisition too.';
    } else {
      next = ' The owner decides whether to cancel it too.';
    }
  }
  return h('div', { class: 'panel p-3 mt-3', role: 'status', id: 'rf-cancelled-note' },
    `${pr.RfNumber} was cancelled after this purchase requisition was made. Nothing here was changed.${next}`);
}

// The lines as saved. The owner always sees this one; the purchaser sees it once the PR is decided.
function linesTable(pr) {
  const body = h('tbody', null);
  for (const l of pr.lines) {
    let unitPrice = 'Not priced';
    if (l.UnitPriceCentavos != null) unitPrice = pesos(l.UnitPriceCentavos);
    let lineTotal = '';
    if (l.LineTotalCentavos != null) lineTotal = pesos(l.LineTotalCentavos);
    body.append(h('tr', null,
      h('td', { class: 'text-nowrap' }, l.Code), h('td', null, l.Description), h('td', null, l.Unit),
      h('td', { class: 'num' }, qty(l.ShortQty)),
      h('td', { class: 'num' }, unitPrice),
      h('td', { class: 'num' }, lineTotal)));
  }

  let total = '';
  if (pr.TotalCentavos != null) total = pesos(pr.TotalCentavos);
  body.append(h('tr', null,
    h('th', { colSpan: 5, class: 'text-end' }, 'Total'),
    h('th', { class: 'num' }, total)));

  return h('div', { class: 'panel table-responsive mt-4' },
    h('table', { class: 'table mb-0' },
      h('thead', null, h('tr', null,
        h('th', null, 'Code'), h('th', null, 'Description'), h('th', null, 'Unit'),
        h('th', { class: 'num' }, 'Short quantity'), h('th', { class: 'num' }, 'Unit price (PHP)'), h('th', { class: 'num' }, 'Line total (PHP)'))),
      body));
}

// The purchaser picks one supplier for the whole PR and types a unit price for each line.
function pricingForm(pr, suppliers) {
  const select = h('select', { class: 'form-select', id: 'supplier', style: 'max-width: 24rem;' },
    h('option', { value: '' }, 'Choose a supplier'));
  let hasActiveSupplier = false;
  let savedSupplierIsActive = false;
  for (const s of suppliers) {
    if (!s.IsActive) continue; // only active suppliers can be picked
    hasActiveSupplier = true;
    if (s.SupplierId === pr.SupplierId) savedSupplierIsActive = true;
    select.append(h('option', { value: s.SupplierId }, s.Name));
  }
  // Start with the supplier saved before, if there is one and it is still active.
  if (pr.SupplierId && savedSupplierIsActive) {
    select.value = String(pr.SupplierId);
  } else {
    select.value = '';
  }

  const totalCell = h('th', { class: 'num' });
  // For each line: a box for the unit price and a cell for the line total. Same order as pr.lines.
  const inputs = [];
  const lineCells = [];
  for (const l of pr.lines) {
    let startPrice = '';
    if (l.UnitPriceCentavos != null) startPrice = pesosPlain(l.UnitPriceCentavos);
    inputs.push(h('input', {
      class: 'form-control form-control-sm num', inputMode: 'decimal', autocomplete: 'off',
      value: startPrice,
      'aria-label': `Unit price of ${l.Code}`, style: 'min-width: 7rem; max-width: 10rem; margin-left: auto;',
    }));
    lineCells.push(h('td', { class: 'num' }));
  }
  const formError = h('p', { class: 'status-bad small mt-3 mb-0', role: 'alert', hidden: true });
  const fillNote = h('p', { class: 'hint mt-2 mb-0' });

  // Works out each line total and the grand total from what is typed in the boxes.
  function recalc() {
    let total = 0;
    let complete = true;
    for (let i = 0; i < pr.lines.length; i += 1) {
      const centavos = toCentavos(inputs[i].value);
      if (centavos === null) {
        lineCells[i].textContent = '';
        complete = false;
        continue;
      }
      const lineTotal = Math.round(Number(pr.lines[i].ShortQty) * centavos);
      lineCells[i].textContent = pesos(lineTotal);
      total += lineTotal;
    }
    // The grand total is shown only when every line has a price.
    if (complete) {
      totalCell.textContent = pesos(total);
    } else {
      totalCell.textContent = '';
    }
  }

  // Updates the totals while a price is typed.
  function whenPriceTyped() {
    showError(formError, '');
    recalc();
  }
  for (const input of inputs) {
    input.addEventListener('input', whenPriceTyped);
  }

  // A new supplier fills the boxes from that supplier's saved prices; empty where it has none.
  select.addEventListener('change', async () => {
    showError(formError, '');
    fillNote.textContent = '';
    if (!select.value) return;
    try {
      const supplier = await api(`/api/purchasing/suppliers/${encodeURIComponent(select.value)}`);
      // A lookup table: item id -> the supplier's saved price.
      const savedPrices = {};
      for (const price of supplier.prices) {
        savedPrices[price.ItemId] = price.UnitPriceCentavos;
      }

      let missing = 0; // how many lines have no saved price
      for (let i = 0; i < pr.lines.length; i += 1) {
        const saved = savedPrices[pr.lines[i].ItemId];
        if (saved == null) {
          inputs[i].value = '';
          missing += 1;
        } else {
          inputs[i].value = pesosPlain(saved);
        }
      }

      if (missing === 0) {
        fillNote.textContent = 'Prices filled from the supplier\'s list. Change any of them if the supplier quoted something else.';
      } else {
        let lineWords = `${missing} lines have`;
        let pronoun = 'them';
        if (missing === 1) {
          lineWords = '1 line has';
          pronoun = 'it';
        }
        fillNote.textContent = `${lineWords} no saved price from this supplier. Type ${pronoun} in.`;
      }
      recalc();
    } catch (err) {
      showError(errorBox, err.message);
    }
  });

  // Checks the boxes, then sends the supplier and prices to the server.
  async function save() {
    showError(formError, '');
    showError(errorBox, '');
    if (!select.value) {
      showError(formError, 'Choose a supplier.');
      return;
    }
    const lines = [];
    for (let i = 0; i < pr.lines.length; i += 1) {
      const centavos = toCentavos(inputs[i].value);
      if (centavos === null) {
        showError(formError, `${pr.lines[i].Code}: ${PRICE_ERROR}`);
        return;
      }
      lines.push({ prLineId: pr.lines[i].PrLineId, unitPriceCentavos: centavos });
    }
    try {
      await api(`/api/purchasing/prs/${id}/prices`, { method: 'PUT', body: { supplierId: Number(select.value), lines: lines } });
      flash = 'Saved. The owner has been notified.';
      await load();
    } catch (err) {
      showError(formError, err.message);
    }
  }

  // The text above the form and on the button depend on how far this PR has gone.
  let intro = 'Choose a supplier and enter a unit price for every line. The owner is notified when you save.';
  let buttonText = 'Save prices';
  if (pr.Status === 'on_hold') {
    intro = 'The owner put this on hold. Change the supplier or the prices and save to send it back for approval.';
    buttonText = 'Save and send back for approval';
  } else if (pr.SupplierId) {
    intro = 'Prices are saved. You can still change the supplier or the prices until the owner decides.';
  }

  let noSupplierHint = null;
  if (!hasActiveSupplier) {
    noSupplierHint = h('p', { class: 'hint mt-2 mb-0' }, 'No active supplier yet. ', h('a', { href: '/suppliers.html' }, 'Add one first.'));
  }

  const body = h('tbody', null);
  for (let i = 0; i < pr.lines.length; i += 1) {
    const l = pr.lines[i];
    body.append(h('tr', null,
      h('td', { class: 'text-nowrap' }, l.Code), h('td', null, l.Description), h('td', null, l.Unit),
      h('td', { class: 'num' }, qty(l.ShortQty)), h('td', null, inputs[i]), lineCells[i]));
  }
  body.append(h('tr', null, h('th', { colSpan: 5, class: 'text-end' }, 'Total'), totalCell));

  recalc();
  return h('div', { class: 'panel p-3 mt-4' },
    h('h2', { class: 'h6' }, 'Supplier and prices'),
    h('p', { class: 'hint' }, intro),
    h('label', { class: 'form-label', htmlFor: 'supplier' }, 'Supplier'),
    select,
    noSupplierHint,
    fillNote,
    h('div', { class: 'table-responsive mt-3' },
      h('table', { class: 'table mb-0 align-middle' },
        h('thead', null, h('tr', null,
          h('th', null, 'Code'), h('th', null, 'Description'), h('th', null, 'Unit'),
          h('th', { class: 'num' }, 'Short quantity'), h('th', { class: 'num' }, 'Unit price (PHP)'), h('th', { class: 'num' }, 'Line total (PHP)'))),
        body)),
    formError,
    h('button', { class: 'btn btn-ximon mt-3', type: 'button', onclick: save }, buttonText));
}

// The owner's decision. Approving needs no reason, except a note when the PR is over the project budget;
// putting on hold and cancelling need a reason.
// pr.decisions lists the buttons that make sense for this status, so the server and the screen agree.
function decisionPanel(pr) {
  if (!pr.decisions || pr.decisions.length === 0) return null;

  // Is this button allowed for this PR?
  function can(action) {
    return pr.decisions.includes(action);
  }

  const reason = h('textarea', {
    class: 'form-control', id: 'decision-reason', rows: 2, maxLength: 300,
    placeholder: 'Reason, required to put on hold or cancel',
  });
  const formError = h('p', { class: 'status-bad small mt-3 mb-0', role: 'alert', hidden: true });
  // Over budget: the owner can still approve, but has to say why. The server checks this again.
  const overBudget = Boolean(pr.budget && pr.budget.overBudget);
  let note = null; // the note box, only when over budget
  if (overBudget) {
    note = h('textarea', {
      class: 'form-control', id: 'decision-note', rows: 2, maxLength: 300,
      placeholder: 'Why are you approving it over the budget?',
    });
  }

  // action is 'approve', 'hold' or 'cancel'.
  // options: reasonNeeded (true or false), confirmText (a question to ask first), done (message afterwards).
  async function decide(action, options) {
    showError(formError, '');
    showError(errorBox, '');
    const text = reason.value.trim();
    if (options.reasonNeeded && !text) {
      showError(formError, 'Write the reason first.');
      return;
    }
    let noteText = '';
    if (note) noteText = note.value.trim();
    if (action === 'approve' && overBudget && !noteText) {
      showError(formError, 'Write why you are approving it over the budget first.');
      return;
    }
    if (options.confirmText && !window.confirm(options.confirmText)) return;

    let body = {};
    if (options.reasonNeeded) {
      body = { reason: text };
    } else if (action === 'approve' && overBudget) {
      body = { note: noteText };
    }
    try {
      await api(`/api/purchasing/prs/${id}/${action}`, { method: 'POST', body: body });
      flash = options.done;
      await load();
    } catch (err) {
      showError(formError, err.message);
    }
  }

  // These three run when the owner presses a button.
  function approve() {
    let question = `Approve ${pr.PrNumber}? The total is PHP ${pesos(pr.TotalCentavos)}.`;
    if (overBudget) {
      question = `Approve ${pr.PrNumber}? The total is PHP ${pesos(pr.TotalCentavos)}. It is over the project budget by PHP ${pesos(pr.budget.overByCentavos)}, and your note is saved with it.`;
    }
    decide('approve', { confirmText: question, done: 'Approved. The purchaser has been notified.' });
  }

  function hold() {
    decide('hold', { reasonNeeded: true, done: 'Put on hold. The purchaser has been notified.' });
  }

  function cancel() {
    decide('cancel', {
      reasonNeeded: true,
      confirmText: `Cancel ${pr.PrNumber}? It stays on file but cannot be reopened. The shortage on the RF stays.`,
      done: 'Cancelled. The purchaser has been notified.',
    });
  }

  let intro = 'Check the supplier, the prices and the total, then decide.';
  if (pr.Status === 'on_hold') {
    intro = 'This purchase requisition is on hold. The purchaser can revise it and send it back for approval, or you can cancel it.';
  } else if (!can('approve')) {
    intro = 'The purchaser has not saved a supplier and prices yet, so it cannot be approved. You can still put it on hold or cancel it.';
  }

  // The Approve button, with the over-budget warning and note box above it when needed.
  let approveArea = null;
  if (can('approve')) {
    approveArea = h('div', { class: 'mb-3' });
    let buttonText = 'Approve';
    if (overBudget) {
      buttonText = 'Approve over budget';
      approveArea.append(h('div', { class: 'mb-2' },
        h('p', { class: 'status-bad fw-semibold mb-2', role: 'status' }, `This is over the project budget by PHP ${pesos(pr.budget.overByCentavos)}. To approve it, write why.`),
        h('label', { class: 'form-label', htmlFor: 'decision-note' }, 'Your note for approving over the budget'),
        note));
    }
    approveArea.append(h('button', { class: 'btn btn-success', type: 'button', onclick: approve }, buttonText));
  }

  const otherButtons = h('div', { class: 'd-flex flex-wrap gap-2 mt-2' });
  if (can('hold')) {
    otherButtons.append(h('button', { class: 'btn btn-outline-secondary', type: 'button', onclick: hold }, 'Put on hold'));
  }
  if (can('cancel')) {
    otherButtons.append(h('button', { class: 'btn btn-outline-danger', type: 'button', onclick: cancel }, 'Cancel purchase requisition'));
  }

  return h('div', { class: 'panel p-3 mt-4' },
    h('h2', { class: 'h6' }, 'Your decision'),
    h('p', { class: 'hint' }, intro),
    approveArea,
    h('label', { class: 'form-label', htmlFor: 'decision-reason' }, 'Reason'),
    reason,
    otherButtons,
    formError);
}

// The budget check, shown to the purchaser and the owner while the owner still has to decide.
function budgetPanel(pr) {
  const b = pr.budget;
  if (!b) return null;
  if (!b.budgetSet) return h('p', { class: 'hint mt-3' }, 'No material budget is set for this project, so nothing is checked.');

  // One row of the budget table.
  function row(label, value) {
    return h('tr', null, h('td', null, label), h('td', { class: 'num' }, value));
  }

  let verdict = h('p', { class: 'status-ok mt-3 mb-0', role: 'status' }, 'Within the budget.');
  if (b.overBudget) {
    verdict = h('p', { class: 'status-bad fw-semibold mt-3 mb-0', role: 'status' }, `Over budget by PHP ${pesos(b.overByCentavos)}.`);
  }

  return h('div', { class: 'panel p-3 mt-4' },
    h('h2', { class: 'h6' }, 'Project budget'),
    h('table', { class: 'table mb-0', style: 'max-width: 32rem;' },
      h('tbody', null,
        row('Material budget (PHP)', pesos(b.budgetCentavos)),
        row('Already promised: POs made and approved PRs (PHP)', pesos(b.committedCentavos)),
        row('Left before this PR (PHP)', pesos(b.remainingCentavos)),
        row('This PR (PHP)', pesos(b.prTotalCentavos)))),
    verdict);
}

// Shown to both roles once the PO exists.
function poPanel(pr) {
  if (!pr.po) return null;
  return h('div', { class: 'panel p-3 mt-4 d-flex flex-wrap align-items-center gap-2' },
    h('span', null, 'Purchase order'),
    h('a', { href: `/po.html?id=${pr.po.PurchaseOrderId}`, class: 'fw-semibold' }, pr.po.PoNumber),
    poBadge(pr.po.Status));
}

// The purchaser makes the purchase order from an approved PR. The boxes start with the values the server would
// use if they were left empty, and the total preview does the same whole-centavo sum as the server.
function poForm(pr) {
  const d = pr.poDefaults;
  const discount = h('input', {
    class: 'form-control', id: 'po-discount', inputMode: 'decimal', autocomplete: 'off', value: String(d.discountPercent), style: 'max-width: 8rem;',
  });
  const date = h('input', { class: 'form-control', id: 'po-date', type: 'date', min: todayLocal(), value: d.expectedDeliveryDate || '', style: 'max-width: 12rem;' });
  const terms = h('input', { class: 'form-control', id: 'po-terms', maxLength: 100, autocomplete: 'off', value: d.paymentTerms });
  const point = h('input', { class: 'form-control', id: 'po-point', maxLength: 200, autocomplete: 'off', value: d.deliveryPoint });
  const formError = h('p', { class: 'status-bad small mt-3 mb-0', role: 'alert', hidden: true });
  const discountLabel = h('td', { class: 'text-end' });
  const discountCell = h('td', { class: 'num' });
  const totalCell = h('th', { class: 'num' });
  const subtotal = pr.TotalCentavos;

  // Shows the discount and total for the percent typed.
  function recalc() {
    const percent = toPercent(discount.value);
    if (percent === null) {
      discountLabel.textContent = 'Less: discount';
      discountCell.textContent = '';
      totalCell.textContent = '';
      return;
    }
    const off = discountOf(subtotal, percent);
    discountLabel.textContent = `Less: ${qty(percent)}% discount`;
    discountCell.textContent = pesos(off);
    totalCell.textContent = pesos(subtotal - off);
  }
  discount.addEventListener('input', () => {
    showError(formError, '');
    recalc();
  });

  const button = h('button', { class: 'btn btn-ximon mt-3', type: 'button' }, 'Make purchase order');
  // Checks the boxes, asks to confirm, then makes the purchase order.
  async function make() {
    showError(formError, '');
    showError(errorBox, '');
    const percent = toPercent(discount.value);
    if (percent === null) {
      showError(formError, PERCENT_ERROR);
      return;
    }
    if (date.value && date.value < todayLocal()) {
      showError(formError, 'The expected delivery date cannot be in the past.');
      return;
    }
    const total = subtotal - discountOf(subtotal, percent);
    if (!window.confirm(`Make the purchase order for PHP ${pesos(total)}? Only one purchase order can be made from this requisition.`)) return;
    button.disabled = true;
    try {
      const made = await api(`/api/purchasing/prs/${id}/po`, {
        method: 'POST',
        body: { discountPercent: percent, expectedDeliveryDate: date.value, paymentTerms: terms.value.trim(), deliveryPoint: point.value.trim() },
      });
      location.href = `/po.html?id=${made.id}&new=1`;
    } catch (err) {
      button.disabled = false;
      showError(formError, err.message);
    }
  }
  button.addEventListener('click', make);

  recalc();
  return h('div', { class: 'panel p-3 mt-4' },
    h('h2', { class: 'h6' }, 'Make purchase order'),
    h('p', { class: 'hint' }, 'The supplier, quantities and prices come from this requisition. Fill in the rest, then make the order. Leave a box empty to use what is shown.'),
    h('div', { class: 'row g-3' },
      h('div', { class: 'col-md-4' }, h('label', { class: 'form-label', htmlFor: 'po-discount' }, 'Discount (%)'), discount),
      h('div', { class: 'col-md-4' }, h('label', { class: 'form-label', htmlFor: 'po-date' }, 'Expected delivery date'), date),
      h('div', { class: 'col-md-4' }, h('label', { class: 'form-label', htmlFor: 'po-terms' }, 'Payment terms'), terms),
      h('div', { class: 'col-12' }, h('label', { class: 'form-label', htmlFor: 'po-point' }, 'Delivery point'), point)),
    h('table', { class: 'table mb-0 mt-3', style: 'max-width: 26rem; margin-left: auto;' },
      h('tbody', null,
        h('tr', null, h('td', { class: 'text-end' }, 'Subtotal'), h('td', { class: 'num' }, pesos(subtotal))),
        h('tr', null, discountLabel, discountCell),
        h('tr', null, h('th', { class: 'text-end' }, 'Total (PHP)'), totalCell))),
    formError,
    button);
}

// Who changed what, and when.
function historyTable(pr) {
  const body = h('tbody', null);
  for (const e of pr.history) {
    let change;
    if (e.FromStatus) {
      change = `${PR_LABELS[e.FromStatus]} to ${PR_LABELS[e.ToStatus]}`;
    } else {
      change = `Created as ${PR_LABELS[e.ToStatus].toLowerCase()}`;
    }
    body.append(h('tr', null,
      h('td', null, e.ChangedAt),
      h('td', null, e.ChangedByName),
      h('td', null, change),
      h('td', null, e.Reason || '')));
  }
  return h('div', null,
    h('h2', { class: 'h6 mt-4' }, 'History'),
    h('div', { class: 'panel table-responsive' },
      h('table', { class: 'table mb-0' },
        h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Who'), h('th', null, 'Change'), h('th', null, 'Reason'))),
        body)));
}

// Gets the PR and builds the page. Which parts show depends on the role and status.
async function load() {
  showError(errorBox, '');
  try {
    const pr = await api(`/api/purchasing/prs/${encodeURIComponent(id)}`);
    // Only the purchaser prices, so only the purchaser needs the supplier list.
    let suppliers = [];
    if (pr.canPrice) suppliers = await api('/api/purchasing/suppliers');

    let savedMessage = null;
    if (flash) savedMessage = h('p', { class: 'status-ok', role: 'status' }, flash);

    // The one who can price sees the form with input boxes. Everyone else sees the saved lines.
    let lines;
    if (pr.canPrice) {
      lines = pricingForm(pr, suppliers);
    } else {
      lines = linesTable(pr);
    }

    const header = h('div', { class: 'd-flex align-items-center gap-3 mb-3' }, h('h1', { class: 'h5 mb-0' }, pr.PrNumber), prBadge(pr.Status));
    const details = h('div', { class: 'panel p-3' }, info(pr));
    const cancelledNote = rfCancelledNote(pr);
    const orderLink = poPanel(pr);
    const budget = budgetPanel(pr);
    let orderForm = null;
    if (pr.canMakePo) orderForm = poForm(pr);

    // Some parts are null when there is nothing to show.
    const blocks = [header, savedMessage, details, cancelledNote, orderLink, lines, budget, orderForm, decisionPanel(pr), historyTable(pr)];
    content.replaceChildren();
    for (const block of blocks) {
      if (block) content.append(block); // skip null, or the page would print the word "null"
    }
    flash = '';
  } catch (err) {
    content.replaceChildren();
    showError(errorBox, err.message);
  }
}

// Runs when the page opens.
async function start() {
  user = await startPage(['purchaser', 'owner']);
  if (!id) {
    showError(errorBox, 'No purchase requisition chosen.');
    return;
  }
  await load();
}

start();
