// Each print type carries an example image (assets/services/) rendered as a
// thumbnail beside its price row, so customers can see what they are ordering.
const documentTypes = [
  ['Black & White', 'Text Only', 'assets/services/bw-text.webp'],
  ['Black & White', 'Image With Text', 'assets/services/bw-image.webp'],
  ['Colored', 'Text Only', 'assets/services/color-text.webp'],
  ['Colored', 'Image With Text', 'assets/services/color-image.webp'],
  ['Full Image', 'Black & White', 'assets/services/full-bw.webp'],
  ['Full Image', 'Colored', 'assets/services/full-color.webp'],
];

const photoSizes = [
  ['Wallet', '2" × 3"'],
  ['2R', '2.5" × 3.5"'],
  ['3R', '3.5" × 5"'],
  ['4R', '4" × 6"'],
  ['5R', '5" × 7"'],
  ['6R', '6" × 8"'],
  ['8R', '8" × 10"'],
  ['A4', '8.3" × 11.7"'],
];

const idPackages = [
  ['Package 1', '8 pcs (1" × 1")'],
  ['Package 2', '4 pcs (2" × 2")'],
  ['Package 3', '4 pcs Passport Size'],
  ['Package 4', '6 pcs (2" × 2")'],
  ['Package 5', '4 pcs (2" × 2"), 8 pcs (1" × 1")'],
  ['Package 6', '6 pcs Passport Size'],
];

const services = [
  {
    id: 'document',
    name: 'Document Printing',
    note: 'Add ₱1 for back-to-back',
    columns: ['Print type', 'Short', 'A4', 'Long'],
    labels: documentTypes,
    prices: [[4, 5, 6], [5, 6, 7], [5, 6, 7], [6, 7, 8], [12, 13, 14], [13, 14, 15]],
  },
  {
    id: 'photocopy',
    name: 'Photocopy',
    note: 'Add ₱1 for back-to-back',
    image: 'assets/services/photocopy.webp',
    imageAlt: 'Two stacked photocopy sheets with grey text lines',
    columns: ['Copy type', 'Short', 'A4', 'Long'],
    labels: documentTypes,
    prices: [[3, 4, 5], [4, 5, 6], [4, 5, 6], [5, 6, 7], [7, 8, 9], [8, 9, 10]],
  },
  {
    id: 'photo',
    name: 'Photo Printing',
    note: 'RC Satin Photopaper',
    image: 'assets/services/photo.webp',
    imageAlt: 'A stack of photo prints in wallet, 4R and A4 sizes showing a mountain and sun picture',
    columns: ['Photo size', 'Price'],
    labels: photoSizes,
    prices: [[5], [8], [15], [20], [25], [30], [35], [40]],
  },
  {
    id: 'rush-id',
    name: 'Rush ID',
    image: 'assets/services/rush-id.webp',
    imageAlt: 'An ID photo sheet with six passport-size portraits ready to be cut',
    columns: ['Package', 'Price'],
    labels: idPackages,
    prices: [[50], [50], [50], [60], [60], [60]],
  },
  {
    id: 'laminating',
    name: 'Laminating',
    note: 'Laminating Film 125 mic',
    image: 'assets/services/laminating.webp',
    imageAlt: 'A laminating pouch sealing a document inside glossy film',
    columns: ['Film size', 'Price'],
    labels: photoSizes,
    prices: [[10], [15], [25], [30], [35], [40], [45], [50]],
  },
  {
    id: 'custom',
    name: 'Custom / Other Products',
    image: 'assets/services/custom.webp',
    imageAlt: 'Custom print products: business cards, a heart magnet, and a small notepad',
    title: 'Other Products & Custom Services',
    products: [
      'Business Card (220 GSM)', 'Sticker Printing', 'Personalized Ref Magnet',
      'Personalized Calendar', 'Personalized Planner', 'Personalized Notepad',
      'Instax Inspired Photos', 'Photo Sintra Board', 'Lapida Sintra Board',
      'Invitation Cards', 'Personalized Magnetic Bookmark',
    ],
  },
];

// Escape data before it is injected into HTML, so pricing/labels stay safe
// if they ever come from an external source instead of the local constants.
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function renderTable({ columns, labels, prices, id }) {
  const headings = columns.map(column => `<th scope="col">${escapeHtml(column)}</th>`).join('');
  const rows = labels.map(([label, detail, image], index) => {
    const rowPrices = prices[index];
    if (!Array.isArray(rowPrices)) {
      // Degrade gracefully instead of breaking the whole price list at load.
      console.warn(`[prices] "${id}": missing price row for "${label}".`);
    }
    const cells = (rowPrices ?? []).map(price => `<td>₱${escapeHtml(price)}</td>`).join('');
    // Optional example image for the row (document printing / photocopy).
    const thumb = image
      ? `<img class="row-thumb" src="${escapeHtml(image)}" alt="" width="240" height="300" loading="lazy">`
      : '';
    return `<tr><th scope="row"${image ? ' class="has-thumb"' : ''}>${escapeHtml(label)} <span class="detail">${escapeHtml(detail)}</span>${thumb}</th>${cells}</tr>`;
  }).join('');

  return `<div class="table-wrap">
    <table aria-labelledby="title-${id}">
      <thead><tr>${headings}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function renderProducts(products) {
  return `<div class="custom">
    <ul class="products">${products.map(product => `<li>${escapeHtml(product)}</li>`).join('')}</ul>
    <p>Call <a href="tel:+639524779127">+63 952-477-9127</a> for a custom quote.</p>
  </div>`;
}

// Unit price for a service row/column. Returns 0 when data is missing.
function priceFor(service, rowIndex, columnIndex = 0) {
  const row = service && service.prices[rowIndex];
  return Array.isArray(row) ? (Number(row[columnIndex]) || 0) : 0;
}

// Pure estimate used by the on-page calculator (and unit tests).
// `rowIndex` is the print type / size / package row; `columnIndex` is the
// paper-size column (0 for single-price services). `backToBack` adds ₱1 per
// copy and only applies to document printing and photocopy.
function estimateTotal({ service, rowIndex = 0, columnIndex = 0, quantity = 1, backToBack = false }) {
  if (!service || service.products) return null;
  const unit = priceFor(service, rowIndex, columnIndex);
  const qty = Math.max(1, Math.floor(Number(quantity) || 1));
  const total = unit * qty;
  if (backToBack && (service.id === 'document' || service.id === 'photocopy')) {
    return total + qty;
  }
  return total;
}

function formatPeso(value) {
  return '₱' + Math.round(value).toLocaleString('en-US');
}

if (typeof document !== 'undefined') {
  const byId = id => document.getElementById(id);

  function initPricingTabs() {
    const tabList = document.querySelector('#service-tabs');
    const panelList = document.querySelector('#service-panels');

    tabList.innerHTML = services.map(({ id, name }) => `
      <button type="button" role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="false" tabindex="-1">${escapeHtml(name)}</button>
    `).join('');

    panelList.innerHTML = services.map(service => `
      <section class="panel" role="tabpanel" id="panel-${service.id}" aria-labelledby="tab-${service.id}" tabindex="0" hidden>
        <header class="panel-head">
          <div class="panel-head-copy">
            <h3 id="title-${service.id}">${escapeHtml(service.title ?? `${service.name} Price List`)}</h3>
            ${service.note ? `<p>${escapeHtml(service.note)}</p>` : ''}
          </div>
          ${service.image ? `<img class="panel-image" src="${escapeHtml(service.image)}" alt="${escapeHtml(service.imageAlt ?? '')}" width="240" height="300" loading="lazy">` : ''}
        </header>
        ${service.products ? renderProducts(service.products) : renderTable(service)}
      </section>
    `).join('');

    const tabs = [...tabList.querySelectorAll('[role="tab"]')];
    const panels = [...panelList.querySelectorAll('[role="tabpanel"]')];

    function selectTab(index, moveFocus = false) {
      tabs.forEach((tab, position) => {
        const selected = position === index;
        tab.setAttribute('aria-selected', selected);
        tab.tabIndex = selected ? 0 : -1;
        panels[position].hidden = !selected;
      });
      if (moveFocus) tabs[index].focus();
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => selectTab(index));
      tab.addEventListener('keydown', event => {
        let next;
        switch (event.key) {
          case 'ArrowRight': next = (index + 1) % tabs.length; break;
          case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
          case 'Home': next = 0; break;
          case 'End': next = tabs.length - 1; break;
          default: return;
        }
        event.preventDefault();
        selectTab(next, true);
      });
    });

    selectTab(0);
  }

  function initEstimator() {
    const serviceSelect = byId('est-service');
    const optionsBox = byId('est-options');
    const qty = byId('est-qty');
    const backLabel = byId('est-back-label');
    const back = byId('est-back');
    const subtotal = byId('est-subtotal');
    const add = byId('est-add');
    const itemList = byId('est-items');
    const empty = byId('est-empty');
    const total = byId('est-total');
    if (!serviceSelect) return;
    const items = [];

    const priced = services.filter(service => !service.products);
    serviceSelect.innerHTML = priced
      .map(service => `<option value="${service.id}">${escapeHtml(service.name)}</option>`).join('');

    let typeSelect = null;
    let sizeSelect = null;

    function rebuildOptions() {
      const service = services.find(service => service.id === serviceSelect.value);
      typeSelect = null;
      sizeSelect = null;

      if (!service || service.products) {
        optionsBox.innerHTML =
          '<p class="estimator-note">Custom products are quoted per order — call us for a price.</p>';
      } else if (service.columns.length >= 3) {
        // Document printing / photocopy: print type + paper size.
        optionsBox.innerHTML = `
          <label>Print type
            <select id="est-type">${service.labels.map(([label, detail], index) =>
              `<option value="${index}">${escapeHtml(label)} ${escapeHtml(detail ?? '')}</option>`).join('')}</select>
          </label>
          <label>Paper size
            <select id="est-size">${service.columns.slice(1).map((column, index) =>
              `<option value="${index}">${escapeHtml(column)}</option>`).join('')}</select>
          </label>`;
      } else {
        // Photo / rush ID / laminating: one size/package selector.
        optionsBox.innerHTML = `
          <label>${escapeHtml(service.columns[0])}
            <select id="est-size">${service.labels.map(([label, detail], index) =>
              `<option value="${index}">${escapeHtml(label)} ${escapeHtml(detail ?? '')}</option>`).join('')}</select>
          </label>`;
      }

      typeSelect = byId('est-type');
      sizeSelect = byId('est-size');
      const supportsBack = service && (service.id === 'document' || service.id === 'photocopy');
      backLabel.hidden = !supportsBack;
      back.checked = false;
      updateEstimate();
    }

    function selectedItem() {
      const service = services.find(service => service.id === serviceSelect.value);
      if (!service || !sizeSelect) return null;
      const rowIndex = typeSelect ? Number(typeSelect.value) : Number(sizeSelect.value);
      const columnIndex = typeSelect ? Number(sizeSelect.value) : 0;
      const quantity = Math.max(1, Math.floor(Number(qty.value) || 1));
      const [label, detail] = service.labels[rowIndex];
      const options = [detail ? `${label} (${detail})` : label];
      if (typeSelect) options.push(service.columns[columnIndex + 1]);
      if (back.checked) options.push('Back-to-back');
      return {
        name: service.name,
        description: options.join(' · '),
        quantity,
        subtotal: estimateTotal({ service, rowIndex, columnIndex, quantity, backToBack: back.checked }),
      };
    }

    function updateEstimate() {
      const item = selectedItem();
      subtotal.textContent = item ? formatPeso(item.subtotal) : '—';
      add.disabled = !item;
    }

    function renderEstimate() {
      empty.hidden = items.length > 0;
      itemList.innerHTML = items.map((item, index) => `
        <li>
          <div><strong>${escapeHtml(item.name)}</strong>
            <span>${escapeHtml(item.description)} · Qty ${item.quantity}</span>
          </div>
          <strong>${formatPeso(item.subtotal)}</strong>
          <button type="button" class="estimate-remove" data-index="${index}"
            aria-label="Remove ${escapeHtml(item.name)} (${escapeHtml(item.description)}), item ${index + 1}">Remove</button>
        </li>
      `).join('');
      total.textContent = formatPeso(items.reduce((sum, item) => sum + item.subtotal, 0));
    }

    serviceSelect.addEventListener('change', rebuildOptions);
    optionsBox.addEventListener('change', updateEstimate);
    [qty, back].forEach(control => control.addEventListener('input', updateEstimate));
    add.addEventListener('click', () => {
      const item = selectedItem();
      if (!item) return;
      items.push(item);
      renderEstimate();
    });
    itemList.addEventListener('click', event => {
      const button = event.target.closest('button[data-index]');
      if (!button) return;
      const index = Number(button.dataset.index);
      items.splice(index, 1);
      renderEstimate();
      const next = itemList.querySelector(`[data-index="${Math.min(index, items.length - 1)}"]`);
      (next || add).focus();
    });

    rebuildOptions();
  }

  initPricingTabs();
  initEstimator();
}
