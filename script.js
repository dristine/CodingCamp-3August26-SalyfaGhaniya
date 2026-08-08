/* =============================================
   EXPENSE & BUDGET VISUALIZER — script.js
   All application logic lives here.
   No frameworks. Vanilla JavaScript only.
   ============================================= */

/* =============================================
   1. STATE & CONSTANTS
   ============================================= */

/** Category emoji map for visual flair */
const CATEGORY_ICONS = {
  Food:          '🍔',
  Transport:     '🚗',
  Shopping:      '🛍️',
  Bills:         '💡',
  Entertainment: '🎮',
  Other:         '📦',
};

/**
 * Earthy-tone colors for the doughnut chart — one per category.
 * Order matches: Food, Transport, Shopping, Bills, Entertainment, Other
 */
const CHART_COLORS = [
  '#8B6F47', // Food       — Mocha Brown
  '#B89A78', // Transport  — Warm Tan
  '#6F5845', // Shopping   — Dark Walnut
  '#A68A6D', // Bills      — Sand Brown
  '#C7A982', // Entertainment — Light Caramel
  '#59463A', // Other      — Deep Espresso
];

/** Application state — loaded from / saved to LocalStorage */
let state = {
  transactions:   [],   // Array of transaction objects
  darkMode:       false,
  spendingLimit:  0,    // Monthly spending limit (0 = not set)
  highlightLimit: 0,    // Per-transaction highlight threshold (0 = disabled)
};

/** Active UI filter state */
let filters = {
  search:   '',
  type:     'all',      // 'all' | 'income' | 'expense'
  category: 'all',
  sort:     'newest',
};

/** Chart.js instance — kept in module scope so we can update/destroy it */
let spendingChart = null;

/** ID of transaction pending deletion (set when delete modal opens) */
let pendingDeleteId = null;

/* =============================================
   2. LOCALSTORAGE HELPERS
   ============================================= */

/** Persist the entire state object to LocalStorage */
function saveState() {
  localStorage.setItem('ebv_state', JSON.stringify(state));
}

/** Load state from LocalStorage, falling back to defaults */
function loadState() {
  const raw = localStorage.getItem('ebv_state');
  if (!raw) return;
  try {
    const saved = JSON.parse(raw);
    // Merge saved fields so new state keys are preserved
    state = { ...state, ...saved };
  } catch (e) {
    console.warn('Could not parse saved state:', e);
  }
}

/* =============================================
   3. UTILITIES
   ============================================= */

/** Format a number as USD currency string */
function formatCurrency(amount) {
  return new Intl.NumberFormat('en-US', {
    style:    'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
  }).format(amount);
}

/** Return "January 2026" style label for a Date or date string */
function monthLabel(dateStr) {
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/** Return "YYYY-MM" key for grouping a transaction by month */
function monthKey(dateStr) {
  const d = new Date(dateStr);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/** Generate a unique ID */
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/* =============================================
   4. TOAST NOTIFICATIONS
   ============================================= */

let toastTimer = null;

/**
 * Show a toast message.
 * @param {string} message  - Text to display
 * @param {'success'|'error'|'warning'} type
 */
function showToast(message, type = 'success') {
  const toast = document.getElementById('toast');
  // Clear any previous timer
  if (toastTimer) clearTimeout(toastTimer);

  // Set content & style
  toast.textContent = message;
  toast.className = `toast fixed top-5 right-5 z-50 flex items-center gap-3 px-5 py-3 rounded-xl shadow-lg text-white text-sm font-medium toast-${type} show`;

  // Auto-hide after 3 s
  toastTimer = setTimeout(() => {
    toast.classList.replace('show', 'hide');
    setTimeout(() => {
      toast.classList.add('hidden');
      toast.classList.remove('hide');
    }, 300);
  }, 3000);
}

/* =============================================
   5. DARK MODE
   ============================================= */

/** Apply the current dark mode state to <html> and update the toggle button */
function applyTheme() {
  const html   = document.documentElement;
  const icon   = document.getElementById('themeIcon');
  const label  = document.getElementById('themeLabel');

  if (state.darkMode) {
    html.classList.add('dark');
    icon.textContent  = '🌙';
    label.textContent = 'Dark';
  } else {
    html.classList.remove('dark');
    icon.textContent  = '☀️';
    label.textContent = 'Light';
  }
}

/** Toggle dark/light mode, save, re-render chart (colours change) */
function toggleTheme() {
  state.darkMode = !state.darkMode;
  applyTheme();
  saveState();
  renderChart(); // Chart colours need refresh
}

/* =============================================
   6. BALANCE SUMMARY (TOP CARD)
   ============================================= */

/** Recalculate totals from all transactions and update the balance card */
function updateBalance() {
  const income   = state.transactions
    .filter(t => t.type === 'income')
    .reduce((sum, t) => sum + t.amount, 0);

  const expenses = state.transactions
    .filter(t => t.type === 'expense')
    .reduce((sum, t) => sum + t.amount, 0);

  const balance  = income - expenses;

  document.getElementById('totalBalance').textContent  = formatCurrency(balance);
  document.getElementById('totalIncome').textContent   = formatCurrency(income);
  document.getElementById('totalExpenses').textContent = formatCurrency(expenses);
}

/* =============================================
   7. MONTH SELECT DROPDOWN
   ============================================= */

/**
 * Rebuild the "Select Month" dropdown from unique months found in transactions.
 * Always includes the current month even if no transactions exist for it.
 */
function rebuildMonthSelect() {
  const select  = document.getElementById('monthSelect');
  const current = select.value; // preserve selection

  // Gather unique month keys from transactions
  const keys = new Set(state.transactions.map(t => monthKey(t.date)));

  // Always include current month
  const now = new Date();
  keys.add(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);

  // Sort descending (most recent first)
  const sorted = [...keys].sort((a, b) => b.localeCompare(a));

  select.innerHTML = sorted.map(k => {
    const label = monthLabel(k + '-01');
    return `<option value="${k}">${label}</option>`;
  }).join('');

  // Restore previous selection if still valid
  if (current && [...select.options].some(o => o.value === current)) {
    select.value = current;
  }
}

/* =============================================
   8. MONTHLY SUMMARY
   ============================================= */

/** Calculate and render the monthly summary cards for the selected month */
function updateMonthlySummary() {
  const selectedKey = document.getElementById('monthSelect').value;
  if (!selectedKey) return;

  // Filter transactions belonging to selected month
  const monthly = state.transactions.filter(t => monthKey(t.date) === selectedKey);

  const income   = monthly.filter(t => t.type === 'income')
    .reduce((sum, t) => sum + t.amount, 0);
  const expenses = monthly.filter(t => t.type === 'expense')
    .reduce((sum, t) => sum + t.amount, 0);
  const net      = income - expenses;

  // Top spending category
  const catTotals = {};
  monthly.filter(t => t.type === 'expense').forEach(t => {
    catTotals[t.category] = (catTotals[t.category] || 0) + t.amount;
  });
  const topCat = Object.entries(catTotals)
    .sort((a, b) => b[1] - a[1])[0];

  // Update DOM
  document.getElementById('summaryIncome').textContent  = formatCurrency(income);
  document.getElementById('summaryExpense').textContent = formatCurrency(expenses);
  document.getElementById('summaryNet').textContent     = formatCurrency(net);
  document.getElementById('summaryCount').textContent   = monthly.length;
  document.getElementById('summaryTopCat').textContent  = topCat
    ? `${CATEGORY_ICONS[topCat[0]] || ''} ${topCat[0]}`
    : '—';
}

/* =============================================
   9. SPENDING LIMIT
   ============================================= */

/** Update the spending limit progress bar & warning for the current month */
function updateSpendingLimit() {
  const limitDisplay = document.getElementById('limitDisplay');

  if (!state.spendingLimit || state.spendingLimit <= 0) {
    limitDisplay.classList.add('hidden');
    return;
  }
  limitDisplay.classList.remove('hidden');

  // Current month expenses only
  const now = new Date();
  const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const spent = state.transactions
    .filter(t => t.type === 'expense' && monthKey(t.date) === currentKey)
    .reduce((sum, t) => sum + t.amount, 0);

  const limit   = state.spendingLimit;
  const pct     = Math.min((spent / limit) * 100, 100);
  const rawPct  = (spent / limit) * 100;

  document.getElementById('limitProgressLabel').textContent =
    `${formatCurrency(spent)} / ${formatCurrency(limit)}`;
  document.getElementById('limitPercent').textContent = `${rawPct.toFixed(1)}%`;

  const bar     = document.getElementById('limitProgressBar');
  const warning = document.getElementById('limitWarning');
  const status  = document.getElementById('limitStatus');

  bar.style.width = `${pct}%`;

  // Remove all state classes then apply correct one
  bar.classList.remove('bar-normal', 'bar-warning', 'bar-exceeded');

  if (rawPct >= 100) {
    bar.classList.add('bar-exceeded');
    status.textContent = 'Exceeded!';
    status.style.cssText = 'font-size:0.75rem;font-weight:600;color:#B85C4A;';
    warning.classList.remove('hidden');
    warning.className = 'limit-warning-over mt-3 p-3 rounded-xl text-sm font-medium';
    warning.textContent = '⚠️ You have exceeded your monthly spending limit.';
  } else if (rawPct >= 80) {
    bar.classList.add('bar-warning');
    status.textContent = 'Warning';
    status.style.cssText = 'font-size:0.75rem;font-weight:600;color:#C98845;';
    warning.classList.remove('hidden');
    warning.className = 'limit-warning-near mt-3 p-3 rounded-xl text-sm font-medium';
    warning.textContent = '⚠️ You are close to your monthly spending limit.';
  } else {
    bar.classList.add('bar-normal');
    status.textContent = 'On track';
    status.style.cssText = 'font-size:0.75rem;font-weight:600;color:#6B8F5E;';
    warning.classList.add('hidden');
  }
}

/* =============================================
   10. CHART — SPENDING BY CATEGORY
   ============================================= */

/** Build or refresh the doughnut chart from current expense transactions */
function renderChart() {
  const canvas = document.getElementById('spendingChart');
  const empty  = document.getElementById('chartEmpty');

  // Sum expenses by category
  const catTotals = {};
  state.transactions
    .filter(t => t.type === 'expense')
    .forEach(t => {
      catTotals[t.category] = (catTotals[t.category] || 0) + t.amount;
    });

  const labels = Object.keys(catTotals);
  const data   = Object.values(catTotals);

  if (labels.length === 0) {
    canvas.style.display = 'none';
    empty.classList.remove('hidden');
    if (spendingChart) { spendingChart.destroy(); spendingChart = null; }
    return;
  }

  canvas.style.display = 'block';
  empty.classList.add('hidden');

  // Chart text colour depends on theme
  const textColor = state.darkMode ? '#F5EBDD' : '#5A4030';

  // Assign earthy colors per category label (consistent mapping)
  const COLOR_MAP = {
    Food:          '#8B6F47',
    Transport:     '#B89A78',
    Shopping:      '#6F5845',
    Bills:         '#A68A6D',
    Entertainment: '#C7A982',
    Other:         '#59463A',
  };
  const bgColors = labels.map(l => COLOR_MAP[l] || CHART_COLORS[0]);

  const chartData = {
    labels,
    datasets: [{
      data,
      backgroundColor: bgColors,
      borderColor:     state.darkMode ? '#35251D' : '#FFFDF8',
      borderWidth:     3,
      hoverBorderWidth: 4,
      hoverOffset:     8,
    }],
  };

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: true,
    plugins: {
      legend: {
        position: 'bottom',
        labels: {
          color:    textColor,
          padding:  14,
          font:     { size: 12, family: 'Inter' },
          usePointStyle: true,
          pointStyleWidth: 10,
        },
      },
      tooltip: {
        callbacks: {
          label: ctx => ` ${ctx.label}: ${formatCurrency(ctx.parsed)}`,
        },
      },
    },
    cutout: '65%',
  };

  if (spendingChart) {
    // Update existing chart for smooth animation
    spendingChart.data    = chartData;
    spendingChart.options = chartOptions;
    spendingChart.update();
  } else {
    spendingChart = new Chart(canvas, {
      type:    'doughnut',
      data:    chartData,
      options: chartOptions,
    });
  }
}

/* =============================================
   11. TRANSACTION LIST RENDERING
   ============================================= */

/**
 * Build one transaction item HTML element.
 * Applies highlight class when expense exceeds highlightLimit.
 */
function buildTransactionEl(t) {
  const isIncome   = t.type === 'income';
  const isHighlight = !isIncome
    && state.highlightLimit > 0
    && t.amount > state.highlightLimit;

  const el = document.createElement('div');
  el.className = `transaction-item${isHighlight ? ' highlight-over' : ''}`;
  el.dataset.id = t.id;

  const date = new Date(t.date).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });

  el.innerHTML = `
    <div class="transaction-icon ${isIncome ? 'income-icon' : 'expense-icon'}">
      ${CATEGORY_ICONS[t.category] || '📦'}
    </div>
    <div class="flex-1 min-w-0">
      <p class="transaction-name truncate">${escapeHtml(t.name)}</p>
      <div class="transaction-meta mt-0.5">
        <span class="category-badge">${escapeHtml(t.category)}</span>
        <span>·</span>
        <span>${date}</span>
        ${isHighlight ? `<span class="over-limit-badge">⚠️ Over limit</span>` : ''}
      </div>
    </div>
    <span class="transaction-amount ${isIncome ? 'income-amount' : 'expense-amount'}">
      ${isIncome ? '+' : '-'}${formatCurrency(t.amount)}
    </span>
    <button class="delete-btn" data-id="${t.id}" title="Delete transaction" aria-label="Delete ${escapeHtml(t.name)}">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/>
        <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/>
      </svg>
    </button>
  `;
  return el;
}

/** Escape HTML to prevent XSS in user-provided names */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Apply current filters + sort to state.transactions, then render the list.
 * Also updates the empty state visibility.
 */
function renderTransactions() {
  let list = [...state.transactions];

  // --- Filter by type ---
  if (filters.type !== 'all') {
    list = list.filter(t => t.type === filters.type);
  }

  // --- Filter by category ---
  if (filters.category !== 'all') {
    list = list.filter(t => t.category === filters.category);
  }

  // --- Search ---
  if (filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    list = list.filter(t =>
      t.name.toLowerCase().includes(q) ||
      t.category.toLowerCase().includes(q)
    );
  }

  // --- Sort ---
  switch (filters.sort) {
    case 'oldest':  list.sort((a, b) => new Date(a.date) - new Date(b.date)); break;
    case 'highest': list.sort((a, b) => b.amount - a.amount); break;
    case 'lowest':  list.sort((a, b) => a.amount - b.amount); break;
    default:        list.sort((a, b) => new Date(b.date) - new Date(a.date)); // newest
  }

  const container  = document.getElementById('transactionList');
  const emptyState = document.getElementById('emptyState');

  // Clear existing items (but keep emptyState node)
  [...container.querySelectorAll('.transaction-item')].forEach(el => el.remove());

  if (list.length === 0) {
    emptyState.classList.remove('hidden');
    // Customise empty message based on active filters
    const hasFilter = filters.type !== 'all' || filters.category !== 'all' || filters.search;
    emptyState.querySelector('p').textContent = hasFilter
      ? 'No transactions match your filters.'
      : 'No transactions yet.';
  } else {
    emptyState.classList.add('hidden');
    list.forEach(t => container.appendChild(buildTransactionEl(t)));
  }
}

/* =============================================
   12. FULL UI REFRESH
   ============================================= */

/**
 * Central refresh: call after any data change.
 * Updates every section that depends on transactions or settings.
 */
function refreshAll() {
  updateBalance();
  rebuildMonthSelect();
  updateMonthlySummary();
  updateSpendingLimit();
  renderChart();
  renderTransactions();
}

/* =============================================
   13. ADD TRANSACTION
   ============================================= */

/** Validate and add a new transaction from the form */
function handleAddTransaction(e) {
  e.preventDefault();

  const name     = document.getElementById('itemName').value.trim();
  const amountRaw = document.getElementById('amount').value.trim();
  const category = document.getElementById('category').value;
  const typeEl   = document.querySelector('input[name="type"]:checked');

  // --- Validation ---
  if (!name) {
    showToast('Please enter an item name.', 'error');
    document.getElementById('itemName').focus();
    return;
  }
  if (!amountRaw || isNaN(Number(amountRaw)) || Number(amountRaw) <= 0) {
    showToast('Please enter a valid positive amount.', 'error');
    document.getElementById('amount').focus();
    return;
  }

  const transaction = {
    id:       uid(),
    name,
    amount:   parseFloat(Number(amountRaw).toFixed(2)),
    category,
    type:     typeEl.value,
    date:     new Date().toISOString(),
  };

  // Prepend so newest appears first in raw array
  state.transactions.unshift(transaction);
  saveState();
  refreshAll();

  // Reset form
  e.target.reset();
  // Re-select Income radio as default & update button styles
  document.getElementById('typeIncome').checked = true;
  updateTypeButtons();

  showToast('Transaction added successfully! ✓', 'success');
}

/* =============================================
   14. DELETE TRANSACTION
   ============================================= */

/** Open the confirmation modal for a given transaction ID */
function openDeleteModal(id) {
  pendingDeleteId = id;
  const modal = document.getElementById('confirmModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

/** Close the delete modal without deleting */
function closeDeleteModal() {
  pendingDeleteId = null;
  const modal = document.getElementById('confirmModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

/** Execute the deletion after user confirms */
function confirmDeleteTransaction() {
  if (!pendingDeleteId) return;
  state.transactions = state.transactions.filter(t => t.id !== pendingDeleteId);
  saveState();
  refreshAll();
  closeDeleteModal();
  showToast('Transaction deleted successfully.', 'error');
}

/* =============================================
   15. SPENDING LIMIT FORM
   ============================================= */

function handleSetLimit() {
  const input = document.getElementById('spendingLimitInput');
  const val   = parseFloat(input.value);

  if (!input.value || isNaN(val) || val <= 0) {
    showToast('Please enter a valid spending limit.', 'error');
    input.focus();
    return;
  }

  state.spendingLimit = parseFloat(val.toFixed(2));
  saveState();
  updateSpendingLimit();
  showToast(`Spending limit set to ${formatCurrency(state.spendingLimit)}`, 'success');
}

/* =============================================
   16. HIGHLIGHT LIMIT INPUT
   ============================================= */

function handleHighlightLimit(e) {
  const val = parseFloat(e.target.value);
  state.highlightLimit = (!e.target.value || isNaN(val) || val < 0) ? 0 : val;
  saveState();
  renderTransactions(); // Just re-render the list
}

/* =============================================
   17. TYPE RADIO BUTTON STYLING
   ============================================= */

/** Sync the visual selected class on the type-btn spans */
function updateTypeButtons() {
  const incomeChecked = document.getElementById('typeIncome').checked;
  document.querySelector('.type-income').classList.toggle('selected',  incomeChecked);
  document.querySelector('.type-expense').classList.toggle('selected', !incomeChecked);
}

/* =============================================
   18. EVENT LISTENERS
   ============================================= */

function initEventListeners() {

  /* --- Theme toggle --- */
  document.getElementById('themeToggle').addEventListener('click', toggleTheme);

  /* --- Add Transaction form --- */
  document.getElementById('transactionForm').addEventListener('submit', handleAddTransaction);

  /* --- Type radio buttons visual update --- */
  document.querySelectorAll('input[name="type"]').forEach(radio => {
    radio.addEventListener('change', updateTypeButtons);
  });

  /* --- Delete: event delegation on the transaction list --- */
  document.getElementById('transactionList').addEventListener('click', e => {
    const btn = e.target.closest('.delete-btn');
    if (btn) openDeleteModal(btn.dataset.id);
  });

  /* --- Delete modal buttons --- */
  document.getElementById('cancelDelete').addEventListener('click',  closeDeleteModal);
  document.getElementById('confirmDelete').addEventListener('click', confirmDeleteTransaction);

  /* --- Close modal on backdrop click --- */
  document.getElementById('confirmModal').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeDeleteModal();
  });

  /* --- Spending limit --- */
  document.getElementById('setLimitBtn').addEventListener('click', handleSetLimit);
  document.getElementById('spendingLimitInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') handleSetLimit();
  });

  /* --- Highlight limit --- */
  document.getElementById('highlightLimit').addEventListener('input', handleHighlightLimit);

  /* --- Search --- */
  document.getElementById('searchInput').addEventListener('input', e => {
    filters.search = e.target.value;
    renderTransactions();
  });

  /* --- Type filter buttons --- */
  document.querySelectorAll('.filter-type').forEach(btn => {
    btn.addEventListener('click', () => {
      filters.type = btn.dataset.type;
      // Update active class
      document.querySelectorAll('.filter-type').forEach(b => b.classList.remove('active-filter'));
      btn.classList.add('active-filter');
      renderTransactions();
    });
  });

  /* --- Category filter --- */
  document.getElementById('categoryFilter').addEventListener('change', e => {
    filters.category = e.target.value;
    renderTransactions();
  });

  /* --- Sort --- */
  document.getElementById('sortSelect').addEventListener('change', e => {
    filters.sort = e.target.value;
    renderTransactions();
  });

  /* --- Month select --- */
  document.getElementById('monthSelect').addEventListener('change', updateMonthlySummary);

  /* --- Keyboard: Escape closes modal --- */
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeDeleteModal();
  });
}

/* =============================================
   19. RESTORE SAVED UI SETTINGS
   ============================================= */

/** Populate form controls from saved state (limit inputs etc.) */
function restoreUISettings() {
  // Spending limit input
  if (state.spendingLimit > 0) {
    document.getElementById('spendingLimitInput').value = state.spendingLimit;
  }

  // Highlight limit input
  if (state.highlightLimit > 0) {
    document.getElementById('highlightLimit').value = state.highlightLimit;
  }
}

/* =============================================
   20. APP INIT
   ============================================= */

function init() {
  // 1. Load persisted state
  loadState();

  // 2. Apply saved theme immediately (before paint)
  applyTheme();

  // 3. Restore UI control values
  restoreUISettings();

  // 4. Wire up all event listeners
  initEventListeners();

  // 5. Set initial type button styling
  updateTypeButtons();

  // 6. Initial render of all dynamic sections
  refreshAll();

  // Populate month select before first monthly summary render
  rebuildMonthSelect();
  updateMonthlySummary();
}

// Bootstrap the application once the DOM is ready
document.addEventListener('DOMContentLoaded', init);
