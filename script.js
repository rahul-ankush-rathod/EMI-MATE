/* =========================================================
   EMI Mate — Vanilla JS Engine
   Local Storage • Accurate Date Math • Chart.js • Notifications
   ========================================================= */

(() => {
  "use strict";

  const STORAGE_KEY = "emi_mate_data_v1";
  const NOTIFY_LOG_KEY = "emi_mate_notify_log_v1";

  const CURRENCY_LOCALES = {
    INR: { locale: "en-IN", currency: "INR" },
    USD: { locale: "en-US", currency: "USD" },
    EUR: { locale: "de-DE", currency: "EUR" },
    GBP: { locale: "en-GB", currency: "GBP" },
    AED: { locale: "en-AE", currency: "AED" },
  };

  const VIEW_TITLES = {
    dashboard: "Dashboard",
    emis: "My EMIs",
    payments: "Payments & History",
    calendar: "EMI Calendar",
    analytics: "Analytics & Reports",
    settings: "Settings",
  };

  // Default state
  const defaultState = () => ({
    emis: [],
    payments: {}, // key: `${emiId}_${installmentNumber}` -> { emiId, installmentNumber, paidDate }
    settings: {
      theme: "light",
      currency: "INR",
      notificationsEnabled: false,
    },
  });

  let state = loadState();
  let currentView = "dashboard";
  let calCursor = new Date();
  calCursor.setDate(1);
  let selectedCalDate = toISODate(new Date());
  let paidOutstandingChart = null;
  let monthlyBarChart = null;
  let activeDetailEmiId = null;

  // ==================== Storage ====================
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        emis: Array.isArray(parsed.emis) ? parsed.emis : [],
        payments: parsed.payments && typeof parsed.payments === "object" ? parsed.payments : {},
        settings: { ...defaultState().settings, ...(parsed.settings || {}) },
      };
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  // ==================== Helpers ====================
  function escapeHTML(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function generateId() {
    return "emi_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function formatCurrency(amount) {
    const cfg = CURRENCY_LOCALES[state.settings.currency] || CURRENCY_LOCALES.INR;
    return new Intl.NumberFormat(cfg.locale, {
      style: "currency",
      currency: cfg.currency,
      maximumFractionDigits: 2,
      minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    }).format(Number(amount) || 0);
  }

  // Reliable local-date ISO string (YYYY-MM-DD) avoiding UTC shift bugs
  function toISODate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function parseISODate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function formatDisplayDate(iso) {
    if (!iso) return "—";
    const d = parseISODate(iso);
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }

  function getDaysInMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
  }

  // Computes installment due date safely handling month-end & leap years
  function getInstallmentDueDate(firstDateISO, dueDay, index) {
    const start = parseISODate(firstDateISO);
    const targetMonthIndex = start.getMonth() + index;
    const year = start.getFullYear() + Math.floor(targetMonthIndex / 12);
    const month = ((targetMonthIndex % 12) + 12) % 12;
    const maxDay = getDaysInMonth(year, month);
    const day = Math.min(Number(dueDay), maxDay);
    return toISODate(new Date(year, month, day));
  }

  function getTodayISO() {
    return toISODate(new Date());
  }

  function paymentKey(emiId, installmentNumber) {
    return `${emiId}_${installmentNumber}`;
  }

  // ==================== Core EMI Calculations ====================
  function buildScheduleForEMI(emi) {
    const today = getTodayISO();
    const schedule = [];
    const tenure = Number(emi.tenure);
    const amount = Number(emi.amount);

    for (let i = 0; i < tenure; i++) {
      const installmentNumber = i + 1;
      const dueDate = getInstallmentDueDate(emi.firstDate, emi.dueDay, i);
      const key = paymentKey(emi.id, installmentNumber);
      const payment = state.payments[key];
      let status = "pending";
      let paidDate = null;

      if (payment) {
        status = "paid";
        paidDate = payment.paidDate;
      } else if (dueDate < today) {
        status = "overdue";
      }

      schedule.push({
        key,
        emiId: emi.id,
        emiName: emi.name,
        lender: emi.lender,
        category: emi.category,
        installmentNumber,
        tenure,
        dueDate,
        amount,
        status,
        paidDate,
      });
    }
    return schedule;
  }

  function getAllInstallments() {
    return state.emis.flatMap((emi) => buildScheduleForEMI(emi));
  }

  function getEmiStats(emi) {
    const schedule = buildScheduleForEMI(emi);
    const totalRepayment = Number(emi.amount) * Number(emi.tenure);
    const paidInstallments = schedule.filter((s) => s.status === "paid").length;
    const remainingInstallments = schedule.length - paidInstallments;
    const totalPaid = paidInstallments * Number(emi.amount);
    const outstanding = Math.max(0, totalRepayment - totalPaid);
    const pct = totalRepayment > 0 ? Math.min(100, (totalPaid / totalRepayment) * 100) : 0;
    const nextUnpaid = schedule.find((s) => s.status !== "paid") || null;
    const completionDate = schedule.length ? schedule[schedule.length - 1].dueDate : null;
    const isCompleted = remainingInstallments === 0 && schedule.length > 0;

    return {
      schedule,
      totalRepayment,
      paidInstallments,
      remainingInstallments,
      totalPaid,
      outstanding,
      pct,
      nextDueDate: nextUnpaid ? nextUnpaid.dueDate : null,
      completionDate,
      isCompleted,
    };
  }

  // ==================== Toast ====================
  function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3200);
  }

  // ==================== Theme & Navigation ====================
  function applyTheme(theme) {
    const t = theme === "dark" ? "dark" : "light";
    state.settings.theme = t;
    document.documentElement.setAttribute("data-theme", t);

    const iconName = t === "dark" ? "sun" : "moon";
    const label = t === "dark" ? "Light Mode" : "Dark Mode";
    const sidebarIcon = document.getElementById("sidebarThemeIcon");
    const mobileIcon = document.getElementById("mobileThemeIcon");
    const sidebarLabel = document.getElementById("sidebarThemeLabel");
    const settingSelect = document.getElementById("settingThemeSelect");

    if (sidebarIcon) sidebarIcon.setAttribute("data-lucide", iconName);
    if (mobileIcon) mobileIcon.setAttribute("data-lucide", iconName);
    if (sidebarLabel) sidebarLabel.textContent = label;
    if (settingSelect) settingSelect.value = t;

    lucide.createIcons();
    if (currentView === "analytics") renderAnalytics();
  }

  function switchView(viewName) {
    if (!VIEW_TITLES[viewName]) return;
    currentView = viewName;

    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add("active");

    document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    document.getElementById("pageTitle").textContent = VIEW_TITLES[viewName];
    renderCurrentView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderCurrentView() {
    switch (currentView) {
      case "dashboard":
        renderDashboard();
        break;
      case "emis":
        renderEmis();
        break;
      case "payments":
        populatePaymentFilters();
        renderPayments();
        break;
      case "calendar":
        renderCalendar();
        break;
      case "analytics":
        renderAnalytics();
        break;
      case "settings":
        renderSettings();
        break;
    }
    updateNotifyDot();
    lucide.createIcons();
  }

  // ==================== 1. Dashboard ====================
  function renderDashboard() {
    let monthlyCommitment = 0;
    let totalPaid = 0;
    let totalOutstanding = 0;
    let totalPool = 0;
    let activeCount = 0;
    let completedCount = 0;

    state.emis.forEach((emi) => {
      const s = getEmiStats(emi);
      totalPaid += s.totalPaid;
      totalOutstanding += s.outstanding;
      totalPool += s.totalRepayment;
      if (s.isCompleted) {
        completedCount++;
      } else {
        activeCount++;
        monthlyCommitment += Number(emi.amount);
      }
    });

    const overallPct = totalPool > 0 ? Math.min(100, (totalPaid / totalPool) * 100) : 0;

    document.getElementById("statMonthlyCommitment").textContent = formatCurrency(monthlyCommitment);
    document.getElementById("statActiveCount").textContent = `${activeCount} active EMI${activeCount !== 1 ? "s" : ""}`;
    document.getElementById("statTotalPaid").textContent = formatCurrency(totalPaid);
    document.getElementById("statCompletedCount").textContent = `${completedCount} completed EMI${completedCount !== 1 ? "s" : ""}`;
    document.getElementById("statTotalOutstanding").textContent = formatCurrency(totalOutstanding);
    document.getElementById("statOverallPctMeta").textContent = `${overallPct.toFixed(1)}% repaid overall`;
    document.getElementById("statRepaymentPct").textContent = `${overallPct.toFixed(1)}%`;
    document.getElementById("statOverallProgressBar").style.width = `${overallPct}%`;

    const allInst = getAllInstallments();
    const upcoming = allInst
      .filter((i) => i.status !== "paid")
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 5);

    const recent = allInst
      .filter((i) => i.status === "paid")
      .sort((a, b) => (b.paidDate || "").localeCompare(a.paidDate || ""))
      .slice(0, 5);

    const upEl = document.getElementById("upcomingPaymentsList");
    if (!upcoming.length) {
      upEl.innerHTML = `<div class="empty-state"><i data-lucide="check-circle"></i><p>No upcoming installments due.</p></div>`;
    } else {
      upEl.innerHTML = upcoming
        .map(
          (i) => `
        <div class="list-row">
          <div class="list-row-main">
            <div class="list-row-title">${escapeHTML(i.emiName)}</div>
            <div class="list-row-sub">${escapeHTML(i.lender)} • #${i.installmentNumber}/${i.tenure} • Due ${formatDisplayDate(i.dueDate)}</div>
          </div>
          <div class="list-row-right">
            <div class="list-row-amount">${formatCurrency(i.amount)}</div>
            <span class="badge badge-${i.status}">${i.status}</span>
          </div>
        </div>`
        )
        .join("");
    }

    const recEl = document.getElementById("recentPaymentsList");
    if (!recent.length) {
      recEl.innerHTML = `<div class="empty-state"><i data-lucide="receipt"></i><p>No payments recorded yet.</p></div>`;
    } else {
      recEl.innerHTML = recent
        .map(
          (i) => `
        <div class="list-row">
          <div class="list-row-main">
            <div class="list-row-title">${escapeHTML(i.emiName)}</div>
            <div class="list-row-sub">#${i.installmentNumber}/${i.tenure} • Paid on ${formatDisplayDate(i.paidDate)}</div>
          </div>
          <div class="list-row-right">
            <div class="list-row-amount text-success">${formatCurrency(i.amount)}</div>
            <span class="badge badge-paid">paid</span>
          </div>
        </div>`
        )
        .join("");
    }

    const progEl = document.getElementById("dashboardEmiProgressList");
    const activeEmis = state.emis.filter((e) => !getEmiStats(e).isCompleted);
    if (!activeEmis.length) {
      progEl.innerHTML = `<div class="empty-state"><i data-lucide="wallet"></i><p>Add your first EMI to start tracking progress.</p></div>`;
    } else {
      progEl.innerHTML = activeEmis
        .map((emi) => {
          const s = getEmiStats(emi);
          return `
          <div>
            <div class="progress-item-header">
              <span><strong>${escapeHTML(emi.name)}</strong> <span class="text-muted">(${escapeHTML(emi.lender)})</span></span>
              <span>${s.paidInstallments}/${emi.tenure} paid (${s.pct.toFixed(0)}%)</span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill" style="width:${s.pct}%"></div>
            </div>
          </div>`;
        })
        .join("");
    }
  }

  // ==================== 2. My EMIs ====================
  function renderEmis() {
    const query = document.getElementById("emiSearchInput").value.trim().toLowerCase();
    const cat = document.getElementById("emiCategoryFilter").value;
    const statusFilter = document.getElementById("emiStatusFilter").value;
    const sortBy = document.getElementById("emiSortSelect").value;

    let items = state.emis.map((emi) => ({ emi, stats: getEmiStats(emi) }));

    if (query) {
      items = items.filter(
        ({ emi }) =>
          emi.name.toLowerCase().includes(query) || emi.lender.toLowerCase().includes(query)
      );
    }
    if (cat !== "all") {
      items = items.filter(({ emi }) => emi.category === cat);
    }
    if (statusFilter === "active") {
      items = items.filter(({ stats }) => !stats.isCompleted);
    } else if (statusFilter === "completed") {
      items = items.filter(({ stats }) => stats.isCompleted);
    }

    items.sort((a, b) => {
      if (sortBy === "amountDesc") return Number(b.emi.amount) - Number(a.emi.amount);
      if (sortBy === "amountAsc") return Number(a.emi.amount) - Number(b.emi.amount);
      if (sortBy === "name") return a.emi.name.localeCompare(b.emi.name);
      const da = a.stats.nextDueDate || "9999-12-31";
      const db = b.stats.nextDueDate || "9999-12-31";
      return da.localeCompare(db);
    });

    const grid = document.getElementById("emiCardsGrid");
    if (!items.length) {
      grid.innerHTML = `<div class="card empty-state full-span"><i data-lucide="credit-card"></i><p>No EMIs match your filters. Click <strong>Add EMI</strong> to get started.</p></div>`;
      return;
    }

    grid.innerHTML = items
      .map(
        ({ emi, stats }) => `
      <article class="emi-card">
        <div class="emi-card-top">
          <div>
            <div class="emi-card-title">${escapeHTML(emi.name)}</div>
            <div class="emi-card-lender">${escapeHTML(emi.lender)}</div>
          </div>
          <span class="badge ${stats.isCompleted ? "badge-completed" : "badge-active"}">
            ${stats.isCompleted ? "Completed" : "Active"}
          </span>
        </div>

        <div><span class="badge badge-cat">${escapeHTML(emi.category)}</span></div>

        <div class="emi-card-metrics">
          <div>
            <div class="metric-lbl">Monthly EMI</div>
            <div class="metric-val">${formatCurrency(emi.amount)}</div>
          </div>
          <div>
            <div class="metric-lbl">Outstanding</div>
            <div class="metric-val">${formatCurrency(stats.outstanding)}</div>
          </div>
          <div>
            <div class="metric-lbl">Next Due</div>
            <div class="metric-val">${stats.nextDueDate ? formatDisplayDate(stats.nextDueDate) : "Done"}</div>
          </div>
          <div>
            <div class="metric-lbl">Installments</div>
            <div class="metric-val">${stats.paidInstallments} / ${emi.tenure}</div>
          </div>
        </div>

        <div>
          <div class="progress-item-header">
            <span class="text-muted">Repayment Progress</span>
            <strong>${stats.pct.toFixed(1)}%</strong>
          </div>
          <div class="progress-bar">
            <div class="progress-fill ${stats.isCompleted ? "success" : ""}" style="width:${stats.pct}%"></div>
          </div>
        </div>

        <div class="emi-card-actions">
          <button class="btn btn-secondary btn-sm" data-action="view" data-id="${emi.id}">
            <i data-lucide="eye"></i> Details
          </button>
          <button class="btn btn-secondary btn-sm" data-action="edit" data-id="${emi.id}">
            <i data-lucide="pencil"></i> Edit
          </button>
          <button class="btn btn-danger btn-sm" data-action="delete" data-id="${emi.id}" style="margin-left:auto">
            <i data-lucide="trash-2"></i>
          </button>
        </div>
      </article>`
      )
      .join("");
  }

  // ==================== 3. Payments ====================
  function populatePaymentFilters() {
    const allInst = getAllInstallments();
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const mSel = document.getElementById("payMonthFilter");
    const ySel = document.getElementById("payYearFilter");
    const eSel = document.getElementById("payEmiFilter");

    const prevM = mSel.value;
    const prevY = ySel.value;
    const prevE = eSel.value;

    mSel.innerHTML = `<option value="all">All Months</option>` +
      months.map((m, i) => `<option value="${String(i + 1).padStart(2, "0")}">${m}</option>`).join("");

    const years = [...new Set(allInst.map((i) => i.dueDate.slice(0, 4)))].sort();
    ySel.innerHTML = `<option value="all">All Years</option>` +
      years.map((y) => `<option value="${y}">${y}</option>`).join("");

    eSel.innerHTML = `<option value="all">All EMIs</option>` +
      state.emis.map((e) => `<option value="${e.id}">${escapeHTML(e.name)}</option>`).join("");

    if ([...mSel.options].some((o) => o.value === prevM)) mSel.value = prevM;
    if ([...ySel.options].some((o) => o.value === prevY)) ySel.value = prevY;
    if ([...eSel.options].some((o) => o.value === prevE)) eSel.value = prevE;
  }

  function renderPayments() {
    const mFilter = document.getElementById("payMonthFilter").value;
    const yFilter = document.getElementById("payYearFilter").value;
    const eFilter = document.getElementById("payEmiFilter").value;
    const sFilter = document.getElementById("payStatusFilter").value;

    let rows = getAllInstallments();
    if (mFilter !== "all") rows = rows.filter((r) => r.dueDate.slice(5, 7) === mFilter);
    if (yFilter !== "all") rows = rows.filter((r) => r.dueDate.slice(0, 4) === yFilter);
    if (eFilter !== "all") rows = rows.filter((r) => r.emiId === eFilter);
    if (sFilter !== "all") rows = rows.filter((r) => r.status === sFilter);

    rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const tbody = document.getElementById("paymentsTableBody");
    const mobileList = document.getElementById("paymentsMobileList");

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No installments found for the selected filters.</td></tr>`;
      mobileList.innerHTML = `<div class="empty-state"><i data-lucide="calendar-x"></i><p>No installments found.</p></div>`;
      return;
    }

    tbody.innerHTML = rows
      .map(
        (r) => `
      <tr>
        <td>
          <strong>${escapeHTML(r.emiName)}</strong><br/>
          <span class="text-muted" style="font-size:0.75rem">${escapeHTML(r.lender)}</span>
        </td>
        <td>#${r.installmentNumber} / ${r.tenure}</td>
        <td>${formatDisplayDate(r.dueDate)}</td>
        <td><strong>${formatCurrency(r.amount)}</strong></td>
        <td><span class="badge badge-${r.status}">${r.status}</span></td>
        <td>${r.paidDate ? formatDisplayDate(r.paidDate) : "—"}</td>
        <td class="text-right">
          ${
            r.status === "paid"
              ? `<button class="btn btn-secondary btn-sm" data-pay-action="undo" data-emi="${r.emiId}" data-num="${r.installmentNumber}">Undo</button>`
              : `<button class="btn btn-success btn-sm" data-pay-action="pay" data-emi="${r.emiId}" data-num="${r.installmentNumber}">Mark Paid</button>`
          }
        </td>
      </tr>`
      )
      .join("");

    mobileList.innerHTML = rows
      .map(
        (r) => `
      <div class="list-row">
        <div class="list-row-main">
          <div class="list-row-title">${escapeHTML(r.emiName)} (#${r.installmentNumber}/${r.tenure})</div>
          <div class="list-row-sub">Due ${formatDisplayDate(r.dueDate)} ${r.paidDate ? `• Paid ${formatDisplayDate(r.paidDate)}` : ""}</div>
          <div class="mt-2"><span class="badge badge-${r.status}">${r.status}</span></div>
        </div>
        <div class="list-row-right">
          <div class="list-row-amount mb-2">${formatCurrency(r.amount)}</div>
          ${
            r.status === "paid"
              ? `<button class="btn btn-secondary btn-sm" data-pay-action="undo" data-emi="${r.emiId}" data-num="${r.installmentNumber}">Undo</button>`
              : `<button class="btn btn-success btn-sm" data-pay-action="pay" data-emi="${r.emiId}" data-num="${r.installmentNumber}">Pay</button>`
          }
        </div>
      </div>`
      )
      .join("");
  }

  function markInstallmentPaid(emiId, installmentNumber) {
    const key = paymentKey(emiId, installmentNumber);
    if (state.payments[key]) {
      showToast("Installment is already marked as paid.", "error");
      return;
    }
    state.payments[key] = {
      emiId,
      installmentNumber: Number(installmentNumber),
      paidDate: getTodayISO(),
    };
    saveState();
    showToast("Payment marked as paid!", "success");
    renderCurrentView();
  }

  function undoInstallmentPaid(emiId, installmentNumber) {
    const key = paymentKey(emiId, installmentNumber);
    if (!state.payments[key]) return;
    delete state.payments[key];
    saveState();
    showToast("Payment status reverted to unpaid.", "info");
    renderCurrentView();
  }

  // ==================== 4. Calendar ====================
  function renderCalendar() {
    const year = calCursor.getFullYear();
    const month = calCursor.getMonth();
    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = getDaysInMonth(year, month);
    const todayISO = getTodayISO();

    document.getElementById("calMonthYearLabel").textContent = calCursor.toLocaleDateString("en-IN", {
      month: "long",
      year: "numeric",
    });

    const allInst = getAllInstallments();
    const byDate = {};
    allInst.forEach((inst) => {
      if (!byDate[inst.dueDate]) byDate[inst.dueDate] = [];
      byDate[inst.dueDate].push(inst);
    });

    const grid = document.getElementById("calendarGrid");
    let html = "";
    for (let i = 0; i < firstDayOfWeek; i++) {
      html += `<div class="cal-day empty"></div>`;
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = toISODate(new Date(year, month, d));
      const dayItems = byDate[iso] || [];
      const totalAmt = dayItems.reduce((sum, x) => sum + x.amount, 0);
      const classes = ["cal-day"];
      if (iso === todayISO) classes.push("today");
      if (iso === selectedCalDate) classes.push("selected");

      const dots = dayItems
        .slice(0, 4)
        .map((x) => `<span class="dot ${x.status}"></span>`)
        .join("");

      html += `
        <div class="${classes.join(" ")}" data-cal-date="${iso}">
          <span class="cal-day-num">${d}</span>
          <div class="cal-dots">${dots}</div>
          ${totalAmt > 0 ? `<div class="cal-amount">${formatCurrency(totalAmt)}</div>` : ""}
        </div>`;
    }
    grid.innerHTML = html;
    renderCalendarDetails(selectedCalDate, byDate[selectedCalDate] || []);
  }

  function renderCalendarDetails(iso, items) {
    document.getElementById("calSelectedDateTitle").textContent = formatDisplayDate(iso);
    const total = items.reduce((sum, x) => sum + x.amount, 0);
    document.getElementById("calSelectedDateTotal").textContent = items.length
      ? `Total due: ${formatCurrency(total)} (${items.length} EMI${items.length > 1 ? "s" : ""})`
      : "No EMIs due on this date";

    const listEl = document.getElementById("calSelectedDateList");
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-state"><i data-lucide="calendar"></i><p>No scheduled payments.</p></div>`;
      return;
    }

    listEl.innerHTML = items
      .map(
        (r) => `
      <div class="list-row">
        <div class="list-row-main">
          <div class="list-row-title">${escapeHTML(r.emiName)}</div>
          <div class="list-row-sub">${escapeHTML(r.lender)} • #${r.installmentNumber}/${r.tenure}</div>
        </div>
        <div class="list-row-right">
          <div class="list-row-amount">${formatCurrency(r.amount)}</div>
          <span class="badge badge-${r.status}">${r.status}</span>
        </div>
      </div>`
      )
      .join("");
  }

  // ==================== 5. Analytics ====================
  function renderAnalytics() {
    let totalPool = 0;
    let totalPaid = 0;
    let totalRemaining = 0;
    let monthlyCommitment = 0;

    state.emis.forEach((emi) => {
      const s = getEmiStats(emi);
      totalPool += s.totalRepayment;
      totalPaid += s.totalPaid;
      totalRemaining += s.outstanding;
      if (!s.isCompleted) monthlyCommitment += Number(emi.amount);
    });

    document.getElementById("anTotalPool").textContent = formatCurrency(totalPool);
    document.getElementById("anMonthlyCommitment").textContent = formatCurrency(monthlyCommitment);
    document.getElementById("anTotalPaid").textContent = formatCurrency(totalPaid);
    document.getElementById("anRemaining").textContent = formatCurrency(totalRemaining);

    const textColor = state.settings.theme === "dark" ? "#e5e7eb" : "#374151";
    const gridColor = state.settings.theme === "dark" ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)";

    // Doughnut Chart
    const dCtx = document.getElementById("paidOutstandingChart").getContext("2d");
    if (paidOutstandingChart) paidOutstandingChart.destroy();
    paidOutstandingChart = new Chart(dCtx, {
      type: "doughnut",
      data: {
        labels: ["Paid", "Outstanding"],
        datasets: [
          {
            data: totalPool > 0 ? [totalPaid, totalRemaining] : [0, 1],
            backgroundColor: totalPool > 0 ? ["#10b981", "#f59e0b"] : ["#cbd5e1"],
            borderWidth: 0,
            hoverOffset: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "68%",
        plugins: {
          legend: { position: "bottom", labels: { color: textColor, padding: 16 } },
        },
      },
    });

    // Monthly Bar Chart (current year 12 months)
    const currentYear = new Date().getFullYear();
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const paidByMonth = new Array(12).fill(0);
    const unpaidByMonth = new Array(12).fill(0);

    getAllInstallments().forEach((inst) => {
      if (Number(inst.dueDate.slice(0, 4)) !== currentYear) return;
      const mIdx = Number(inst.dueDate.slice(5, 7)) - 1;
      if (inst.status === "paid") paidByMonth[mIdx] += inst.amount;
      else unpaidByMonth[mIdx] += inst.amount;
    });

    const bCtx = document.getElementById("monthlyBarChart").getContext("2d");
    if (monthlyBarChart) monthlyBarChart.destroy();
    monthlyBarChart = new Chart(bCtx, {
      type: "bar",
      data: {
        labels: months,
        datasets: [
          { label: "Paid", data: paidByMonth, backgroundColor: "#10b981", borderRadius: 6 },
          { label: "Pending / Overdue", data: unpaidByMonth, backgroundColor: "#4f46e5", borderRadius: 6 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { stacked: true, ticks: { color: textColor }, grid: { display: false } },
          y: { stacked: true, ticks: { color: textColor }, grid: { color: gridColor } },
        },
        plugins: {
          legend: { position: "bottom", labels: { color: textColor } },
        },
      },
    });

    // Breakdown list
    const breakEl = document.getElementById("analyticsEmiBreakdown");
    if (!state.emis.length) {
      breakEl.innerHTML = `<div class="empty-state"><i data-lucide="bar-chart-3"></i><p>No EMIs to analyze yet.</p></div>`;
    } else {
      breakEl.innerHTML = state.emis
        .map((emi) => {
          const s = getEmiStats(emi);
          return `
          <div>
            <div class="progress-item-header">
              <span><strong>${escapeHTML(emi.name)}</strong> (${formatCurrency(s.totalPaid)} / ${formatCurrency(s.totalRepayment)})</span>
              <span><strong>${s.pct.toFixed(1)}%</strong></span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill ${s.isCompleted ? "success" : ""}" style="width:${s.pct}%"></div>
            </div>
          </div>`;
        })
        .join("");
    }
  }

  // ==================== 6. Settings & Notifications ====================
  function renderSettings() {
    document.getElementById("settingThemeSelect").value = state.settings.theme;
    document.getElementById("settingCurrencySelect").value = state.settings.currency;
    document.getElementById("settingNotifyToggle").checked = Boolean(state.settings.notificationsEnabled);
  }

  function updateNotifyDot() {
    const today = getTodayISO();
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrow = toISODate(tomorrowDate);
    const alertCount = getAllInstallments().filter(
      (i) => i.status === "overdue" || (i.status === "pending" && (i.dueDate === today || i.dueDate === tomorrow))
    ).length;
    document.getElementById("notifyDot").classList.toggle("hidden", alertCount === 0);
  }

  function checkAndSendReminders(force = false) {
    if (!state.settings.notificationsEnabled && !force) return;
    if (!("Notification" in window)) {
      if (force) showToast("Browser notifications are not supported on this device.", "error");
      return;
    }

    const today = getTodayISO();
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrow = toISODate(tomorrowDate);

    let log = {};
    try {
      log = JSON.parse(localStorage.getItem(NOTIFY_LOG_KEY) || "{}");
    } catch {
      log = {};
    }

    const pendingAlerts = getAllInstallments().filter((i) => {
      if (i.status === "paid") return false;
      return i.status === "overdue" || i.dueDate === today || i.dueDate === tomorrow;
    });

    if (pendingAlerts.length === 0) {
      if (force) showToast("All caught up! No overdue or imminent EMIs.", "success");
      return;
    }

    pendingAlerts.forEach((inst) => {
      const logKey = `${inst.key}_${today}`;
      if (log[logKey] && !force) return;
      const title =
        inst.status === "overdue"
          ? `Overdue EMI: ${inst.emiName}`
          : inst.dueDate === today
          ? `EMI Due Today: ${inst.emiName}`
          : `EMI Due Tomorrow: ${inst.emiName}`;
      const body = `${formatCurrency(inst.amount)} to ${inst.lender} (Installment #${inst.installmentNumber})`;

      if (Notification.permission === "granted") {
        new Notification(title, { body });
        log[logKey] = true;
      }
    });

    localStorage.setItem(NOTIFY_LOG_KEY, JSON.stringify(log));
    if (force) {
      showToast(`Checked ${pendingAlerts.length} active reminder(s).`, "info");
    }
  }

  // ==================== Add / Edit / Delete EMI ====================
  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
    lucide.createIcons();
  }

  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  function openAddEmiModal() {
    document.getElementById("emiForm").reset();
    document.getElementById("emiId").value = "";
    document.getElementById("emiModalTitle").textContent = "Add New EMI";
    const today = getTodayISO();
    document.getElementById("emiFirstDate").value = today;
    document.getElementById("emiDueDay").value = new Date().getDate();
    openModal("emiModal");
  }

  function openEditEmiModal(id) {
    const emi = state.emis.find((e) => e.id === id);
    if (!emi) return;
    document.getElementById("emiId").value = emi.id;
    document.getElementById("emiName").value = emi.name;
    document.getElementById("emiLender").value = emi.lender;
    document.getElementById("emiCategory").value = emi.category;
    document.getElementById("emiAmount").value = emi.amount;
    document.getElementById("emiOriginalAmount").value = emi.originalAmount || "";
    document.getElementById("emiTenure").value = emi.tenure;
    document.getElementById("emiFirstDate").value = emi.firstDate;
    document.getElementById("emiDueDay").value = emi.dueDay;
    document.getElementById("emiNotes").value = emi.notes || "";
    document.getElementById("emiModalTitle").textContent = "Edit EMI";
    openModal("emiModal");
  }

  function openEmiDetailModal(id) {
    const emi = state.emis.find((e) => e.id === id);
    if (!emi) return;
    activeDetailEmiId = id;
    const stats = getEmiStats(emi);
    document.getElementById("detailModalTitle").textContent = emi.name;

    document.getElementById("emiDetailContent").innerHTML = `
      <div class="emi-card-metrics mb-3">
        <div><div class="metric-lbl">Bank / Lender</div><div class="metric-val">${escapeHTML(emi.lender)}</div></div>
        <div><div class="metric-lbl">Category</div><div class="metric-val">${escapeHTML(emi.category)}</div></div>
        <div><div class="metric-lbl">Monthly EMI</div><div class="metric-val">${formatCurrency(emi.amount)}</div></div>
        <div><div class="metric-lbl">Total Repayment</div><div class="metric-val">${formatCurrency(stats.totalRepayment)}</div></div>
        <div><div class="metric-lbl">Total Paid</div><div class="metric-val text-success">${formatCurrency(stats.totalPaid)}</div></div>
        <div><div class="metric-lbl">Outstanding</div><div class="metric-val text-warning">${formatCurrency(stats.outstanding)}</div></div>
        <div><div class="metric-lbl">Next Due Date</div><div class="metric-val">${stats.nextDueDate ? formatDisplayDate(stats.nextDueDate) : "Completed"}</div></div>
        <div><div class="metric-lbl">Est. Completion</div><div class="metric-val">${formatDisplayDate(stats.completionDate)}</div></div>
      </div>
      ${emi.notes ? `<p class="setting-desc mb-3"><strong>Notes:</strong> ${escapeHTML(emi.notes)}</p>` : ""}
      <div class="progress-item-header"><span>Progress (${stats.paidInstallments}/${emi.tenure} paid)</span><strong>${stats.pct.toFixed(1)}%</strong></div>
      <div class="progress-bar mb-3"><div class="progress-fill ${stats.isCompleted ? "success" : ""}" style="width:${stats.pct}%"></div></div>
    `;
    openModal("emiDetailModal");
  }

  function handleSaveEmi(e) {
    e.preventDefault();
    const id = document.getElementById("emiId").value.trim();
    const name = document.getElementById("emiName").value.trim();
    const lender = document.getElementById("emiLender").value.trim();
    const category = document.getElementById("emiCategory").value;
    const amount = parseFloat(document.getElementById("emiAmount").value);
    const originalRaw = document.getElementById("emiOriginalAmount").value;
    const originalAmount = originalRaw ? parseFloat(originalRaw) : null;
    const tenure = parseInt(document.getElementById("emiTenure").value, 10);
    const firstDate = document.getElementById("emiFirstDate").value;
    const dueDay = parseInt(document.getElementById("emiDueDay").value, 10);
    const notes = document.getElementById("emiNotes").value.trim();

    if (!name || !lender || !firstDate || isNaN(amount) || amount <= 0 || isNaN(tenure) || tenure < 1 || isNaN(dueDay) || dueDay < 1 || dueDay > 31) {
      showToast("Please fill all required fields with valid values.", "error");
      return;
    }

    if (id) {
      const idx = state.emis.findIndex((item) => item.id === id);
      if (idx !== -1) {
        // Preserves existing payment history linked by emiId
        state.emis[idx] = { ...state.emis[idx], name, lender, category, amount, originalAmount, tenure, firstDate, dueDay, notes };
        showToast("EMI updated successfully.", "success");
      }
    } else {
      state.emis.push({ id: generateId(), name, lender, category, amount, originalAmount, tenure, firstDate, dueDay, notes });
      showToast("New EMI added successfully.", "success");
    }

    saveState();
    closeModal("emiModal");
    renderCurrentView();
  }

  function deleteEmi(id) {
    const emi = state.emis.find((e) => e.id === id);
    if (!emi) return;
    if (!confirm(`Delete "${emi.name}" and its payment history? This cannot be undone.`)) return;

    state.emis = state.emis.filter((e) => e.id !== id);
    Object.keys(state.payments).forEach((k) => {
      if (state.payments[k].emiId === id) delete state.payments[k];
    });
    saveState();
    showToast("EMI deleted.", "info");
    renderCurrentView();
  }

  // ==================== JSON Backup / Restore ====================
  function exportBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `emi-mate-backup-${getTodayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Backup exported as JSON.", "success");
  }

  function handleImportBackup(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || !Array.isArray(parsed.emis) || typeof parsed.payments !== "object") {
          throw new Error("Invalid format");
        }
        if (!confirm("Importing this backup will replace your current EMI Mate data. Continue?")) return;
        state = {
          emis: parsed.emis,
          payments: parsed.payments,
          settings: { ...defaultState().settings, ...(parsed.settings || {}) },
        };
        saveState();
        applyTheme(state.settings.theme);
        renderCurrentView();
        showToast("Backup restored successfully!", "success");
      } catch {
        showToast("Invalid JSON backup file.", "error");
      } finally {
        e.target.value = "";
      }
    };
    reader.readAsText(file);
  }

  // ==================== Event Bindings ====================
  function bindEvents() {
    // Navigation
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.goto));
    });

    // Add EMI triggers
    document.getElementById("sidebarAddEmiBtn").addEventListener("click", openAddEmiModal);
    document.getElementById("topbarAddEmiBtn").addEventListener("click", openAddEmiModal);

    // Theme toggles
    const toggleTheme = () => {
      applyTheme(state.settings.theme === "dark" ? "light" : "dark");
      saveState();
    };
    document.getElementById("sidebarThemeBtn").addEventListener("click", toggleTheme);
    document.getElementById("mobileThemeBtn").addEventListener("click", toggleTheme);

    // Topbar reminder button
    document.getElementById("topbarNotifyBtn").addEventListener("click", () => checkAndSendReminders(true));

    // Close modals
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) bd.classList.add("hidden");
      });
    });

    // EMI Form
    document.getElementById("emiForm").addEventListener("submit", handleSaveEmi);
    document.getElementById("detailEditBtn").addEventListener("click", () => {
      closeModal("emiDetailModal");
      if (activeDetailEmiId) openEditEmiModal(activeDetailEmiId);
    });

    // EMI card actions delegation
    document.getElementById("emiCardsGrid").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const { action, id } = btn.dataset;
      if (action === "view") openEmiDetailModal(id);
      if (action === "edit") openEditEmiModal(id);
      if (action === "delete") deleteEmi(id);
    });

    // EMI search & filters
    ["emiSearchInput", "emiCategoryFilter", "emiStatusFilter", "emiSortSelect"].forEach((id) => {
      document.getElementById(id).addEventListener("input", renderEmis);
      document.getElementById(id).addEventListener("change", renderEmis);
    });

    // Payment filters
    ["payMonthFilter", "payYearFilter", "payEmiFilter", "payStatusFilter"].forEach((id) => {
      document.getElementById(id).addEventListener("change", renderPayments);
    });

    // Payment actions delegation
    const handlePayClick = (e) => {
      const btn = e.target.closest("[data-pay-action]");
      if (!btn) return;
      const { payAction, emi, num } = btn.dataset;
      if (payAction === "pay") markInstallmentPaid(emi, num);
      if (payAction === "undo") undoInstallmentPaid(emi, num);
    };
    document.getElementById("paymentsTableBody").addEventListener("click", handlePayClick);
    document.getElementById("paymentsMobileList").addEventListener("click", handlePayClick);

    // Calendar navigation & day selection
    document.getElementById("calPrevMonthBtn").addEventListener("click", () => {
      calCursor.setMonth(calCursor.getMonth() - 1);
      renderCalendar();
    });
    document.getElementById("calNextMonthBtn").addEventListener("click", () => {
      calCursor.setMonth(calCursor.getMonth() + 1);
      renderCalendar();
    });
    document.getElementById("calendarGrid").addEventListener("click", (e) => {
      const cell = e.target.closest("[data-cal-date]");
      if (!cell) return;
      selectedCalDate = cell.dataset.calDate;
      renderCalendar();
    });

    // Settings controls
    document.getElementById("settingThemeSelect").addEventListener("change", (e) => {
      applyTheme(e.target.value);
      saveState();
    });
    document.getElementById("settingCurrencySelect").addEventListener("change", (e) => {
      state.settings.currency = e.target.value;
      saveState();
      showToast(`Currency updated to ${e.target.value}.`, "success");
      renderCurrentView();
    });
    document.getElementById("settingNotifyToggle").addEventListener("change", async (e) => {
      const wantOn = e.target.checked;
      if (wantOn && "Notification" in window && Notification.permission === "default") {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") {
          e.target.checked = false;
          showToast("Notification permission denied by browser.", "error");
          return;
        }
      }
      state.settings.notificationsEnabled = wantOn;
      saveState();
      showToast(wantOn ? "Reminders enabled." : "Reminders disabled.", "info");
    });
    document.getElementById("testNotificationBtn").addEventListener("click", async () => {
      if (!("Notification" in window)) {
        showToast("Notifications are not supported in this browser.", "error");
        return;
      }
      if (Notification.permission === "default") {
        await Notification.requestPermission();
      }
      if (Notification.permission === "granted") {
        new Notification("EMI Mate Reminder", { body: "Browser notifications are working properly!" });
      } else {
        showToast("Please allow notifications in your browser settings.", "error");
      }
    });
    document.getElementById("exportBackupBtn").addEventListener("click", exportBackup);
    document.getElementById("importBackupInput").addEventListener("change", handleImportBackup);
    document.getElementById("clearAllDataBtn").addEventListener("click", () => {
      if (!confirm("Are you sure you want to permanently clear ALL EMI Mate data?")) return;
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(NOTIFY_LOG_KEY);
      state = defaultState();
      applyTheme("light");
      renderCurrentView();
      showToast("All data cleared.", "info");
    });
  }

  // ==================== Initialize ====================
  function init() {
    applyTheme(state.settings.theme);
    bindEvents();
    renderCurrentView();
    checkAndSendReminders(false);
  }

  document.addEventListener("DOMContentLoaded", init);
})();