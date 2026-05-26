
// FIX: curata vechiul cache / service worker ca browserul sa incarce codul nou
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations?.().then((regs) => regs.forEach((r) => r.unregister())).catch(() => {});
}
if (window.caches) {
  caches.keys().then((keys) => keys.forEach((k) => caches.delete(k))).catch(() => {});
}
let appointments = [];
let users = [];
let memberships = [];
let payments = [];
let debts = [];
let clientProfiles = [];
let checkins = [];
let smartMemberships = [];
let membershipUsage = [];
let payrollData = null;
let aiReportData = null;
let exerciseLibraryData = [];
let workoutPlans = [];
let mealPlans = [];
let fitnessProgress = [];
let posTransactions = [];
let posReportData = null;
let lastPosTransaction = null;
let qrScanner = null;
let selectedClientProfileId = null;
let analyticsCharts = {};
let notifiedAppointments = new Set(JSON.parse(localStorage.getItem('notifiedAppointments') || '[]'));
let calendar = null;
let currentUser = null;

const el = (id) => document.getElementById(id);
const todayIso = () => new Date().toISOString().slice(0, 10);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(url, options = {}) {
  const r = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
  return r.json();
}

function normalizeName(v) {
  return String(v || "").trim().toLowerCase();
}

function getEnd(a) {
  const d = new Date(`${a.date}T${a.time || "00:00"}:00`);
  d.setMinutes(d.getMinutes() + Number(a.duration || 60));
  return d;
}

function eventTitle(a) {
  const wait = a.waitingList ? " ⏳ WAITING" : "";
  if (a.type === "group") return `👥 ${a.groupName || "Grup"} (${groupCount(a)}/40)${wait}`;
  return `${a.name} - ${a.trainer}${wait}`;
}

function getVisibleAppointments() {
  if (!currentUser) return appointments;
  if (currentUser.role === "admin") return appointments;
  if (currentUser.role === "trainer") return appointments.filter((a) => a.trainer === currentUser.name);
  return appointments.filter((a) => normalizeName(a.name) === normalizeName(currentUser.name));
}

function groupCount(a) {
  if (a.type !== "group") return 0;
  return appointments.filter((x) =>
    x.type === "group" &&
    !x.waitingList &&
    x.date === a.date &&
    x.time === a.time &&
    x.trainer === a.trainer &&
    normalizeName(x.groupName) === normalizeName(a.groupName)
  ).length;
}

function isGroupFull(body) {
  if (body.type !== "group") return false;
  const count = appointments.filter((x) =>
    x.type === "group" &&
    !x.waitingList &&
    x.date === body.date &&
    x.time === body.time &&
    x.trainer === body.trainer &&
    normalizeName(x.groupName) === normalizeName(body.groupName)
  ).length;
  return count >= 40;
}

function getClientMembership(clientName) {
  const active = memberships
    .filter((m) => normalizeName(m.clientName) === normalizeName(clientName))
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))[0];

  if (!active) return null;
  if (active.expiry && active.expiry < todayIso()) return { ...active, status: "expired" };
  if (active.type !== "Nelimitat" && Number(active.remaining || 0) <= 0) return { ...active, status: "empty" };
  return { ...active, status: "active" };
}

async function loadAll() {
  appointments = await api("/api/appointments");
  users = await api("/api/users");
  memberships = await api("/api/memberships");
  payments = await api("/api/payments");
  debts = await api("/api/debts");
  clientProfiles = await api("/api/client-profiles");
  checkins = await api("/api/checkins");
  smartMemberships = await api("/api/smart-memberships");
  membershipUsage = await api("/api/membership-usage");
  posTransactions = await api("/api/pos/transactions");
  exerciseLibraryData = await api("/api/exercises");
  workoutPlans = await api("/api/workout-plans");
  mealPlans = await api("/api/meal-plans");
  fitnessProgress = await api("/api/fitness-progress");
  refreshAll();
}

function refreshAll() {
  setupPremiumShell();
  renderCalendar();
  renderTodayAppointments();
  renderUsers();
  renderClientAppointments();
  renderMemberships();
  renderReports();
  renderPayments();
  renderDebts();
  renderAdvancedFinancialReport();
  renderNotifications();
  renderCrmClients();
  renderAnalyticsDashboard();
  renderQrCheckin();
  renderSmartMemberships();
  renderClientDashboard();
  renderAdminUsersTable();
  applyUserPermissions();
}

async function login() {
  const data = await api("/api/login", {
    method: "POST",
    body: JSON.stringify({
      username: el("loginUsername")?.value,
      password: el("loginPassword")?.value,
    }),
  });

  if (!data.success) return alert("Date incorecte.");

  currentUser = data.user;
  localStorage.setItem("fitnessUser", JSON.stringify(currentUser));
  showApp();
  await loadAll();
}

function logout() {
  localStorage.removeItem("fitnessUser");
  location.reload();
}

function showApp() {
  el("loginScreen")?.classList.add("hidden");
  el("clientApp")?.classList.add("hidden");
  el("adminApp")?.classList.add("hidden");

  if (!currentUser) {
    el("loginScreen")?.classList.remove("hidden");
    return;
  }

  if (currentUser.role === "client") {
    el("clientApp")?.classList.remove("hidden");
    if (el("clientUserLabel")) el("clientUserLabel").textContent = currentUser.name || currentUser.email || "Client";
    if (el("clientName")) el("clientName").value = currentUser.name || "";
    if (el("clientPhone")) el("clientPhone").value = currentUser.phone || "";
    renderClientAppointments();
    return;
  }

  el("adminApp")?.classList.remove("hidden");
  if (el("currentUserLabel")) el("currentUserLabel").textContent = `${currentUser.name || currentUser.email} (${currentUser.role})`;
  renderCalendar();
}


function applyUserPermissions() {
  const isAdmin = currentUser?.role === "admin";
  document.querySelectorAll(".admin-only").forEach((item) => item.classList.toggle("hidden", !isAdmin));

  if (currentUser?.role === "trainer") {
    const trainerSelect = el("trainer");
    if (trainerSelect) {
      trainerSelect.value = currentUser.name;
      trainerSelect.disabled = true;
    }
  }
}

async function createAppointment(fromClient = false) {
  const p = fromClient ? "client" : "";
  const body = {
    name: el(`${p}Name`)?.value || "",
    phone: el(`${p}Phone`)?.value || "",
    trainer: el(`${p}Trainer`)?.value || "",
    type: el(`${p}Type`)?.value || "individual",
    groupName: el(`${p}GroupName`)?.value || "",
    date: el(`${p}Date`)?.value || "",
    time: el(`${p}Time`)?.value || "",
    duration: Number(el(`${p}Duration`)?.value || 60),
    price: fromClient ? 0 : Number(el("price")?.value || 0),
    paymentAccount: fromClient ? "Client booking" : (el("paymentAccount")?.value || "Cash"),
    status: fromClient ? "pending" : "confirmed",
    checkin: "waiting",
    waitingList: false,
    participants: [],
  };

  if (!body.name || !body.trainer || !body.date || !body.time) return alert("Completează nume, trainer, dată și oră.");
  if (body.type === "group" && !body.groupName) return alert("Pentru grupă trebuie să completezi numele grupei.");

  if (isGroupFull(body)) {
    body.waitingList = true;
    alert("Grupa este plină. Programarea intră pe waiting list.");
  }

  const result = await api("/api/appointments", { method: "POST", body: JSON.stringify(body) });
  if (!result.success) return alert(result.error || "Nu s-a salvat programarea.");

  await loadAll();

  if (fromClient) alert("Programare trimisă!");
  else ["name", "phone", "groupName", "time", "price"].forEach((id) => { if (el(id)) el(id).value = ""; });
}

function renderCalendar() {
  if (!calendar) return;
  const events = getVisibleAppointments().map((a) => ({
    id: a.id,
    title: eventTitle(a),
    start: `${a.date}T${a.time}`,
    end: getEnd(a),
    classNames: [a.waitingList ? "event-waiting" : `event-${a.status || "pending"}`],
  }));
  calendar.removeAllEvents();
  events.forEach((e) => calendar.addEvent(e));
}

function renderTodayAppointments() {
  const box = el("todayAppointments");
  if (!box) return;

  const q = (el("searchInput")?.value || "").toLowerCase();
  let rows = getVisibleAppointments().filter((a) => a.date === todayIso());
  if (q) rows = rows.filter((a) => `${a.name || ""} ${a.phone || ""}`.toLowerCase().includes(q));

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există programări azi.</p>`;
    return;
  }

  box.innerHTML = rows.map((a) => `
    <div class="today-card" onclick="openEditModal('${a.id}')">
      <h3>${esc(a.name)} ${a.waitingList ? "⏳" : ""}</h3>
      <p>${esc(a.trainer)} • ${a.type === "group" ? "Grup" : "Individual"} ${a.type === "group" ? `• ${esc(a.groupName || "-")}` : ""}</p>
      <p>${esc(a.date)} ${esc(a.time)} • Status: ${esc(a.status)} • Check-in: ${esc(a.checkin)}</p>
      <p>💰 ${Number(a.price || 0)} lei • ${esc(a.paymentAccount || "-")}</p>
      <div class="inline-actions" onclick="event.stopPropagation()">
        <button onclick="updateCheckin('${a.id}', 'present')">Prezent</button>
        <button onclick="updateCheckin('${a.id}', 'late')">Întârziat</button>
        <button onclick="updateCheckin('${a.id}', 'absent')">Absent</button>
        <button onclick="sendWhatsapp('${a.id}')">WhatsApp</button>
      </div>
    </div>
  `).join("");
}

async function updateCheckin(id, value) {
  const a = appointments.find((x) => x.id === id);
  if (!a) return;

  await api(`/api/appointments/${id}`, { method: "PUT", body: JSON.stringify({ checkin: value, status: value === "present" ? "done" : a.status }) });

  if (value === "present" && a.checkin !== "present") {
    const m = getClientMembership(a.name);
    if (m && m.status === "active" && m.type !== "Nelimitat") {
      await api(`/api/memberships/${m.id}`, {
        method: "PUT",
        body: JSON.stringify({ remaining: Math.max(0, Number(m.remaining || 0) - 1) }),
      });
    }
  }

  await loadAll();
}

function sendWhatsapp(id) {
  const a = appointments.find((x) => x.id === id);
  if (!a) return;
  const phone = String(a.phone || "").replace(/\D/g, "");
  if (!phone) return alert("Nu există telefon pentru client.");
  const msg = encodeURIComponent(`Salut, ${a.name}! Îți reamintim de programarea la fitness din ${a.date}, ora ${a.time}, cu ${a.trainer}.`);
  window.open(`https://wa.me/${phone}?text=${msg}`, "_blank");
}

function renderUsers() {
  const box = el("usersList");

  if (box) {
    box.innerHTML = users.map((u) => `
      <div class="user-row">
        <b>${esc(u.name)}</b>
        <span>${esc(u.role)}</span>
      </div>
    `).join("");
  }

  renderResetUserSelect();
}

function renderResetUserSelect() {
  const select = el("resetUserSelect");
  if (!select) return;

  select.innerHTML = users.map((u) => `
    <option value="${esc(u.id)}">
      ${esc(u.name)} (${esc(u.username)} / ${esc(u.role)})
    </option>
  `).join("");
}

function renderMemberships() {
  const box = el("membershipsList");
  if (!box) return;
  if (!memberships.length) {
    box.innerHTML = "<p class='empty-text'>Nu există abonamente.</p>";
    return;
  }

  box.innerHTML = memberships.map((m) => {
    const status = getClientMembership(m.clientName)?.status || "expired";
    return `<div class="membership-row">
      <b>${esc(m.clientName)}</b>
      <span>${esc(m.type)}</span>
      <span>${m.type === "Nelimitat" ? "Nelimitat" : `${Number(m.remaining || 0)}/${Number(m.total || 0)}`}</span>
      <span>${esc(m.expiry || "-")}</span>
      <strong class="status-${status}">${esc(status)}</strong>
    </div>`;
  }).join("");
}






let deferredInstallPrompt = null;

function showToast(message, type = "success") {
  const box = el("toastBox");
  if (!box) {
    alert(message);
    return;
  }

  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  box.appendChild(toast);

  setTimeout(() => toast.classList.add("show"), 30);
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 300);
  }, 3200);
}

function setupPremiumShell() {
  const sidebar = el("appSidebar");
  const mobileBtn = el("mobileMenuBtn");
  const overlay = el("sidebarOverlay");

  if (!sidebar) return;

  if (currentUser) {
    sidebar.classList.remove("hidden");
    mobileBtn?.classList.remove("hidden");
    document.body.classList.add("with-sidebar");
  }

  function closeSidebar() {
    sidebar.classList.remove("open");
    overlay?.classList.add("hidden");
  }

  function openSidebar() {
    sidebar.classList.add("open");
    overlay?.classList.remove("hidden");
  }

  mobileBtn?.addEventListener("click", openSidebar);
  overlay?.addEventListener("click", closeSidebar);

  document.querySelectorAll("[data-scroll-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-scroll-target");
      const node =
        el(target) ||
        (target === "calendar" ? el("calendarSection") : null);

      if (node) {
        node.scrollIntoView({ behavior: "smooth", block: "start" });
      }

      closeSidebar();
    });
  });

  const savedTheme = localStorage.getItem("fitnessTheme") || "dark";
  document.body.classList.toggle("light-theme", savedTheme === "light");

  el("themeToggleBtn")?.addEventListener("click", () => {
    const isLight = document.body.classList.toggle("light-theme");
    localStorage.setItem("fitnessTheme", isLight ? "light" : "dark");
    showToast(isLight ? "Tema light activată" : "Tema dark activată");
  });
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  el("installAppBtn")?.classList.remove("hidden");
});

async function installPwaApp() {
  if (!deferredInstallPrompt) {
    showToast("Instalarea apare când browserul permite PWA.", "warning");
    return;
  }

  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  el("installAppBtn")?.classList.add("hidden");
}

function replaceAlertsWithToasts() {
  const originalAlert = window.alert;
  window.alert = function(message) {
    showToast(String(message || ""), "success");
  };
  window.originalAlert = originalAlert;
}

function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function dateKey(d) {
  return new Date(d).toISOString().slice(0, 10);
}

function getAnalyticsRange() {
  const days = Number(el("analyticsPeriod")?.value || 30);
  const end = startOfDay(new Date());
  const start = new Date(end);
  start.setDate(start.getDate() - days + 1);
  return { start, end, days };
}

function inRange(dateValue, start, end) {
  if (!dateValue) return false;
  const d = startOfDay(new Date(dateValue));
  return d >= start && d <= end;
}

function destroyChart(id) {
  if (analyticsCharts[id]) {
    analyticsCharts[id].destroy();
    delete analyticsCharts[id];
  }
}

function makeChart(id, type, labels, data, label) {
  const canvas = el(id);
  if (!canvas || typeof Chart === "undefined") return;

  destroyChart(id);

  analyticsCharts[id] = new Chart(canvas, {
    type,
    data: {
      labels,
      datasets: [{
        label,
        data,
        borderWidth: 2,
        tension: 0.35,
        fill: type === "line",
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: {
            color: "#cbd5e1",
          },
        },
      },
      scales: {
        x: {
          ticks: { color: "#94a3b8" },
          grid: { color: "rgba(148,163,184,.12)" },
        },
        y: {
          beginAtZero: true,
          ticks: { color: "#94a3b8" },
          grid: { color: "rgba(148,163,184,.12)" },
        },
      },
    },
  });
}

function renderAnalyticsDashboard() {
  const box = el("analyticsKpis");
  if (!box) return;

  const { start, end, days } = getAnalyticsRange();
  const today = todayIso();
  const currentMonth = today.slice(0, 7);

  const rangeAppointments = appointments.filter((a) => inRange(a.date, start, end));
  const todayAppointments = appointments.filter((a) => a.date === today);
  const rangePayments = payments.filter((p) => inRange(p.date, start, end));
  const todayPayments = payments.filter((p) => p.date === today);
  const monthPayments = payments.filter((p) => String(p.date || "").startsWith(currentMonth));

  const revenueToday = todayPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const revenueRange = rangePayments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const revenueMonth = monthPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const activeClients = new Set(appointments.filter((a) => inRange(a.date, start, end)).map((a) => String(a.name || "").toLowerCase()).filter(Boolean)).size;

  const trainerCounts = {};
  rangeAppointments.forEach((a) => {
    const t = a.trainer || "Nesetat";
    trainerCounts[t] = (trainerCounts[t] || 0) + 1;
  });

  const topTrainer = Object.entries(trainerCounts).sort((a, b) => b[1] - a[1])[0] || ["-", 0];
  const cancelledCount = rangeAppointments.filter((a) => a.status === "cancelled").length;
  const cancelRate = rangeAppointments.length ? Math.round((cancelledCount / rangeAppointments.length) * 100) : 0;

  box.innerHTML = `
    <div class="analytics-kpi green">
      <span>Venit azi</span>
      <b>${revenueToday} lei</b>
      <small>${todayPayments.length} plăți</small>
    </div>

    <div class="analytics-kpi lime">
      <span>Venit luna curentă</span>
      <b>${revenueMonth} lei</b>
      <small>${monthPayments.length} plăți</small>
    </div>

    <div class="analytics-kpi blue">
      <span>Programări azi</span>
      <b>${todayAppointments.length}</b>
      <small>${todayAppointments.filter((a) => a.status !== "cancelled").length} active</small>
    </div>

    <div class="analytics-kpi violet">
      <span>Clienți activi</span>
      <b>${activeClients}</b>
      <small>în ultimele ${days} zile</small>
    </div>

    <div class="analytics-kpi orange">
      <span>Top trainer</span>
      <b>${esc(topTrainer[0])}</b>
      <small>${topTrainer[1]} programări</small>
    </div>

    <div class="analytics-kpi red">
      <span>Rată anulări</span>
      <b>${cancelRate}%</b>
      <small>${cancelledCount} anulări</small>
    </div>
  `;

  renderRevenueChart(start, days);
  renderTrainerChart(rangeAppointments);
  renderTypeChart(rangeAppointments);
  renderBusyHoursChart(rangeAppointments);
  renderTopClients(rangeAppointments);
  renderTopTrainers(rangeAppointments);
  renderCancellationStats(rangeAppointments);
  renderMembershipAnalytics();
}

function renderRevenueChart(start, days) {
  const labels = [];
  const values = [];

  for (let i = 0; i < days; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = dateKey(d);
    labels.push(key.slice(5));
    values.push(
      payments
        .filter((p) => p.date === key)
        .reduce((sum, p) => sum + Number(p.amount || 0), 0)
    );
  }

  makeChart("revenueChart", "line", labels, values, "Venituri lei");
}

function renderTrainerChart(rows) {
  const counts = {};
  rows.forEach((a) => {
    const key = a.trainer || "Nesetat";
    counts[key] = (counts[key] || 0) + 1;
  });

  makeChart(
    "trainerChart",
    "bar",
    Object.keys(counts),
    Object.values(counts),
    "Programări"
  );
}

function renderTypeChart(rows) {
  const counts = { individual: 0, group: 0 };
  rows.forEach((a) => {
    counts[a.type === "group" ? "group" : "individual"]++;
  });

  makeChart("typeChart", "doughnut", ["Individual", "Grup"], [counts.individual, counts.group], "Tipuri");
}

function renderBusyHoursChart(rows) {
  const counts = {};
  for (let h = 6; h <= 22; h++) {
    counts[String(h).padStart(2, "0") + ":00"] = 0;
  }

  rows.forEach((a) => {
    const hour = String(a.time || "00:00").slice(0, 2) + ":00";
    counts[hour] = (counts[hour] || 0) + 1;
  });

  makeChart("busyHoursChart", "bar", Object.keys(counts), Object.values(counts), "Programări");
}

function renderTopClients(rows) {
  const box = el("topClientsList");
  if (!box) return;

  const counts = {};
  rows.forEach((a) => {
    const key = a.name || "Nesetat";
    counts[key] = (counts[key] || 0) + 1;
  });

  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8);

  box.innerHTML = top.length
    ? top.map(([name, count], idx) => `
      <div class="analytics-rank-row">
        <span>#${idx + 1} ${esc(name)}</span>
        <b>${count}</b>
      </div>
    `).join("")
    : `<p class="empty-text">Nu există date.</p>`;
}

function renderTopTrainers(rows) {
  const box = el("topTrainersList");
  if (!box) return;

  const counts = {};
  rows.forEach((a) => {
    const key = a.trainer || "Nesetat";
    counts[key] = (counts[key] || 0) + 1;
  });

  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]);

  box.innerHTML = top.length
    ? top.map(([name, count], idx) => `
      <div class="analytics-rank-row">
        <span>#${idx + 1} ${esc(name)}</span>
        <b>${count}</b>
      </div>
    `).join("")
    : `<p class="empty-text">Nu există date.</p>`;
}

function renderCancellationStats(rows) {
  const box = el("cancellationStats");
  if (!box) return;

  const total = rows.length;
  const cancelled = rows.filter((a) => a.status === "cancelled").length;
  const done = rows.filter((a) => a.status === "done").length;
  const confirmed = rows.filter((a) => a.status === "confirmed").length;
  const pending = rows.filter((a) => a.status === "pending").length;

  box.innerHTML = `
    <div class="analytics-rank-row"><span>Total</span><b>${total}</b></div>
    <div class="analytics-rank-row"><span>Confirmate</span><b>${confirmed}</b></div>
    <div class="analytics-rank-row"><span>Finalizate</span><b>${done}</b></div>
    <div class="analytics-rank-row"><span>În așteptare</span><b>${pending}</b></div>
    <div class="analytics-rank-row danger-text"><span>Anulate</span><b>${cancelled}</b></div>
  `;
}

function renderMembershipAnalytics() {
  const box = el("membershipAnalytics");
  if (!box) return;

  const active = memberships.filter((m) => m.status === "active");
  const expired = memberships.filter((m) => m.status === "expired");
  const lowSessions = memberships.filter((m) => Number(m.remaining || 0) > 0 && Number(m.remaining || 0) <= 2);

  box.innerHTML = `
    <div class="analytics-rank-row"><span>Active</span><b>${active.length}</b></div>
    <div class="analytics-rank-row"><span>Expirate</span><b>${expired.length}</b></div>
    <div class="analytics-rank-row"><span>Cu 1-2 ședințe rămase</span><b>${lowSessions.length}</b></div>
    <div class="analytics-rank-row"><span>Total abonamente</span><b>${memberships.length}</b></div>
  `;
}

function buildCrmSourceClients() {
  const map = new Map();

  appointments.forEach((a) => {
    const key = `${(a.name || "").toLowerCase()}-${a.phone || ""}`;
    if (!a.name) return;
    if (!map.has(key)) {
      map.set(key, { name: a.name, phone: a.phone || "" });
    }
  });

  users.filter((u) => u.role === "client").forEach((u) => {
    const key = `${(u.name || "").toLowerCase()}-`;
    if (u.name && !map.has(key)) {
      map.set(key, { name: u.name, phone: "" });
    }
  });

  clientProfiles.forEach((c) => {
    const key = `${(c.name || "").toLowerCase()}-${c.phone || ""}`;
    map.set(key, c);
  });

  return [...map.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

function renderCrmClients() {
  const box = el("crmClientList");
  if (!box) return;

  const search = (el("crmSearch")?.value || "").toLowerCase();
  let rows = buildCrmSourceClients();

  if (search) {
    rows = rows.filter((c) => `${c.name || ""} ${c.phone || ""}`.toLowerCase().includes(search));
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există clienți.</p>`;
    return;
  }

  box.innerHTML = rows.map((c) => `
    <div class="crm-client-row" onclick="openClientProfile('${esc(c.id || "")}', '${esc(c.name || "")}', '${esc(c.phone || "")}')">
      <div>
        <b>${esc(c.name)}</b>
        <p>${esc(c.phone || "Telefon nesetat")}</p>
      </div>
      <span>${c.goal ? esc(c.goal) : "profil"}</span>
    </div>
  `).join("");
}

async function openClientProfile(id, name, phone) {
  let profile = id ? clientProfiles.find((c) => c.id === id) : null;

  if (!profile) {
    profile = clientProfiles.find((c) =>
      String(c.name || "").toLowerCase() === String(name || "").toLowerCase()
    );
  }

  selectedClientProfileId = profile?.id || "";

  el("crmClientId").value = profile?.id || "";
  el("crmName").value = profile?.name || name || "";
  el("crmPhone").value = profile?.phone || phone || "";
  el("crmEmail").value = profile?.email || "";
  el("crmAge").value = profile?.age || "";
  el("crmHeight").value = profile?.height || "";
  el("crmWeight").value = profile?.weight || "";
  el("crmGoal").value = profile?.goal || "";
  el("crmNotes").value = profile?.notes || "";

  el("progressClientId").value = profile?.id || "";
  renderCrmStats(profile || { name, phone });
  const qrBox = el("clientQrBox");
  if (qrBox && (profile?.id || selectedClientProfileId)) {
    qrBox.innerHTML = `<p class="empty-text">Client selectat: <b>${esc(profile?.name || name)}</b>. Apasă „Generează QR”.</p>`;
  }
  prefillMembershipClientFromCrm();
  prefillPosClientFromCrm();
  prefillFitnessClientFromCrm();
  prefillAiClientFromCrm();
  await renderClientHistory(profile?.id || "", profile?.name || name);
}

function renderCrmStats(profile) {
  const box = el("crmStats");
  if (!box || !profile) return;

  const heightM = Number(profile.height || 0) / 100;
  const weight = Number(profile.weight || 0);
  const bmi = heightM > 0 && weight > 0 ? (weight / (heightM * heightM)).toFixed(1) : "-";

  const clientAppointments = appointments.filter((a) =>
    String(a.name || "").toLowerCase() === String(profile.name || "").toLowerCase()
  );

  const done = clientAppointments.filter((a) => a.status === "done").length;
  const cancelled = clientAppointments.filter((a) => a.status === "cancelled").length;

  box.innerHTML = `
    <div class="crm-stats">
      <div><span>IMC</span><b>${bmi}</b></div>
      <div><span>Programări</span><b>${clientAppointments.length}</b></div>
      <div><span>Finalizate</span><b>${done}</b></div>
      <div><span>Anulate</span><b>${cancelled}</b></div>
    </div>
  `;
}

async function saveClientProfile() {
  const result = await api("/api/client-profiles", {
    method: "POST",
    body: JSON.stringify({
      id: el("crmClientId")?.value || "",
      name: el("crmName")?.value || "",
      phone: el("crmPhone")?.value || "",
      email: el("crmEmail")?.value || "",
      age: Number(el("crmAge")?.value || 0),
      height: Number(el("crmHeight")?.value || 0),
      weight: Number(el("crmWeight")?.value || 0),
      goal: el("crmGoal")?.value || "",
      notes: el("crmNotes")?.value || "",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Profilul nu a putut fi salvat.");
  }

  selectedClientProfileId = result.id;
  await loadAll();
  await openClientProfile(result.id, "", "");
  alert("Profil client salvat.");
}

async function saveClientProgress() {
  const clientId = el("progressClientId")?.value || el("crmClientId")?.value || selectedClientProfileId;

  if (!clientId) {
    return alert("Salvează sau selectează mai întâi profilul clientului.");
  }

  const result = await api("/api/client-progress", {
    method: "POST",
    body: JSON.stringify({
      clientId,
      date: el("progressDate")?.value || todayIso(),
      weight: Number(el("progressWeight")?.value || 0),
      bodyFat: Number(el("progressBodyFat")?.value || 0),
      chest: Number(el("progressChest")?.value || 0),
      waist: Number(el("progressWaist")?.value || 0),
      hips: Number(el("progressHips")?.value || 0),
      notes: el("progressNotes")?.value || "",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Progresul nu a putut fi salvat.");
  }

  ["progressWeight", "progressBodyFat", "progressChest", "progressWaist", "progressHips", "progressNotes"].forEach((id) => {
    if (el(id)) el(id).value = "";
  });

  await loadAll();
  await renderClientHistory(clientId, el("crmName")?.value || "");
  alert("Progres adăugat.");
}

async function renderClientHistory(clientId, clientName = "") {
  const box = el("clientHistory");
  if (!box) return;

  if (!clientId) {
    const clientAppointments = appointments
      .filter((a) => String(a.name || "").toLowerCase() === String(clientName || "").toLowerCase())
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));

    box.innerHTML = clientAppointments.length
      ? clientAppointments.map((a) => `
        <div class="history-row">
          <b>${esc(a.date)} ${esc(a.time)}</b>
          <p>${esc(a.trainer)} • ${a.type === "group" ? "Grup" : "Individual"} • ${esc(a.status)}</p>
        </div>
      `).join("")
      : `<p class="empty-text">Salvează profilul pentru progres complet.</p>`;
    return;
  }

  const progress = await api(`/api/client-progress/${clientId}`);
  const profile = clientProfiles.find((c) => c.id === clientId);
  const name = profile?.name || clientName;

  const clientAppointments = appointments
    .filter((a) => String(a.name || "").toLowerCase() === String(name || "").toLowerCase())
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  box.innerHTML = `
    <h3>Progres</h3>
    ${
      progress.length
        ? progress.map((p) => `
          <div class="history-row">
            <b>${esc(p.date)}</b>
            <p>Greutate: ${Number(p.weight || 0)} kg • Body fat: ${Number(p.bodyFat || 0)}%</p>
            <p>Piept: ${Number(p.chest || 0)} cm • Talie: ${Number(p.waist || 0)} cm • Șold: ${Number(p.hips || 0)} cm</p>
            ${p.notes ? `<small>${esc(p.notes)}</small>` : ""}
            <button class="danger" type="button" onclick="deleteClientProgress('${esc(p.id)}')">Șterge progres</button>
          </div>
        `).join("")
        : `<p class="empty-text">Nu există progres salvat.</p>`
    }

    <h3>Programări</h3>
    ${
      clientAppointments.length
        ? clientAppointments.map((a) => `
          <div class="history-row">
            <b>${esc(a.date)} ${esc(a.time)}</b>
            <p>${esc(a.trainer)} • ${a.type === "group" ? "Grup" : "Individual"} • ${esc(a.status)}</p>
          </div>
        `).join("")
        : `<p class="empty-text">Nu există programări pentru client.</p>`
    }
  `;
}

async function deleteClientProgress(id) {
  if (!confirm("Ștergi această înregistrare de progres?")) return;

  const result = await api(`/api/client-progress/${id}`, { method: "DELETE" });

  if (!result.success) {
    return alert(result.error || "Progresul nu a putut fi șters.");
  }

  await renderClientHistory(el("crmClientId")?.value || selectedClientProfileId, el("crmName")?.value || "");
}





function renderPublicBookings() {
  const box = el("publicBookingsList");
  if (!box) return;

  const rows = appointments
    .filter((a) => a.source === "public_booking")
    .slice()
    .sort((a, b) => `${b.date || ""} ${b.time || ""}`.localeCompare(`${a.date || ""} ${a.time || ""}`))
    .slice(0, 20);

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există încă programări online.</p>`;
    return;
  }

  box.innerHTML = rows.map((a) => `
    <div class="public-booking-row">
      <div>
        <b>${esc(a.name || "")}</b>
        <p>${esc(a.phone || "")} • ${esc(a.trainer || "")}</p>
        <p>${esc(a.date || "")} ${esc(a.time || "")} • ${a.type === "group" ? "Grup" : "Individual"} ${a.groupName ? "• " + esc(a.groupName) : ""}</p>
        <small>Status: ${esc(a.status || "pending")}</small>
      </div>

      <div class="fitness-actions">
        <button type="button" onclick="confirmPublicBooking('${esc(a.id)}')">Confirmă</button>
        <button type="button" class="danger" onclick="cancelPublicBooking('${esc(a.id)}')">Anulează</button>
      </div>
    </div>
  `).join("");
}

async function confirmPublicBooking(id) {
  await api(`/api/appointments/${id}`, {
    method: "PUT",
    body: JSON.stringify({
      status: "confirmed",
      checkin: "waiting",
    }),
  });

  await loadAll();
  alert("Programare confirmată.");
}

async function cancelPublicBooking(id) {
  if (!confirm("Anulezi programarea online?")) return;

  await api(`/api/appointments/${id}`, {
    method: "PUT",
    body: JSON.stringify({
      status: "cancelled",
    }),
  });

  await loadAll();
}

function copyPublicBookingLink() {
  const input = el("publicBookingLink");
  if (!input) return;

  const url = `${window.location.origin}/booking.html`;
  input.value = url;

  navigator.clipboard?.writeText(url);
  alert("Link copiat.");
}

async function runAiAnalysis() {
  const result = await api("/api/ai/analyze", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("aiClientName")?.value || "",
      goal: el("aiGoal")?.value || "mentenanta",
      level: el("aiLevel")?.value || "incepator",
      notes: el("aiNotes")?.value || "",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Analiza AI nu a putut fi generată.");
  }

  aiReportData = result.report;
  renderAiReport();
  renderPublicBookings();
  alert("Analiză AI generată.");
}

function renderAiReport() {
  renderAiInsights();
  renderAiWorkoutRecommendations();
  renderAiMealRecommendations();
  renderAiRetention();
  renderAiClientMessage();
}

function renderAiInsights() {
  const box = el("aiInsights");
  if (!box) return;

  if (!aiReportData) {
    box.innerHTML = `<p class="empty-text">Alege clientul și generează analiza AI.</p>`;
    return;
  }

  box.innerHTML = `
    <div class="ai-score-card">
      <span>Scor retenție</span>
      <b>${100 - Number(aiReportData.riskScore || 0)}/100</b>
      <p>${esc(aiReportData.riskLabel)}</p>
    </div>

    ${(aiReportData.insights || []).map((x) => `
      <div class="ai-insight">💡 ${esc(x)}</div>
    `).join("")}

    <h3>Sugestii trainer</h3>
    ${(aiReportData.trainerSuggestions || []).map((x) => `
      <div class="ai-insight trainer">✅ ${esc(x)}</div>
    `).join("")}
  `;
}

function renderAiWorkoutRecommendations() {
  const box = el("aiWorkoutRecommendations");
  if (!box) return;

  if (!aiReportData) {
    box.innerHTML = `<p class="empty-text">Nu există recomandări încă.</p>`;
    return;
  }

  box.innerHTML = (aiReportData.workoutRecommendations || []).map((x) => `
    <div class="ai-recommendation">🏋️ ${esc(x)}</div>
  `).join("");
}

function renderAiMealRecommendations() {
  const box = el("aiMealRecommendations");
  if (!box) return;

  if (!aiReportData) {
    box.innerHTML = `<p class="empty-text">Nu există recomandări încă.</p>`;
    return;
  }

  box.innerHTML = (aiReportData.mealRecommendations || []).map((x) => `
    <div class="ai-recommendation">🥗 ${esc(x)}</div>
  `).join("");
}

function renderAiRetention() {
  const box = el("aiRetention");
  if (!box) return;

  if (!aiReportData) {
    box.innerHTML = `<p class="empty-text">Analiza de retenție apare aici.</p>`;
    return;
  }

  const risk = Number(aiReportData.riskScore || 0);
  const cls = risk >= 70 ? "danger-risk" : risk >= 40 ? "medium-risk" : "low-risk";

  box.innerHTML = `
    <div class="retention-box ${cls}">
      <h3>${esc(aiReportData.riskLabel)}</h3>
      <div class="risk-meter">
        <span style="width:${risk}%"></span>
      </div>
      <p>Risc abandon: ${risk}/100</p>
      <p>Zile inactive: ${Number(aiReportData.daysInactive || 0)}</p>
      <p>Prezențe estimate: ${Number(aiReportData.attendanceCount || 0)}</p>
      <p>Anulări / absențe: ${Number(aiReportData.cancelledCount || 0)}</p>
    </div>
  `;
}

function renderAiClientMessage() {
  const box = el("aiClientMessage");
  if (!box || !aiReportData) return;
  box.value = aiReportData.message || "";
}

async function saveAiMessage() {
  if (!aiReportData) {
    return alert("Generează mai întâi analiza AI.");
  }

  const result = await api("/api/ai/reports", {
    method: "POST",
    body: JSON.stringify({
      report: aiReportData,
      message: el("aiClientMessage")?.value || aiReportData.message || "",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Raportul AI nu a putut fi salvat.");
  }

  alert("Raport AI salvat.");
}

function printAiReport() {
  if (!aiReportData) {
    return alert("Generează mai întâi analiza AI.");
  }

  const html = `
    <h1>Raport AI Fitness</h1>
    <h2>${esc(aiReportData.clientName)}</h2>
    <p>Obiectiv: ${esc(aiReportData.goal)} • Nivel: ${esc(aiReportData.level)}</p>
    <p>Risc abandon: ${Number(aiReportData.riskScore || 0)}/100 - ${esc(aiReportData.riskLabel)}</p>

    <h3>Insight-uri</h3>
    <ul>${(aiReportData.insights || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>

    <h3>Recomandări workout</h3>
    <ul>${(aiReportData.workoutRecommendations || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>

    <h3>Recomandări nutriție</h3>
    <ul>${(aiReportData.mealRecommendations || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>

    <h3>Mesaj client</h3>
    <p>${esc(el("aiClientMessage")?.value || aiReportData.message || "")}</p>
  `;

  printPlanDocument("Raport AI Fitness", html);
}

function prefillAiClientFromCrm() {
  const name = el("crmName")?.value || "";
  if (name && el("aiClientName")) {
    el("aiClientName").value = name;
  }
}

function renderFitnessPlans() {
  renderExerciseLibrary();
  renderWorkoutPlans();
  renderMealPlans();
  renderFitnessProgress();
  renderClientFitnessPortal();
}

function linesToWorkoutText(plan) {
  return (plan.exercises || []).map((x) =>
    `${x.exercise || ""} | ${x.muscle || ""} | ${x.sets || ""} | ${x.reps || ""} | ${x.rest || ""}`
  ).join("\n");
}

function linesToMealText(plan) {
  return (plan.meals || []).map((x) =>
    `${x.meal || ""} | ${x.description || ""} | ${x.calories || ""}`
  ).join("\n");
}

async function saveExercise() {
  const result = await api("/api/exercises", {
    method: "POST",
    body: JSON.stringify({
      name: el("exerciseName")?.value || "",
      muscle: el("exerciseMuscle")?.value || "",
      difficulty: el("exerciseDifficulty")?.value || "",
      instructions: el("exerciseInstructions")?.value || "",
    }),
  });

  if (!result.success) return alert(result.error || "Exercițiul nu a putut fi salvat.");

  if (el("exerciseName")) el("exerciseName").value = "";
  if (el("exerciseInstructions")) el("exerciseInstructions").value = "";

  await loadAll();
  alert("Exercițiu adăugat.");
}

function renderExerciseLibrary() {
  const box = el("exerciseLibrary");
  if (!box) return;

  const search = (el("exerciseSearch")?.value || "").toLowerCase();
  let rows = [...exerciseLibraryData];

  if (search) {
    rows = rows.filter((x) => `${x.name} ${x.muscle} ${x.difficulty}`.toLowerCase().includes(search));
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există exerciții în bibliotecă.</p>`;
    return;
  }

  box.innerHTML = rows.map((x) => `
    <div class="fitness-row">
      <div>
        <b>${esc(x.name)}</b>
        <p>${esc(x.muscle || "-")} • ${esc(x.difficulty || "-")}</p>
        <small>${esc(x.instructions || "")}</small>
      </div>
      <button type="button" class="danger" onclick="deleteExercise('${esc(x.id)}')">Șterge</button>
    </div>
  `).join("");
}

async function deleteExercise(id) {
  if (!confirm("Ștergi exercițiul?")) return;
  await api(`/api/exercises/${id}`, { method: "DELETE" });
  await loadAll();
}

async function saveWorkoutPlan() {
  const result = await api("/api/workout-plans", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("workoutClientName")?.value || "",
      name: el("workoutPlanName")?.value || "",
      goal: el("workoutGoal")?.value || "",
      level: el("workoutLevel")?.value || "",
      exercisesText: el("workoutExercises")?.value || "",
    }),
  });

  if (!result.success) return alert(result.error || "Planul workout nu a putut fi salvat.");

  await loadAll();
  alert("Workout salvat.");
}

function renderWorkoutPlans() {
  const box = el("workoutPlansList");
  if (!box) return;

  const search = (el("workoutSearch")?.value || "").toLowerCase();
  let rows = [...workoutPlans];

  if (search) {
    rows = rows.filter((p) => `${p.clientName} ${p.name} ${p.goal}`.toLowerCase().includes(search));
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există planuri workout.</p>`;
    return;
  }

  box.innerHTML = rows.map((p) => `
    <div class="fitness-plan-card">
      <div class="fitness-plan-head">
        <div>
          <h3>${esc(p.name)}</h3>
          <p>${esc(p.clientName)} • ${esc(p.goal)} • ${esc(p.level)}</p>
        </div>
        <div class="fitness-actions">
          <button type="button" onclick="loadWorkoutIntoForm('${esc(p.id)}')">Editează</button>
          <button type="button" onclick="printWorkoutPlan('${esc(p.id)}')">PDF</button>
          <button type="button" class="danger" onclick="deleteWorkoutPlan('${esc(p.id)}')">Șterge</button>
        </div>
      </div>
      <div class="exercise-mini-list">
        ${(p.exercises || []).map((x) => `
          <span>${esc(x.exercise)} • ${esc(x.sets)} • ${esc(x.reps)}</span>
        `).join("")}
      </div>
    </div>
  `).join("");
}

function loadWorkoutIntoForm(id) {
  const p = workoutPlans.find((x) => x.id === id);
  if (!p) return;

  el("workoutClientName").value = p.clientName || "";
  el("workoutPlanName").value = p.name || "";
  el("workoutGoal").value = p.goal || "slabire";
  el("workoutLevel").value = p.level || "incepator";
  el("workoutExercises").value = linesToWorkoutText(p);

  document.getElementById("fitness-plans")?.scrollIntoView({ behavior: "smooth" });
}

async function deleteWorkoutPlan(id) {
  if (!confirm("Ștergi planul workout?")) return;
  await api(`/api/workout-plans/${id}`, { method: "DELETE" });
  await loadAll();
}

async function saveMealPlan() {
  const result = await api("/api/meal-plans", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("mealClientName")?.value || "",
      name: el("mealPlanName")?.value || "",
      calories: Number(el("mealCalories")?.value || 0),
      protein: Number(el("mealProtein")?.value || 0),
      carbs: Number(el("mealCarbs")?.value || 0),
      fat: Number(el("mealFat")?.value || 0),
      mealsText: el("mealItems")?.value || "",
    }),
  });

  if (!result.success) return alert(result.error || "Planul alimentar nu a putut fi salvat.");

  await loadAll();
  alert("Meal plan salvat.");
}

function renderMealPlans() {
  const box = el("mealPlansList");
  if (!box) return;

  const search = (el("mealSearch")?.value || "").toLowerCase();
  let rows = [...mealPlans];

  if (search) {
    rows = rows.filter((p) => `${p.clientName} ${p.name}`.toLowerCase().includes(search));
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există planuri alimentare.</p>`;
    return;
  }

  box.innerHTML = rows.map((p) => `
    <div class="fitness-plan-card">
      <div class="fitness-plan-head">
        <div>
          <h3>${esc(p.name)}</h3>
          <p>${esc(p.clientName)} • ${Number(p.calories || 0)} kcal • P:${Number(p.protein || 0)} C:${Number(p.carbs || 0)} F:${Number(p.fat || 0)}</p>
        </div>
        <div class="fitness-actions">
          <button type="button" onclick="loadMealIntoForm('${esc(p.id)}')">Editează</button>
          <button type="button" onclick="printMealPlan('${esc(p.id)}')">PDF</button>
          <button type="button" class="danger" onclick="deleteMealPlan('${esc(p.id)}')">Șterge</button>
        </div>
      </div>
      <div class="exercise-mini-list">
        ${(p.meals || []).map((x) => `
          <span>${esc(x.meal)} • ${esc(x.calories)}</span>
        `).join("")}
      </div>
    </div>
  `).join("");
}

function loadMealIntoForm(id) {
  const p = mealPlans.find((x) => x.id === id);
  if (!p) return;

  el("mealClientName").value = p.clientName || "";
  el("mealPlanName").value = p.name || "";
  el("mealCalories").value = p.calories || "";
  el("mealProtein").value = p.protein || "";
  el("mealCarbs").value = p.carbs || "";
  el("mealFat").value = p.fat || "";
  el("mealItems").value = linesToMealText(p);

  document.getElementById("fitness-plans")?.scrollIntoView({ behavior: "smooth" });
}

async function deleteMealPlan(id) {
  if (!confirm("Ștergi planul alimentar?")) return;
  await api(`/api/meal-plans/${id}`, { method: "DELETE" });
  await loadAll();
}

async function saveFitnessProgress() {
  const result = await api("/api/fitness-progress", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("progressClientName")?.value || "",
      date: el("progressDate")?.value || todayIso(),
      weight: Number(el("progressWeight")?.value || 0),
      bodyFat: Number(el("progressBodyFat")?.value || 0),
      calories: Number(el("progressCalories")?.value || 0),
      notes: el("progressNotes")?.value || "",
    }),
  });

  if (!result.success) return alert(result.error || "Progresul nu a putut fi salvat.");

  await loadAll();
  alert("Progres salvat.");
}

function renderFitnessProgress() {
  const box = el("fitnessProgressList");
  if (!box) return;

  const name = (el("progressClientName")?.value || "").toLowerCase();
  let rows = [...fitnessProgress];

  if (name) {
    rows = rows.filter((p) => String(p.clientName || "").toLowerCase().includes(name));
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există progres salvat.</p>`;
    return;
  }

  box.innerHTML = rows.slice(0, 40).map((p) => `
    <div class="progress-row">
      <div>
        <b>${esc(p.clientName)} • ${esc(p.date)}</b>
        <p>Greutate: ${Number(p.weight || 0)} kg • Body fat: ${Number(p.bodyFat || 0)}% • Calorii: ${Number(p.calories || 0)}</p>
        <small>${esc(p.notes || "")}</small>
      </div>
    </div>
  `).join("");
}

function printWorkoutPlan(id = null) {
  const plan = id ? workoutPlans.find((x) => x.id === id) : workoutPlans[0];
  if (!plan) return alert("Nu există plan workout de printat.");

  const html = `
    <h1>${esc(plan.name)}</h1>
    <h2>${esc(plan.clientName)}</h2>
    <p>Obiectiv: ${esc(plan.goal)} • Nivel: ${esc(plan.level)}</p>
    <table>
      <thead><tr><th>Exercițiu</th><th>Grupă</th><th>Seturi</th><th>Reps</th><th>Pauză</th></tr></thead>
      <tbody>
        ${(plan.exercises || []).map((x) => `
          <tr><td>${esc(x.exercise)}</td><td>${esc(x.muscle)}</td><td>${esc(x.sets)}</td><td>${esc(x.reps)}</td><td>${esc(x.rest)}</td></tr>
        `).join("")}
      </tbody>
    </table>
  `;

  printPlanDocument("Workout Plan", html);
}

function printMealPlan(id = null) {
  const plan = id ? mealPlans.find((x) => x.id === id) : mealPlans[0];
  if (!plan) return alert("Nu există plan alimentar de printat.");

  const html = `
    <h1>${esc(plan.name)}</h1>
    <h2>${esc(plan.clientName)}</h2>
    <p>${Number(plan.calories || 0)} kcal • Proteine ${Number(plan.protein || 0)}g • Carbo ${Number(plan.carbs || 0)}g • Grăsimi ${Number(plan.fat || 0)}g</p>
    <table>
      <thead><tr><th>Masă</th><th>Descriere</th><th>Calorii</th></tr></thead>
      <tbody>
        ${(plan.meals || []).map((x) => `
          <tr><td>${esc(x.meal)}</td><td>${esc(x.description)}</td><td>${esc(x.calories)}</td></tr>
        `).join("")}
      </tbody>
    </table>
  `;

  printPlanDocument("Meal Plan", html);
}

function printPlanDocument(title, body) {
  const w = window.open("", "_blank", "width=900,height=700");
  w.document.write(`
    <html>
      <head>
        <title>${title}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 30px; color: #111827; }
          h1 { margin-bottom: 5px; }
          h2 { margin-top: 0; color: #4b5563; }
          table { width: 100%; border-collapse: collapse; margin-top: 20px; }
          th, td { border: 1px solid #d1d5db; padding: 10px; text-align: left; }
          th { background: #f3f4f6; }
        </style>
      </head>
      <body>${body}</body>
    </html>
  `);
  w.document.close();
  w.focus();
  w.print();
}

function renderClientFitnessPortal() {
  if (!currentUser || currentUser.role !== "client") return;

  const name = currentUser.name || "";
  const workout = workoutPlans.find((p) => String(p.clientName || "").toLowerCase() === name.toLowerCase());
  const meal = mealPlans.find((p) => String(p.clientName || "").toLowerCase() === name.toLowerCase());
  const progress = fitnessProgress.filter((p) => String(p.clientName || "").toLowerCase() === name.toLowerCase());

  const workoutBox = el("clientWorkoutPlan");
  if (workoutBox) {
    workoutBox.innerHTML = workout ? `
      <div class="client-plan">
        <h3>${esc(workout.name)}</h3>
        <p>${esc(workout.goal)} • ${esc(workout.level)}</p>
        ${(workout.exercises || []).map((x) => `
          <div class="client-exercise">
            <b>${esc(x.exercise)}</b>
            <span>${esc(x.sets)} • ${esc(x.reps)} • ${esc(x.rest)}</span>
          </div>
        `).join("")}
      </div>
    ` : `<p class="empty-text">Nu ai încă un plan de antrenament.</p>`;
  }

  const mealBox = el("clientMealPlan");
  if (mealBox) {
    mealBox.innerHTML = meal ? `
      <div class="client-plan">
        <h3>${esc(meal.name)}</h3>
        <p>${Number(meal.calories || 0)} kcal • P:${Number(meal.protein || 0)} C:${Number(meal.carbs || 0)} F:${Number(meal.fat || 0)}</p>
        ${(meal.meals || []).map((x) => `
          <div class="client-exercise">
            <b>${esc(x.meal)}</b>
            <span>${esc(x.description)} • ${esc(x.calories)}</span>
          </div>
        `).join("")}
      </div>
    ` : `<p class="empty-text">Nu ai încă un plan alimentar.</p>`;
  }

  const progressBox = el("clientFitnessProgress");
  if (progressBox) {
    progressBox.innerHTML = progress.length ? progress.slice(0, 8).map((p) => `
      <div class="progress-row">
        <b>${esc(p.date)}</b>
        <p>${Number(p.weight || 0)} kg • ${Number(p.bodyFat || 0)}% body fat • ${Number(p.calories || 0)} kcal</p>
        <small>${esc(p.notes || "")}</small>
      </div>
    `).join("") : `<p class="empty-text">Nu ai progres salvat încă.</p>`;
  }

  const checklistBox = el("clientWorkoutChecklist");
  if (checklistBox) {
    checklistBox.innerHTML = workout ? (workout.exercises || []).map((x) => `
      <label class="workout-check">
        <input type="checkbox" onchange="completeWorkoutExercise('${esc(workout.id)}', '${esc(x.exercise)}')" />
        <span>${esc(x.exercise)}</span>
      </label>
    `).join("") : `<p class="empty-text">Nu ai exerciții de bifat.</p>`;
  }
}

async function completeWorkoutExercise(workoutPlanId, exerciseName) {
  await api("/api/workout-completions", {
    method: "POST",
    body: JSON.stringify({
      clientName: currentUser?.name || "",
      workoutPlanId,
      exerciseName,
    }),
  });
}

function prefillFitnessClientFromCrm() {
  const name = el("crmName")?.value || "";
  if (!name) return;

  if (el("workoutClientName")) el("workoutClientName").value = name;
  if (el("mealClientName")) el("mealClientName").value = name;
  if (el("progressClientName")) el("progressClientName").value = name;
}

function renderPos() {
  renderPosTransactions();
  renderCashReport();
}

async function savePosSale() {
  const result = await api("/api/pos/transactions", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("posClientName")?.value || "",
      itemType: el("posItemType")?.value || "",
      description: el("posDescription")?.value || "",
      amount: Number(el("posAmount")?.value || 0),
      paymentMethod: el("posPaymentMethod")?.value || "cash",
      documentType: el("posDocumentType")?.value || "receipt",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Tranzacția nu a putut fi salvată.");
  }

  lastPosTransaction = result.transaction;
  renderReceiptPreview(lastPosTransaction);

  if (el("posAmount")) el("posAmount").value = "";
  if (el("posDescription")) el("posDescription").value = "";

  await loadAll();
  await loadCashReport();

  alert("Încasare salvată.");
}

function renderReceiptPreview(t) {
  const box = el("receiptPreview");
  if (!box) return;

  if (!t) {
    box.innerHTML = `<p class="empty-text">După încasare, documentul apare aici.</p>`;
    return;
  }

  const docLabel = t.documentType === "invoice" ? "FACTURĂ" : "BON / CHITANȚĂ";

  box.innerHTML = `
    <div class="receipt-paper" id="receiptPaper">
      <h3>FITNESS PRO</h3>
      <p>Document: ${docLabel}</p>
      <p>Nr: ${esc(t.receiptNumber)}</p>
      <hr>
      <p><b>Client:</b> ${esc(t.clientName)}</p>
      <p><b>Serviciu:</b> ${esc(t.itemType)}</p>
      <p><b>Descriere:</b> ${esc(t.description)}</p>
      <p><b>Metodă plată:</b> ${esc(t.paymentMethod)}</p>
      <hr>
      <h2>Total: ${money(t.amount)}</h2>
      <small>${new Date(t.createdAt).toLocaleString("ro-RO")}</small>
      <p class="receipt-note">Mulțumim!</p>
    </div>
  `;
}

function printLastReceipt() {
  const paper = el("receiptPaper");
  if (!paper) {
    return alert("Nu există bon de printat.");
  }

  const w = window.open("", "_blank", "width=420,height=650");
  w.document.write(`
    <html>
      <head>
        <title>Bon</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; }
          .receipt-paper { max-width: 320px; margin: auto; }
          h3, h2 { text-align: center; }
          hr { border: 0; border-top: 1px dashed #999; margin: 14px 0; }
          p { margin: 7px 0; }
          small { display: block; text-align: center; margin-top: 12px; }
        </style>
      </head>
      <body>${paper.outerHTML}</body>
    </html>
  `);
  w.document.close();
  w.focus();
  w.print();
}




function renderPublicBookings() {
  const box = el("publicBookingsList");
  if (!box) return;

  const rows = appointments
    .filter((a) => a.source === "public_booking")
    .slice()
    .sort((a, b) => `${b.date || ""} ${b.time || ""}`.localeCompare(`${a.date || ""} ${a.time || ""}`))
    .slice(0, 20);

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există încă programări online.</p>`;
    return;
  }

  box.innerHTML = rows.map((a) => `
    <div class="public-booking-row">
      <div>
        <b>${esc(a.name || "")}</b>
        <p>${esc(a.phone || "")} • ${esc(a.trainer || "")}</p>
        <p>${esc(a.date || "")} ${esc(a.time || "")} • ${a.type === "group" ? "Grup" : "Individual"} ${a.groupName ? "• " + esc(a.groupName) : ""}</p>
        <small>Status: ${esc(a.status || "pending")}</small>
      </div>

      <div class="fitness-actions">
        <button type="button" onclick="confirmPublicBooking('${esc(a.id)}')">Confirmă</button>
        <button type="button" class="danger" onclick="cancelPublicBooking('${esc(a.id)}')">Anulează</button>
      </div>
    </div>
  `).join("");
}

async function confirmPublicBooking(id) {
  await api(`/api/appointments/${id}`, {
    method: "PUT",
    body: JSON.stringify({
      status: "confirmed",
      checkin: "waiting",
    }),
  });

  await loadAll();
  alert("Programare confirmată.");
}

async function cancelPublicBooking(id) {
  if (!confirm("Anulezi programarea online?")) return;

  await api(`/api/appointments/${id}`, {
    method: "PUT",
    body: JSON.stringify({
      status: "cancelled",
    }),
  });

  await loadAll();
}

function copyPublicBookingLink() {
  const input = el("publicBookingLink");
  if (!input) return;

  const url = `${window.location.origin}/booking.html`;
  input.value = url;

  navigator.clipboard?.writeText(url);
  alert("Link copiat.");
}

async function runAiAnalysis() {
  const result = await api("/api/ai/analyze", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("aiClientName")?.value || "",
      goal: el("aiGoal")?.value || "mentenanta",
      level: el("aiLevel")?.value || "incepator",
      notes: el("aiNotes")?.value || "",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Analiza AI nu a putut fi generată.");
  }

  aiReportData = result.report;
  renderAiReport();
  renderPublicBookings();
  alert("Analiză AI generată.");
}

function renderAiReport() {
  renderAiInsights();
  renderAiWorkoutRecommendations();
  renderAiMealRecommendations();
  renderAiRetention();
  renderAiClientMessage();
}

function renderAiInsights() {
  const box = el("aiInsights");
  if (!box) return;

  if (!aiReportData) {
    box.innerHTML = `<p class="empty-text">Alege clientul și generează analiza AI.</p>`;
    return;
  }

  box.innerHTML = `
    <div class="ai-score-card">
      <span>Scor retenție</span>
      <b>${100 - Number(aiReportData.riskScore || 0)}/100</b>
      <p>${esc(aiReportData.riskLabel)}</p>
    </div>

    ${(aiReportData.insights || []).map((x) => `
      <div class="ai-insight">💡 ${esc(x)}</div>
    `).join("")}

    <h3>Sugestii trainer</h3>
    ${(aiReportData.trainerSuggestions || []).map((x) => `
      <div class="ai-insight trainer">✅ ${esc(x)}</div>
    `).join("")}
  `;
}

function renderAiWorkoutRecommendations() {
  const box = el("aiWorkoutRecommendations");
  if (!box) return;

  if (!aiReportData) {
    box.innerHTML = `<p class="empty-text">Nu există recomandări încă.</p>`;
    return;
  }

  box.innerHTML = (aiReportData.workoutRecommendations || []).map((x) => `
    <div class="ai-recommendation">🏋️ ${esc(x)}</div>
  `).join("");
}

function renderAiMealRecommendations() {
  const box = el("aiMealRecommendations");
  if (!box) return;

  if (!aiReportData) {
    box.innerHTML = `<p class="empty-text">Nu există recomandări încă.</p>`;
    return;
  }

  box.innerHTML = (aiReportData.mealRecommendations || []).map((x) => `
    <div class="ai-recommendation">🥗 ${esc(x)}</div>
  `).join("");
}

function renderAiRetention() {
  const box = el("aiRetention");
  if (!box) return;

  if (!aiReportData) {
    box.innerHTML = `<p class="empty-text">Analiza de retenție apare aici.</p>`;
    return;
  }

  const risk = Number(aiReportData.riskScore || 0);
  const cls = risk >= 70 ? "danger-risk" : risk >= 40 ? "medium-risk" : "low-risk";

  box.innerHTML = `
    <div class="retention-box ${cls}">
      <h3>${esc(aiReportData.riskLabel)}</h3>
      <div class="risk-meter">
        <span style="width:${risk}%"></span>
      </div>
      <p>Risc abandon: ${risk}/100</p>
      <p>Zile inactive: ${Number(aiReportData.daysInactive || 0)}</p>
      <p>Prezențe estimate: ${Number(aiReportData.attendanceCount || 0)}</p>
      <p>Anulări / absențe: ${Number(aiReportData.cancelledCount || 0)}</p>
    </div>
  `;
}

function renderAiClientMessage() {
  const box = el("aiClientMessage");
  if (!box || !aiReportData) return;
  box.value = aiReportData.message || "";
}

async function saveAiMessage() {
  if (!aiReportData) {
    return alert("Generează mai întâi analiza AI.");
  }

  const result = await api("/api/ai/reports", {
    method: "POST",
    body: JSON.stringify({
      report: aiReportData,
      message: el("aiClientMessage")?.value || aiReportData.message || "",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Raportul AI nu a putut fi salvat.");
  }

  alert("Raport AI salvat.");
}

function printAiReport() {
  if (!aiReportData) {
    return alert("Generează mai întâi analiza AI.");
  }

  const html = `
    <h1>Raport AI Fitness</h1>
    <h2>${esc(aiReportData.clientName)}</h2>
    <p>Obiectiv: ${esc(aiReportData.goal)} • Nivel: ${esc(aiReportData.level)}</p>
    <p>Risc abandon: ${Number(aiReportData.riskScore || 0)}/100 - ${esc(aiReportData.riskLabel)}</p>

    <h3>Insight-uri</h3>
    <ul>${(aiReportData.insights || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>

    <h3>Recomandări workout</h3>
    <ul>${(aiReportData.workoutRecommendations || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>

    <h3>Recomandări nutriție</h3>
    <ul>${(aiReportData.mealRecommendations || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>

    <h3>Mesaj client</h3>
    <p>${esc(el("aiClientMessage")?.value || aiReportData.message || "")}</p>
  `;

  printPlanDocument("Raport AI Fitness", html);
}

function prefillAiClientFromCrm() {
  const name = el("crmName")?.value || "";
  if (name && el("aiClientName")) {
    el("aiClientName").value = name;
  }
}

function renderFitnessPlans() {
  renderExerciseLibrary();
  renderWorkoutPlans();
  renderMealPlans();
  renderFitnessProgress();
  renderClientFitnessPortal();
}

function linesToWorkoutText(plan) {
  return (plan.exercises || []).map((x) =>
    `${x.exercise || ""} | ${x.muscle || ""} | ${x.sets || ""} | ${x.reps || ""} | ${x.rest || ""}`
  ).join("\n");
}

function linesToMealText(plan) {
  return (plan.meals || []).map((x) =>
    `${x.meal || ""} | ${x.description || ""} | ${x.calories || ""}`
  ).join("\n");
}

async function saveExercise() {
  const result = await api("/api/exercises", {
    method: "POST",
    body: JSON.stringify({
      name: el("exerciseName")?.value || "",
      muscle: el("exerciseMuscle")?.value || "",
      difficulty: el("exerciseDifficulty")?.value || "",
      instructions: el("exerciseInstructions")?.value || "",
    }),
  });

  if (!result.success) return alert(result.error || "Exercițiul nu a putut fi salvat.");

  if (el("exerciseName")) el("exerciseName").value = "";
  if (el("exerciseInstructions")) el("exerciseInstructions").value = "";

  await loadAll();
  alert("Exercițiu adăugat.");
}

function renderExerciseLibrary() {
  const box = el("exerciseLibrary");
  if (!box) return;

  const search = (el("exerciseSearch")?.value || "").toLowerCase();
  let rows = [...exerciseLibraryData];

  if (search) {
    rows = rows.filter((x) => `${x.name} ${x.muscle} ${x.difficulty}`.toLowerCase().includes(search));
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există exerciții în bibliotecă.</p>`;
    return;
  }

  box.innerHTML = rows.map((x) => `
    <div class="fitness-row">
      <div>
        <b>${esc(x.name)}</b>
        <p>${esc(x.muscle || "-")} • ${esc(x.difficulty || "-")}</p>
        <small>${esc(x.instructions || "")}</small>
      </div>
      <button type="button" class="danger" onclick="deleteExercise('${esc(x.id)}')">Șterge</button>
    </div>
  `).join("");
}

async function deleteExercise(id) {
  if (!confirm("Ștergi exercițiul?")) return;
  await api(`/api/exercises/${id}`, { method: "DELETE" });
  await loadAll();
}

async function saveWorkoutPlan() {
  const result = await api("/api/workout-plans", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("workoutClientName")?.value || "",
      name: el("workoutPlanName")?.value || "",
      goal: el("workoutGoal")?.value || "",
      level: el("workoutLevel")?.value || "",
      exercisesText: el("workoutExercises")?.value || "",
    }),
  });

  if (!result.success) return alert(result.error || "Planul workout nu a putut fi salvat.");

  await loadAll();
  alert("Workout salvat.");
}

function renderWorkoutPlans() {
  const box = el("workoutPlansList");
  if (!box) return;

  const search = (el("workoutSearch")?.value || "").toLowerCase();
  let rows = [...workoutPlans];

  if (search) {
    rows = rows.filter((p) => `${p.clientName} ${p.name} ${p.goal}`.toLowerCase().includes(search));
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există planuri workout.</p>`;
    return;
  }

  box.innerHTML = rows.map((p) => `
    <div class="fitness-plan-card">
      <div class="fitness-plan-head">
        <div>
          <h3>${esc(p.name)}</h3>
          <p>${esc(p.clientName)} • ${esc(p.goal)} • ${esc(p.level)}</p>
        </div>
        <div class="fitness-actions">
          <button type="button" onclick="loadWorkoutIntoForm('${esc(p.id)}')">Editează</button>
          <button type="button" onclick="printWorkoutPlan('${esc(p.id)}')">PDF</button>
          <button type="button" class="danger" onclick="deleteWorkoutPlan('${esc(p.id)}')">Șterge</button>
        </div>
      </div>
      <div class="exercise-mini-list">
        ${(p.exercises || []).map((x) => `
          <span>${esc(x.exercise)} • ${esc(x.sets)} • ${esc(x.reps)}</span>
        `).join("")}
      </div>
    </div>
  `).join("");
}

function loadWorkoutIntoForm(id) {
  const p = workoutPlans.find((x) => x.id === id);
  if (!p) return;

  el("workoutClientName").value = p.clientName || "";
  el("workoutPlanName").value = p.name || "";
  el("workoutGoal").value = p.goal || "slabire";
  el("workoutLevel").value = p.level || "incepator";
  el("workoutExercises").value = linesToWorkoutText(p);

  document.getElementById("fitness-plans")?.scrollIntoView({ behavior: "smooth" });
}

async function deleteWorkoutPlan(id) {
  if (!confirm("Ștergi planul workout?")) return;
  await api(`/api/workout-plans/${id}`, { method: "DELETE" });
  await loadAll();
}

async function saveMealPlan() {
  const result = await api("/api/meal-plans", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("mealClientName")?.value || "",
      name: el("mealPlanName")?.value || "",
      calories: Number(el("mealCalories")?.value || 0),
      protein: Number(el("mealProtein")?.value || 0),
      carbs: Number(el("mealCarbs")?.value || 0),
      fat: Number(el("mealFat")?.value || 0),
      mealsText: el("mealItems")?.value || "",
    }),
  });

  if (!result.success) return alert(result.error || "Planul alimentar nu a putut fi salvat.");

  await loadAll();
  alert("Meal plan salvat.");
}

function renderMealPlans() {
  const box = el("mealPlansList");
  if (!box) return;

  const search = (el("mealSearch")?.value || "").toLowerCase();
  let rows = [...mealPlans];

  if (search) {
    rows = rows.filter((p) => `${p.clientName} ${p.name}`.toLowerCase().includes(search));
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există planuri alimentare.</p>`;
    return;
  }

  box.innerHTML = rows.map((p) => `
    <div class="fitness-plan-card">
      <div class="fitness-plan-head">
        <div>
          <h3>${esc(p.name)}</h3>
          <p>${esc(p.clientName)} • ${Number(p.calories || 0)} kcal • P:${Number(p.protein || 0)} C:${Number(p.carbs || 0)} F:${Number(p.fat || 0)}</p>
        </div>
        <div class="fitness-actions">
          <button type="button" onclick="loadMealIntoForm('${esc(p.id)}')">Editează</button>
          <button type="button" onclick="printMealPlan('${esc(p.id)}')">PDF</button>
          <button type="button" class="danger" onclick="deleteMealPlan('${esc(p.id)}')">Șterge</button>
        </div>
      </div>
      <div class="exercise-mini-list">
        ${(p.meals || []).map((x) => `
          <span>${esc(x.meal)} • ${esc(x.calories)}</span>
        `).join("")}
      </div>
    </div>
  `).join("");
}

function loadMealIntoForm(id) {
  const p = mealPlans.find((x) => x.id === id);
  if (!p) return;

  el("mealClientName").value = p.clientName || "";
  el("mealPlanName").value = p.name || "";
  el("mealCalories").value = p.calories || "";
  el("mealProtein").value = p.protein || "";
  el("mealCarbs").value = p.carbs || "";
  el("mealFat").value = p.fat || "";
  el("mealItems").value = linesToMealText(p);

  document.getElementById("fitness-plans")?.scrollIntoView({ behavior: "smooth" });
}

async function deleteMealPlan(id) {
  if (!confirm("Ștergi planul alimentar?")) return;
  await api(`/api/meal-plans/${id}`, { method: "DELETE" });
  await loadAll();
}

async function saveFitnessProgress() {
  const result = await api("/api/fitness-progress", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("progressClientName")?.value || "",
      date: el("progressDate")?.value || todayIso(),
      weight: Number(el("progressWeight")?.value || 0),
      bodyFat: Number(el("progressBodyFat")?.value || 0),
      calories: Number(el("progressCalories")?.value || 0),
      notes: el("progressNotes")?.value || "",
    }),
  });

  if (!result.success) return alert(result.error || "Progresul nu a putut fi salvat.");

  await loadAll();
  alert("Progres salvat.");
}

function renderFitnessProgress() {
  const box = el("fitnessProgressList");
  if (!box) return;

  const name = (el("progressClientName")?.value || "").toLowerCase();
  let rows = [...fitnessProgress];

  if (name) {
    rows = rows.filter((p) => String(p.clientName || "").toLowerCase().includes(name));
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există progres salvat.</p>`;
    return;
  }

  box.innerHTML = rows.slice(0, 40).map((p) => `
    <div class="progress-row">
      <div>
        <b>${esc(p.clientName)} • ${esc(p.date)}</b>
        <p>Greutate: ${Number(p.weight || 0)} kg • Body fat: ${Number(p.bodyFat || 0)}% • Calorii: ${Number(p.calories || 0)}</p>
        <small>${esc(p.notes || "")}</small>
      </div>
    </div>
  `).join("");
}

function printWorkoutPlan(id = null) {
  const plan = id ? workoutPlans.find((x) => x.id === id) : workoutPlans[0];
  if (!plan) return alert("Nu există plan workout de printat.");

  const html = `
    <h1>${esc(plan.name)}</h1>
    <h2>${esc(plan.clientName)}</h2>
    <p>Obiectiv: ${esc(plan.goal)} • Nivel: ${esc(plan.level)}</p>
    <table>
      <thead><tr><th>Exercițiu</th><th>Grupă</th><th>Seturi</th><th>Reps</th><th>Pauză</th></tr></thead>
      <tbody>
        ${(plan.exercises || []).map((x) => `
          <tr><td>${esc(x.exercise)}</td><td>${esc(x.muscle)}</td><td>${esc(x.sets)}</td><td>${esc(x.reps)}</td><td>${esc(x.rest)}</td></tr>
        `).join("")}
      </tbody>
    </table>
  `;

  printPlanDocument("Workout Plan", html);
}

function printMealPlan(id = null) {
  const plan = id ? mealPlans.find((x) => x.id === id) : mealPlans[0];
  if (!plan) return alert("Nu există plan alimentar de printat.");

  const html = `
    <h1>${esc(plan.name)}</h1>
    <h2>${esc(plan.clientName)}</h2>
    <p>${Number(plan.calories || 0)} kcal • Proteine ${Number(plan.protein || 0)}g • Carbo ${Number(plan.carbs || 0)}g • Grăsimi ${Number(plan.fat || 0)}g</p>
    <table>
      <thead><tr><th>Masă</th><th>Descriere</th><th>Calorii</th></tr></thead>
      <tbody>
        ${(plan.meals || []).map((x) => `
          <tr><td>${esc(x.meal)}</td><td>${esc(x.description)}</td><td>${esc(x.calories)}</td></tr>
        `).join("")}
      </tbody>
    </table>
  `;

  printPlanDocument("Meal Plan", html);
}

function printPlanDocument(title, body) {
  const w = window.open("", "_blank", "width=900,height=700");
  w.document.write(`
    <html>
      <head>
        <title>${title}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 30px; color: #111827; }
          h1 { margin-bottom: 5px; }
          h2 { margin-top: 0; color: #4b5563; }
          table { width: 100%; border-collapse: collapse; margin-top: 20px; }
          th, td { border: 1px solid #d1d5db; padding: 10px; text-align: left; }
          th { background: #f3f4f6; }
        </style>
      </head>
      <body>${body}</body>
    </html>
  `);
  w.document.close();
  w.focus();
  w.print();
}

function renderClientFitnessPortal() {
  if (!currentUser || currentUser.role !== "client") return;

  const name = currentUser.name || "";
  const workout = workoutPlans.find((p) => String(p.clientName || "").toLowerCase() === name.toLowerCase());
  const meal = mealPlans.find((p) => String(p.clientName || "").toLowerCase() === name.toLowerCase());
  const progress = fitnessProgress.filter((p) => String(p.clientName || "").toLowerCase() === name.toLowerCase());

  const workoutBox = el("clientWorkoutPlan");
  if (workoutBox) {
    workoutBox.innerHTML = workout ? `
      <div class="client-plan">
        <h3>${esc(workout.name)}</h3>
        <p>${esc(workout.goal)} • ${esc(workout.level)}</p>
        ${(workout.exercises || []).map((x) => `
          <div class="client-exercise">
            <b>${esc(x.exercise)}</b>
            <span>${esc(x.sets)} • ${esc(x.reps)} • ${esc(x.rest)}</span>
          </div>
        `).join("")}
      </div>
    ` : `<p class="empty-text">Nu ai încă un plan de antrenament.</p>`;
  }

  const mealBox = el("clientMealPlan");
  if (mealBox) {
    mealBox.innerHTML = meal ? `
      <div class="client-plan">
        <h3>${esc(meal.name)}</h3>
        <p>${Number(meal.calories || 0)} kcal • P:${Number(meal.protein || 0)} C:${Number(meal.carbs || 0)} F:${Number(meal.fat || 0)}</p>
        ${(meal.meals || []).map((x) => `
          <div class="client-exercise">
            <b>${esc(x.meal)}</b>
            <span>${esc(x.description)} • ${esc(x.calories)}</span>
          </div>
        `).join("")}
      </div>
    ` : `<p class="empty-text">Nu ai încă un plan alimentar.</p>`;
  }

  const progressBox = el("clientFitnessProgress");
  if (progressBox) {
    progressBox.innerHTML = progress.length ? progress.slice(0, 8).map((p) => `
      <div class="progress-row">
        <b>${esc(p.date)}</b>
        <p>${Number(p.weight || 0)} kg • ${Number(p.bodyFat || 0)}% body fat • ${Number(p.calories || 0)} kcal</p>
        <small>${esc(p.notes || "")}</small>
      </div>
    `).join("") : `<p class="empty-text">Nu ai progres salvat încă.</p>`;
  }

  const checklistBox = el("clientWorkoutChecklist");
  if (checklistBox) {
    checklistBox.innerHTML = workout ? (workout.exercises || []).map((x) => `
      <label class="workout-check">
        <input type="checkbox" onchange="completeWorkoutExercise('${esc(workout.id)}', '${esc(x.exercise)}')" />
        <span>${esc(x.exercise)}</span>
      </label>
    `).join("") : `<p class="empty-text">Nu ai exerciții de bifat.</p>`;
  }
}

async function completeWorkoutExercise(workoutPlanId, exerciseName) {
  await api("/api/workout-completions", {
    method: "POST",
    body: JSON.stringify({
      clientName: currentUser?.name || "",
      workoutPlanId,
      exerciseName,
    }),
  });
}

function prefillFitnessClientFromCrm() {
  const name = el("crmName")?.value || "";
  if (!name) return;

  if (el("workoutClientName")) el("workoutClientName").value = name;
  if (el("mealClientName")) el("mealClientName").value = name;
  if (el("progressClientName")) el("progressClientName").value = name;
}

function renderPosTransactions() {
  const box = el("posTransactions");
  if (!box) return;

  if (!posTransactions.length) {
    box.innerHTML = `<p class="empty-text">Nu există tranzacții POS.</p>`;
    return;
  }

  box.innerHTML = posTransactions.slice(0, 80).map((t) => `
    <div class="pos-transaction-row" onclick='renderReceiptPreview(${JSON.stringify(t).replace(/'/g, "&apos;")})'>
      <div>
        <b>${esc(t.clientName)}</b>
        <p>${esc(t.description)} • ${esc(t.paymentMethod)} • ${new Date(t.createdAt).toLocaleString("ro-RO")}</p>
      </div>
      <span>${money(t.amount)}</span>
    </div>
  `).join("");
}

async function loadCashReport() {
  const date = el("cashReportDate")?.value || todayIso();
  const result = await api(`/api/pos/report?date=${encodeURIComponent(date)}`);

  if (!result.success) {
    return alert(result.error || "Raportul de casă nu a putut fi încărcat.");
  }

  posReportData = result;
  renderCashReport();
}

function renderCashReport() {
  const box = el("cashReport");
  if (!box) return;

  if (!posReportData) {
    box.innerHTML = `<p class="empty-text">Alege data și apasă „Afișează raport”.</p>`;
    return;
  }

  const t = posReportData.totals;

  box.innerHTML = `
    <div class="cash-kpi-grid">
      <div class="cash-kpi"><span>Cash</span><b>${money(t.cash)}</b></div>
      <div class="cash-kpi"><span>Card</span><b>${money(t.card)}</b></div>
      <div class="cash-kpi"><span>Revolut</span><b>${money(t.revolut)}</b></div>
      <div class="cash-kpi"><span>Transfer</span><b>${money(t.transfer)}</b></div>
      <div class="cash-kpi wide"><span>Total zi</span><b>${money(t.grandTotal)}</b></div>
      <div class="cash-kpi"><span>Tranzacții</span><b>${Number(t.count || 0)}</b></div>
    </div>
  `;
}

async function closeCashDay() {
  const date = el("cashReportDate")?.value || todayIso();

  if (!confirm(`Închizi ziua ${date}?`)) return;

  const result = await api("/api/pos/close-day", {
    method: "POST",
    body: JSON.stringify({ date }),
  });

  if (!result.success) {
    return alert(result.error || "Ziua nu a putut fi închisă.");
  }

  await loadCashReport();
  alert(`Zi închisă. Total: ${money(result.closure.grandTotal)}`);
}

function exportPosCsv() {
  if (!posTransactions.length) {
    return alert("Nu există tranzacții de exportat.");
  }

  const header = [
    "Nr document",
    "Client",
    "Tip",
    "Descriere",
    "Suma",
    "Metoda plata",
    "Tip document",
    "Data"
  ];

  const rows = posTransactions.map((t) => [
    t.receiptNumber,
    t.clientName,
    t.itemType,
    t.description,
    Number(t.amount || 0).toFixed(2),
    t.paymentMethod,
    t.documentType,
    t.createdAt,
  ]);

  const csv = [header, ...rows]
    .map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pos-tranzactii-${todayIso()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function prefillPosClientFromCrm() {
  const name = el("crmName")?.value || "";
  if (name && el("posClientName")) {
    el("posClientName").value = name;
  }
}

async function calculatePayroll() {
  const result = await api("/api/payroll/calculate", {
    method: "POST",
    body: JSON.stringify({
      month: el("payrollMonth")?.value || new Date().toISOString().slice(0, 7),
      trainer: el("payrollTrainer")?.value || "all",
      percent: Number(el("payrollPercent")?.value || 0),
      fixedPerSession: Number(el("payrollFixedPerSession")?.value || 0),
      bonus: Number(el("payrollBonus")?.value || 0),
      penalty: Number(el("payrollPenalty")?.value || 0),
    }),
  });

  if (!result.success) {
    return alert(result.error || "Payroll-ul nu a putut fi calculat.");
  }

  payrollData = result;
  renderPayroll();
  renderPos();
  renderFitnessPlans();
  alert("Payroll calculat.");
}

function money(v) {
  return `${Number(v || 0).toFixed(2)} lei`;
}

function renderPayroll() {
  renderPayrollSummary();
  renderTrainerPerformance();
  renderPayrollDetails();
}

function renderPayrollSummary() {
  const box = el("payrollSummary");
  if (!box) return;

  if (!payrollData) {
    box.innerHTML = `<p class="empty-text">Calculează payroll-ul pentru a vedea rezumatul.</p>`;
    return;
  }

  const t = payrollData.totals;

  box.innerHTML = `
    <div class="payroll-kpi-grid">
      <div class="payroll-kpi">
        <span>Ședințe</span>
        <b>${Number(t.sessions || 0)}</b>
      </div>
      <div class="payroll-kpi">
        <span>Ore lucrate</span>
        <b>${Number(t.hours || 0).toFixed(1)}</b>
      </div>
      <div class="payroll-kpi">
        <span>Încasări</span>
        <b>${money(t.revenue)}</b>
      </div>
      <div class="payroll-kpi">
        <span>Payout traineri</span>
        <b>${money(t.payout)}</b>
      </div>
      <div class="payroll-kpi">
        <span>Profit net estimat</span>
        <b>${money(t.netProfit)}</b>
      </div>
    </div>
  `;
}

function renderTrainerPerformance() {
  const box = el("trainerPerformance");
  if (!box) return;

  if (!payrollData || !payrollData.rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există date payroll pentru perioada selectată.</p>`;
    return;
  }

  box.innerHTML = payrollData.rows.map((r, index) => `
    <div class="trainer-performance-row">
      <div class="trainer-rank">${index + 1}</div>
      <div>
        <b>${esc(r.trainer)}</b>
        <p>${r.sessions} ședințe • ${Number(r.hours || 0).toFixed(1)} ore • ${money(r.revenue)} generat</p>
      </div>
      <span>${money(r.payout)}</span>
    </div>
  `).join("");
}

function renderPayrollDetails() {
  const box = el("payrollDetails");
  if (!box) return;

  if (!payrollData || !payrollData.rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există detalii payroll.</p>`;
    return;
  }

  box.innerHTML = payrollData.rows.map((r) => `
    <div class="payroll-detail-row">
      <div>
        <h3>${esc(r.trainer)}</h3>
        <p>Individuale: ${r.individualSessions} • Grup: ${r.groupSessions}</p>
        <p>Comision %: ${money(r.percentCommission)} • Fix: ${money(r.fixedCommission)}</p>
        <p>Bonus: ${money(r.bonus)} • Penalizare: ${money(r.penalty)}</p>
      </div>
      <div>
        <b>Payout: ${money(r.payout)}</b>
        <small>Profit net: ${money(r.netProfit)}</small>
      </div>
    </div>
  `).join("");
}

function exportPayrollCsv() {
  if (!payrollData || !payrollData.rows.length) {
    return alert("Calculează payroll-ul înainte de export.");
  }

  const header = [
    "Luna",
    "Trainer",
    "Sedinte",
    "Individuale",
    "Grup",
    "Ore",
    "Incasari",
    "Comision procent",
    "Comision fix",
    "Bonus",
    "Penalizare",
    "Payout",
    "Profit net"
  ];

  const rows = payrollData.rows.map((r) => [
    payrollData.month,
    r.trainer,
    r.sessions,
    r.individualSessions,
    r.groupSessions,
    Number(r.hours || 0).toFixed(1),
    Number(r.revenue || 0).toFixed(2),
    Number(r.percentCommission || 0).toFixed(2),
    Number(r.fixedCommission || 0).toFixed(2),
    Number(r.bonus || 0).toFixed(2),
    Number(r.penalty || 0).toFixed(2),
    Number(r.payout || 0).toFixed(2),
    Number(r.netProfit || 0).toFixed(2),
  ]);

  const csv = [header, ...rows]
    .map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `payroll-traineri-${payrollData.month}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function setDefaultPayrollMonth() {
  if (el("payrollMonth") && !el("payrollMonth").value) {
    el("payrollMonth").value = new Date().toISOString().slice(0, 7);
  }
}

function getMembershipHealth(m) {
  const today = todayIso();
  if (!m) return { status: "missing", label: "Fără abonament", cls: "expired" };
  if (m.status === "frozen") return { status: "frozen", label: "Înghețat", cls: "frozen" };
  if (m.status === "expired") return { status: "expired", label: "Expirat", cls: "expired" };
  if (m.endDate && m.endDate < today) return { status: "expired", label: "Expirat", cls: "expired" };
  if (Number(m.totalSessions || 0) > 0 && Number(m.remainingSessions || 0) <= 0) return { status: "expired", label: "Fără ședințe", cls: "expired" };
  if (Number(m.totalSessions || 0) > 0 && Number(m.remainingSessions || 0) <= 2) return { status: "warning", label: "Aproape terminat", cls: "warning" };
  if (m.endDate) { const diff = Math.ceil((new Date(m.endDate) - new Date(today)) / 86400000); if (diff <= 3) return { status: "warning", label: `Expiră în ${diff} zile`, cls: "warning" }; }
  return { status: "active", label: "Activ", cls: "active" };
}
function renderSmartMemberships(){ renderSmartMembershipList(); renderSmartMembershipAlerts(); renderMembershipUsageHistory(); }
async function saveSmartMembership(){ const result=await api('/api/smart-memberships',{method:'POST',body:JSON.stringify({clientName:el('smartMembershipClient')?.value||'',type:el('smartMembershipType')?.value||'',totalSessions:Number(el('smartMembershipTotal')?.value||0),startDate:el('smartMembershipStart')?.value||'',endDate:el('smartMembershipEnd')?.value||'',price:Number(el('smartMembershipPrice')?.value||0),status:el('smartMembershipStatus')?.value||'active'})}); if(!result.success) return alert(result.error||'Abonamentul nu a putut fi salvat.'); await loadAll(); alert('Abonament smart salvat.'); }
function renderSmartMembershipList(){ const box=el('smartMembershipList'); if(!box)return; const search=(el('smartMembershipSearch')?.value||'').toLowerCase(); let rows=[...smartMemberships]; if(search) rows=rows.filter(m=>`${m.clientName||''} ${m.type||''}`.toLowerCase().includes(search)); if(!rows.length){box.innerHTML=`<p class="empty-text">Nu există abonamente smart.</p>`;return;} box.innerHTML=rows.map(m=>{const health=getMembershipHealth(m); const total=Number(m.totalSessions||0); const rem=Number(m.remainingSessions||0); const pct=total>0?Math.max(0,Math.min(100,Math.round((rem/total)*100))):100; return `<div class="smart-membership-row"><div><div class="membership-title-line"><b>${esc(m.clientName)}</b><span class="membership-badge ${health.cls}">${esc(health.label)}</span></div><p>${esc(m.type||'Abonament')} • ${rem}/${total||'∞'} ședințe • ${esc(m.endDate||'fără expirare')}</p><div class="membership-progress"><i style="width:${pct}%"></i></div></div><div class="membership-actions"><button type="button" onclick="freezeMembership('${esc(m.id)}')">Freeze</button><button type="button" onclick="activateMembership('${esc(m.id)}')">Activează</button><button type="button" class="danger" onclick="deleteSmartMembership('${esc(m.id)}')">Șterge</button></div></div>`;}).join(''); }
function renderSmartMembershipAlerts(){ const box=el('smartMembershipAlerts'); if(!box)return; const alerts=smartMemberships.filter(m=>getMembershipHealth(m).status!=='active'); if(!alerts.length){box.innerHTML=`<p class="empty-text">Nu există alerte de abonament.</p>`;return;} box.innerHTML=alerts.map(m=>{const h=getMembershipHealth(m); return `<div class="membership-alert ${h.cls}"><b>${esc(m.clientName)}</b><span>${esc(h.label)}</span><p>${esc(m.type||'Abonament')} • ${Number(m.remainingSessions||0)} ședințe rămase • expiră: ${esc(m.endDate||'-')}</p></div>`;}).join(''); }
function renderMembershipUsageHistory(){ const box=el('membershipUsageHistory'); if(!box)return; if(!membershipUsage.length){box.innerHTML=`<p class="empty-text">Nu există consum de ședințe.</p>`;return;} box.innerHTML=membershipUsage.slice(0,60).map(u=>`<div class="history-row"><div><b>${esc(u.clientName)}</b><p>${esc(u.action)} • ${Number(u.sessionsBefore||0)} → ${Number(u.sessionsAfter||0)} ședințe</p><small>${new Date(u.createdAt).toLocaleString('ro-RO')} ${u.notes?'• '+esc(u.notes):''}</small></div></div>`).join(''); }
async function setMembershipStatus(id,status){ const result=await api(`/api/smart-memberships/${id}/status`,{method:'PUT',body:JSON.stringify({status})}); if(!result.success) return alert(result.error||'Statusul nu a putut fi modificat.'); await loadAll(); alert('Status abonament actualizat.'); }
function freezeMembership(id){ setMembershipStatus(id,'frozen'); }
function activateMembership(id){ setMembershipStatus(id,'active'); }
async function deleteSmartMembership(id){ if(!confirm('Ștergi acest abonament smart?')) return; const result=await api(`/api/smart-memberships/${id}`,{method:'DELETE'}); if(!result.success) return alert(result.error||'Abonamentul nu a putut fi șters.'); await loadAll(); alert('Abonament șters.'); }
async function runMembershipAutomation(){ const result=await api('/api/smart-memberships/run-automation',{method:'POST',body:JSON.stringify({})}); if(!result.success) return alert(result.error||'Automatizarea nu a putut fi rulată.'); await loadAll(); alert(`Verificare finalizată. Alerte: ${result.alerts.length}`); }
function exportSmartMembershipsCsv(){ const header=['Client','Tip','Total sedinte','Sedinte ramase','Start','End','Pret','Status']; const rows=smartMemberships.map(m=>[m.clientName,m.type,m.totalSessions,m.remainingSessions,m.startDate,m.endDate,m.price,m.status]); const csv=[header,...rows].map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\n'); const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=`abonamente-smart-${todayIso()}.csv`; a.click(); URL.revokeObjectURL(url); }
function prefillMembershipClientFromCrm(){ const name=el('crmName')?.value||''; if(name&&el('smartMembershipClient')) el('smartMembershipClient').value=name; }

function getClientQrPayload(clientId) {
  return `FITNESS_CLIENT:${clientId}`;
}

function parseClientQrPayload(text) {
  const value = String(text || "").trim();
  if (value.startsWith("FITNESS_CLIENT:")) {
    return value.replace("FITNESS_CLIENT:", "");
  }
  return value;
}

async function generateSelectedClientQr() {
  const clientId = el("crmClientId")?.value || selectedClientProfileId;

  if (!clientId) {
    return alert("Selectează mai întâi un client din CRM.");
  }

  const client = clientProfiles.find((c) => c.id === clientId);
  const box = el("clientQrBox");

  if (!client || !box) {
    return alert("Clientul nu a fost găsit.");
  }

  const qrText = getClientQrPayload(client.id);

  box.innerHTML = `
    <div class="qr-client-name">
      <b>${esc(client.name)}</b>
      <span>${esc(client.phone || "Telefon nesetat")}</span>
    </div>
    <div style="background:#fff; border-radius:18px; padding:14px; display:inline-flex; align-items:center; justify-content:center; min-height:260px; min-width:260px;">
      <img
        alt="QR client"
        src="/api/qr?text=${encodeURIComponent(qrText)}&v=${Date.now()}"
        style="width:240px; height:240px; display:block;"
        onerror="this.outerHTML='<div style=&quot;color:#ef4444;font-weight:900;padding:30px;text-align:center;&quot;>QR nu s-a putut genera</div>'"
      />
    </div>
    <p class="empty-text">Acest QR poate fi scanat la intrare.</p>
  `;
}

async function checkinClientById(clientId, method = "qr") {
  const result = await api("/api/checkins", {
    method: "POST",
    body: JSON.stringify({ clientId, method }),
  });

  if (!result.success) {
    el("qrScanResult") && (el("qrScanResult").innerHTML = `<p class="scan-error">❌ ${esc(result.error || "Check-in eșuat")}</p>`);
    return alert(result.error || "Check-in eșuat.");
  }

  if (navigator.vibrate) {
    navigator.vibrate(180);
  }

  el("qrScanResult") && (el("qrScanResult").innerHTML = `
    <div class="scan-success">
      <h3>✅ Check-in reușit</h3>
      <p>${esc(result.checkin.clientName)}</p>
      ${result.membership ? `<small>Ședințe: ${result.membership.sessionsBefore} → ${result.membership.sessionsAfter}</small><br>` : ""}
      <small>${new Date(result.checkin.checkinAt).toLocaleString("ro-RO")}</small>
    </div>
  `);

  await loadAll();
  alert("Check-in reușit.");
}

async function startQrScanner() {
  const reader = el("qrReader");
  if (!reader) return;

  if (typeof Html5Qrcode === "undefined") {
    return alert("Scannerul QR nu s-a încărcat. Verifică internetul.");
  }

  if (qrScanner) {
    return;
  }

  qrScanner = new Html5Qrcode("qrReader");

  try {
    await qrScanner.start(
      { facingMode: "environment" },
      {
        fps: 10,
        qrbox: { width: 250, height: 250 },
      },
      async (decodedText) => {
        const clientId = parseClientQrPayload(decodedText);
        await stopQrScanner();
        await checkinClientById(clientId, "qr");
      }
    );

    alert("Camera a pornit.");
  } catch (e) {
    console.error(e);
    alert("Nu am putut porni camera. Verifică permisiunile browserului.");
  }
}

async function stopQrScanner() {
  if (!qrScanner) return;

  try {
    await qrScanner.stop();
    await qrScanner.clear();
  } catch (e) {
    console.warn(e);
  }

  qrScanner = null;
}

function renderQrCheckin() {
  renderLiveCheckins();
  renderCheckinHistory();
}

function renderLiveCheckins() {
  const box = el("liveCheckins");
  if (!box) return;

  const live = checkins.filter((c) => c.status === "inside");

  if (!live.length) {
    box.innerHTML = `<p class="empty-text">Nu este nimeni marcat prezent acum.</p>`;
    return;
  }

  box.innerHTML = live.map((c) => `
    <div class="live-checkin-row">
      <div>
        <b>${esc(c.clientName)}</b>
        <p>${new Date(c.checkinAt).toLocaleString("ro-RO")} • ${esc(c.method)}</p>
      </div>
      <button type="button" onclick="checkoutClient('${esc(c.id)}')">Check-out</button>
    </div>
  `).join("");
}

function renderCheckinHistory() {
  const box = el("checkinHistory");
  if (!box) return;

  const rows = [...checkins].slice(0, 25);

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există check-in-uri.</p>`;
    return;
  }

  box.innerHTML = rows.map((c) => `
    <div class="history-row">
      <div>
        <b>${esc(c.clientName)}</b>
        <p>Intrare: ${new Date(c.checkinAt).toLocaleString("ro-RO")}</p>
        <p>Status: ${c.status === "inside" ? "În sală" : "Ieșit"} ${c.checkoutAt ? "• Ieșire: " + new Date(c.checkoutAt).toLocaleString("ro-RO") : ""}</p>
      </div>
      <span>${esc(c.method || "qr")}</span>
    </div>
  `).join("");
}

async function checkoutClient(id) {
  const result = await api(`/api/checkins/${id}/checkout`, {
    method: "PUT",
  });

  if (!result.success) {
    return alert(result.error || "Check-out eșuat.");
  }

  await loadAll();
  alert("Check-out realizat.");
}

function getReminderTemplate() {
  return localStorage.getItem("reminderTemplate") ||
    "Salut, {nume}! Îți reamintim de programarea la fitness din {data}, ora {ora}, cu {trainer}. Te așteptăm!";
}

function saveReminderTemplate() {
  const value = el("defaultReminderMessage")?.value || "";
  localStorage.setItem("reminderTemplate", value);
  alert("Mesajul implicit a fost salvat.");
}

function buildReminderMessage(a) {
  return getReminderTemplate()
    .replaceAll("{nume}", a.name || "")
    .replaceAll("{data}", a.date || "")
    .replaceAll("{ora}", a.time || "")
    .replaceAll("{trainer}", a.trainer || "")
    .replaceAll("{tip}", a.type === "group" ? "grup" : "individual")
    .replaceAll("{grup}", a.groupName || "");
}

function appointmentDateTime(a) {
  return new Date(`${a.date}T${a.time || "00:00"}:00`);
}

function getUpcomingAppointments(hours = 24) {
  const now = new Date();
  const max = new Date(now.getTime() + Number(hours) * 60 * 60 * 1000);

  return appointments
    .filter((a) => {
      if (a.status === "cancelled") return false;
      const d = appointmentDateTime(a);
      return d >= now && d <= max;
    })
    .sort((a, b) => appointmentDateTime(a) - appointmentDateTime(b));
}

function renderNotifications() {
  const box = el("notificationsList");
  if (!box) return;

  const hours = Number(el("notificationWindow")?.value || 24);
  const rows = getUpcomingAppointments(hours);

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există notificări în intervalul ales.</p>`;
    return;
  }

  box.innerHTML = rows.map((a) => `
    <div class="notification-row ${notifiedAppointments.has(a.id) ? "notification-sent" : ""}">
      <div>
        <b>${esc(a.name)}</b>
        <p>${esc(a.date)} ${esc(a.time)} • ${esc(a.trainer)} • ${a.type === "group" ? `Grup: ${esc(a.groupName || "-")}` : "Individual"}</p>
        <small>${notifiedAppointments.has(a.id) ? "Reminder trimis/marcat" : "Reminder netrimis"}</small>
      </div>

      <div class="inline-actions">
        <button type="button" onclick="sendWhatsappReminder('${esc(a.id)}')">WhatsApp</button>
        <button type="button" onclick="markReminderSent('${esc(a.id)}')">Marchează trimis</button>
      </div>
    </div>
  `).join("");
}

function sendWhatsappReminder(id) {
  const a = appointments.find((x) => x.id === id);
  if (!a) return;

  const phone = String(a.phone || "").replace(/\D/g, "");
  if (!phone) {
    return alert("Nu există număr de telefon pentru această programare.");
  }

  const msg = encodeURIComponent(buildReminderMessage(a));
  window.open(`https://wa.me/${phone}?text=${msg}`, "_blank");

  markReminderSent(id, false);
}

function markReminderSent(id, showAlert = true) {
  notifiedAppointments.add(id);
  localStorage.setItem("notifiedAppointments", JSON.stringify([...notifiedAppointments]));
  renderNotifications();

  if (showAlert) {
    alert("Reminder marcat ca trimis.");
  }
}

function checkAutomaticReminderPopup() {
  if (!currentUser || currentUser.role === "client") return;

  const upcoming = getUpcomingAppointments(2).filter((a) => !notifiedAppointments.has(a.id));

  if (!upcoming.length) return;

  const a = upcoming[0];

  const shouldOpen = confirm(
    `Reminder programare:\n\n${a.name}\n${a.date} ${a.time}\nTrainer: ${a.trainer}\n\nVrei să trimiți WhatsApp acum?`
  );

  if (shouldOpen) {
    sendWhatsappReminder(a.id);
  } else {
    markReminderSent(a.id, false);
  }
}

async function savePayment() {
  const result = await api("/api/payments", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("paymentClient")?.value || "",
      type: el("paymentType")?.value || "abonament",
      amount: Number(el("paymentAmount")?.value || 0),
      method: el("paymentMethod")?.value || "Cash",
      date: el("paymentDate")?.value || todayIso(),
      notes: el("paymentNotes")?.value || "",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Plata nu a putut fi salvată.");
  }

  ["paymentClient", "paymentAmount", "paymentNotes"].forEach((id) => {
    if (el(id)) el(id).value = "";
  });

  await loadAll();
  alert("Plată salvată.");
}

function renderPayments() {
  const box = el("paymentsList");
  if (!box) return;

  const search = (el("paymentSearch")?.value || "").toLowerCase();
  const methodFilter = el("paymentMethodFilter")?.value || "all";

  let rows = [...payments];

  if (methodFilter !== "all") {
    rows = rows.filter((p) => p.method === methodFilter);
  }

  if (search) {
    rows = rows.filter((p) =>
      `${p.clientName || ""} ${p.type || ""} ${p.method || ""} ${p.notes || ""}`.toLowerCase().includes(search)
    );
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există plăți.</p>`;
    return;
  }

  box.innerHTML = rows.map((p) => `
    <div class="payment-row">
      <div>
        <b>${esc(p.clientName)}</b>
        <p>${esc(p.type)} • ${esc(p.method)} • ${esc(p.date)}</p>
        ${p.notes ? `<small>${esc(p.notes)}</small>` : ""}
      </div>
      <div class="payment-amount">${Number(p.amount || 0)} lei</div>
      <button class="danger" type="button" onclick="deletePayment('${esc(p.id)}')">Șterge</button>
    </div>
  `).join("");
}

async function deletePayment(id) {
  if (!confirm("Sigur vrei să ștergi plata?")) return;

  const result = await api(`/api/payments/${id}`, {
    method: "DELETE",
  });

  if (!result.success) {
    return alert(result.error || "Plata nu a putut fi ștearsă.");
  }

  await loadAll();
}

async function saveDebt() {
  const result = await api("/api/debts", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("debtClient")?.value || "",
      amount: Number(el("debtAmount")?.value || 0),
      dueDate: el("debtDueDate")?.value || "",
      notes: el("debtNotes")?.value || "",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Restanța nu a putut fi salvată.");
  }

  ["debtClient", "debtAmount", "debtNotes"].forEach((id) => {
    if (el(id)) el(id).value = "";
  });

  await loadAll();
  alert("Restanță salvată.");
}

function renderDebts() {
  const box = el("debtsList");
  if (!box) return;

  if (!debts.length) {
    box.innerHTML = `<p class="empty-text">Nu există restanțe.</p>`;
    return;
  }

  box.innerHTML = debts.map((d) => `
    <div class="debt-row ${d.status === "paid" ? "debt-paid" : ""}">
      <div>
        <b>${esc(d.clientName)}</b>
        <p>${Number(d.amount || 0)} lei • scadent: ${esc(d.dueDate || "-")} • ${esc(d.status)}</p>
        ${d.notes ? `<small>${esc(d.notes)}</small>` : ""}
      </div>
      <div class="inline-actions">
        ${d.status !== "paid" ? `<button type="button" onclick="payDebt('${esc(d.id)}')">Achită</button>` : ""}
        <button class="danger" type="button" onclick="deleteDebt('${esc(d.id)}')">Șterge</button>
      </div>
    </div>
  `).join("");
}

async function payDebt(id) {
  const method = prompt("Metodă plată: Cash, Card, Transfer bancar sau Revolut", "Cash") || "Cash";

  const result = await api(`/api/debts/${id}/pay`, {
    method: "PUT",
    body: JSON.stringify({
      method,
      date: todayIso(),
    }),
  });

  if (!result.success) {
    return alert(result.error || "Restanța nu a putut fi achitată.");
  }

  await loadAll();
  alert("Restanță achitată și trecută în plăți.");
}

async function deleteDebt(id) {
  if (!confirm("Sigur vrei să ștergi restanța?")) return;

  const result = await api(`/api/debts/${id}`, {
    method: "DELETE",
  });

  if (!result.success) {
    return alert(result.error || "Restanța nu a putut fi ștearsă.");
  }

  await loadAll();
}

function renderAdvancedFinancialReport() {
  const box = el("advancedFinancialReport");
  if (!box) return;

  const currentMonth = todayIso().slice(0, 7);

  const monthPayments = payments.filter((p) => String(p.date || "").startsWith(currentMonth));
  const totalCollected = monthPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const openDebts = debts.filter((d) => d.status !== "paid");
  const totalOpenDebts = openDebts.reduce((sum, d) => sum + Number(d.amount || 0), 0);

  const byMethod = {};
  const byType = {};

  monthPayments.forEach((p) => {
    byMethod[p.method || "Nesetat"] = (byMethod[p.method || "Nesetat"] || 0) + Number(p.amount || 0);
    byType[p.type || "Nesetat"] = (byType[p.type || "Nesetat"] || 0) + Number(p.amount || 0);
  });

  box.innerHTML = `
    <div class="finance-summary">
      <div><span>Încasat luna curentă</span><b>${totalCollected} lei</b></div>
      <div><span>Restanțe deschise</span><b>${totalOpenDebts} lei</b></div>
      <div><span>Nr. plăți luna curentă</span><b>${monthPayments.length}</b></div>
      <div><span>Nr. restanțe deschise</span><b>${openDebts.length}</b></div>
    </div>

    <h3>Pe metode de plată</h3>
    ${
      Object.entries(byMethod).length
        ? Object.entries(byMethod).map(([k, v]) => `<div class="report-row"><strong>${esc(k)}</strong><b>${v} lei</b></div>`).join("")
        : `<p class="empty-text">Nu există plăți luna aceasta.</p>`
    }

    <h3>Pe tip de plată</h3>
    ${
      Object.entries(byType).length
        ? Object.entries(byType).map(([k, v]) => `<div class="report-row"><strong>${esc(k)}</strong><b>${v} lei</b></div>`).join("")
        : `<p class="empty-text">Nu există plăți luna aceasta.</p>`
    }
  `;
}

async function saveMembership() {
  const type = el("membershipType")?.value || "8 sedinte";
  const total = type === "Nelimitat" ? 9999 : Number(el("membershipTotal")?.value || 0);

  const result = await api("/api/memberships", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("membershipClient")?.value || "",
      type,
      total,
      remaining: total,
      expiry: el("membershipExpiry")?.value || "",
    }),
  });

  if (!result.success) return alert(result.error || "Nu s-a salvat abonamentul.");
  await loadAll();
  alert("Abonament salvat.");
}

function renderClientAppointments() {
  const box = el("clientAppointments");
  if (!box || !currentUser) return;

  const rows = appointments
    .filter((a) => normalizeName(a.name) === normalizeName(currentUser.name))
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));

  if (!rows.length) {
    box.innerHTML = `<div class="client-empty"><div><div class="client-empty-icon">🏋️</div><h3>Nu ai programări</h3><p>Fă prima ta programare.</p></div></div>`;
    return;
  }

  box.innerHTML = rows.map((a) => `
    <div class="client-appointment-card">
      <h3>${esc(a.date)} ${esc(a.time)} ${a.waitingList ? "⏳ Waiting list" : ""}</h3>
      <p>Trainer: ${esc(a.trainer)}</p>
      <p>Tip: ${a.type === "group" ? "Grup" : "Individual"}</p>
      ${a.type === "group" ? `<p>Grup: ${esc(a.groupName || "-")}</p>` : ""}
      <p>Status: ${esc(a.status)} • Check-in: ${esc(a.checkin || "waiting")}</p>
      <button onclick="cancelClientAppointment('${a.id}')" class="danger">Anulează</button>
    </div>
  `).join("");
}

async function cancelClientAppointment(id) {
  if (!confirm("Sigur vrei să anulezi programarea?")) return;
  await api(`/api/appointments/${id}`, { method: "PUT", body: JSON.stringify({ status: "cancelled" }) });
  await loadAll();
}

function renderClientDashboard() {
  if (!currentUser || currentUser.role !== "client") return;

  const m = getClientMembership(currentUser.name);
  if (el("clientMembershipStatus")) el("clientMembershipStatus").textContent = m ? m.status : "fără";
  if (el("clientRemaining")) el("clientRemaining").textContent = m ? (m.type === "Nelimitat" ? "∞" : Number(m.remaining || 0)) : 0;

  const future = appointments
    .filter((a) => normalizeName(a.name) === normalizeName(currentUser.name) && a.date >= todayIso() && a.status !== "cancelled")
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))[0];

  if (el("clientNextAppointment")) el("clientNextAppointment").textContent = future ? `${future.date} ${future.time}` : "-";
}

function renderReports() {
  const today = todayIso();
  const currentMonth = today.slice(0, 7);
  const todayRows = appointments.filter((a) => a.date === today);
  const monthRows = appointments.filter((a) => String(a.date || "").startsWith(currentMonth));
  const activeClientsSet = new Set(memberships.filter((m) => getClientMembership(m.clientName)?.status === "active").map((m) => normalizeName(m.clientName)));

  const totalToday = todayRows.reduce((sum, a) => sum + Number(a.price || 0), 0);
  const totalMonth = monthRows.reduce((sum, a) => sum + Number(a.price || 0), 0);
  const expired = memberships.filter((m) => getClientMembership(m.clientName)?.status !== "active").length;
  const waiting = appointments.filter((a) => a.waitingList).length;

  if (el("todayRevenue")) el("todayRevenue").textContent = `${totalToday} lei`;
  if (el("monthRevenue")) el("monthRevenue").textContent = `${totalMonth} lei`;
  if (el("activeClients")) el("activeClients").textContent = activeClientsSet.size;
  if (el("todayAppointmentsCount")) el("todayAppointmentsCount").textContent = todayRows.length;
  if (el("expiredMemberships")) el("expiredMemberships").textContent = expired;
  if (el("waitingCount")) el("waitingCount").textContent = waiting;

  const byTrainer = {};
  const byPayment = {};
  monthRows.forEach((a) => {
    const trainer = a.trainer || "Nesetat";
    if (!byTrainer[trainer]) byTrainer[trainer] = { count: 0, revenue: 0 };
    byTrainer[trainer].count++;
    byTrainer[trainer].revenue += Number(a.price || 0);

    const payment = a.paymentAccount || "Nesetat";
    if (!byPayment[payment]) byPayment[payment] = { count: 0, revenue: 0 };
    byPayment[payment].count++;
    byPayment[payment].revenue += Number(a.price || 0);
  });

  if (el("paymentReport")) {
    el("paymentReport").innerHTML = `<h3>Raport traineri luna curentă</h3>` +
      (Object.entries(byTrainer).length ? Object.entries(byTrainer).map(([trainer, d]) =>
        `<div class="report-row"><strong>${esc(trainer)}</strong><span>${d.count} programări</span><b>${d.revenue} lei</b></div>`
      ).join("") : "<p class='empty-text'>Nu există date.</p>");
  }

  if (el("paymentAccountReport")) {
    el("paymentAccountReport").innerHTML = `<h3>Raport metode plată</h3>` +
      (Object.entries(byPayment).length ? Object.entries(byPayment).map(([payment, d]) =>
        `<div class="report-row"><strong>${esc(payment)}</strong><span>${d.count} plăți</span><b>${d.revenue} lei</b></div>`
      ).join("") : "<p class='empty-text'>Nu există date.</p>");
  }

  const groups = {};
  appointments.filter((a) => a.type === "group").forEach((a) => {
    const key = `${a.groupName || "Grup"} • ${a.trainer} • ${a.date} ${a.time}`;
    if (!groups[key]) groups[key] = { count: 0, waiting: 0 };
    if (a.waitingList) groups[key].waiting++;
    else groups[key].count++;
  });

  if (el("groupReport")) {
    el("groupReport").innerHTML = `<h3>Grad ocupare grupe</h3>` +
      (Object.entries(groups).length ? Object.entries(groups).map(([g, d]) =>
        `<div class="report-row"><strong>${esc(g)}</strong><span>${d.count}/40</span><b>Waiting: ${d.waiting}</b></div>`
      ).join("") : "<p class='empty-text'>Nu există grupe.</p>");
  }
}

function openEditModal(id) {
  const a = appointments.find((x) => x.id === id);
  if (!a) return;

  el("editId").value = a.id;
  el("editName").value = a.name || "";
  el("editPhone").value = a.phone || "";
  el("editTrainer").value = a.trainer || "Alex";
  el("editType").value = a.type || "individual";
  el("editGroupName").value = a.groupName || "";
  el("editDate").value = a.date || "";
  el("editTime").value = a.time || "";
  el("editDuration").value = a.duration || 60;
  el("editPrice").value = a.price || 0;
  el("editPaymentAccount").value = a.paymentAccount || "Cash";
  el("editStatus").value = a.status || "pending";
  el("editModal")?.classList.remove("hidden");
}

function closeEditModal() {
  el("editModal")?.classList.add("hidden");
}

async function updateAppointment() {
  const id = el("editId")?.value;
  if (!id) return;

  await api(`/api/appointments/${id}`, {
    method: "PUT",
    body: JSON.stringify({
      name: el("editName")?.value || "",
      phone: el("editPhone")?.value || "",
      trainer: el("editTrainer")?.value || "",
      type: el("editType")?.value || "individual",
      groupName: el("editGroupName")?.value || "",
      date: el("editDate")?.value || "",
      time: el("editTime")?.value || "",
      duration: Number(el("editDuration")?.value || 60),
      price: Number(el("editPrice")?.value || 0),
      paymentAccount: el("editPaymentAccount")?.value || "Cash",
      status: el("editStatus")?.value || "pending",
    }),
  });

  closeEditModal();
  await loadAll();
}

async function deleteAppointment() {
  const id = el("editId")?.value;
  if (!id) return;
  if (!confirm("Sigur vrei să ștergi programarea?")) return;
  await api(`/api/appointments/${id}`, { method: "DELETE" });
  closeEditModal();
  await loadAll();
}

async function createUser() {
  const result = await api("/api/register", {
    method: "POST",
    body: JSON.stringify({
      name: el("newUserName")?.value || "",
      username: el("newUsername")?.value || "",
      password: el("newPassword")?.value || "",
      role: el("newRole")?.value || "client",
    }),
  });
  if (!result.success) return alert(result.error || "Nu s-a putut crea userul.");
  await loadAll();
  alert("User creat.");
}



function renderAdminUsersTable() {
  const box = el("adminUsersTable");
  if (!box) return;

  const search = (el("adminUserSearch")?.value || "").toLowerCase();
  const roleFilter = el("adminRoleFilter")?.value || "all";

  let rows = [...users];

  if (roleFilter !== "all") {
    rows = rows.filter((u) => u.role === roleFilter);
  }

  if (search) {
    rows = rows.filter((u) =>
      `${u.name || ""} ${u.username || ""} ${u.role || ""}`.toLowerCase().includes(search)
    );
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există useri pentru filtrul ales.</p>`;
    return;
  }

  box.innerHTML = `
    <div class="admin-users-table">
      <div class="admin-users-head">
        <span>Nume</span>
        <span>Username</span>
        <span>Rol</span>
        <span>Acțiuni</span>
      </div>

      ${rows.map((u) => `
        <div class="admin-users-row">
          <span><b>${esc(u.name)}</b></span>
          <span>${esc(u.username)}</span>
          <span class="role-pill role-${esc(u.role)}">${esc(u.role)}</span>
          <span>
            <button type="button" onclick="openUserEditModal('${esc(u.id)}')">Editează</button>
          </span>
        </div>
      `).join("")}
    </div>
  `;
}

function openUserEditModal(id) {
  const user = users.find((u) => u.id === id);
  if (!user) return;

  el("editUserId").value = user.id;
  el("editUserName").value = user.name || "";
  el("editUsername").value = user.username || "";
  el("editUserRole").value = user.role || "client";

  el("userEditModal")?.classList.remove("hidden");
}

function closeUserEditModal() {
  el("userEditModal")?.classList.add("hidden");
}

async function saveUserEdit() {
  const id = el("editUserId")?.value;

  if (!id) return;

  const result = await api(`/api/users/${id}`, {
    method: "PUT",
    body: JSON.stringify({
      name: el("editUserName")?.value || "",
      username: el("editUsername")?.value || "",
      role: el("editUserRole")?.value || "client",
    }),
  });

  if (!result.success) {
    return alert(result.error || "Userul nu a putut fi actualizat.");
  }

  closeUserEditModal();
  await loadAll();
  alert("User actualizat.");
}

async function deleteUser() {
  const id = el("editUserId")?.value;

  if (!id) return;

  if (currentUser && currentUser.id === id) {
    return alert("Nu poți șterge userul cu care ești logat acum.");
  }

  if (!confirm("Sigur vrei să ștergi acest user?")) return;

  const result = await api(`/api/users/${id}`, {
    method: "DELETE",
  });

  if (!result.success) {
    return alert(result.error || "Userul nu a putut fi șters.");
  }

  closeUserEditModal();
  await loadAll();
  alert("User șters.");
}

async function changeMyPassword(prefix = "") {
  if (!currentUser) return alert("Nu ești logat.");

  const oldPassword = el(`${prefix}OldPassword`)?.value || "";
  const newPassword = el(`${prefix}NewPassword`)?.value || "";
  const confirmPassword = el(`${prefix}ConfirmNewPassword`)?.value || "";

  if (!oldPassword || !newPassword || !confirmPassword) {
    return alert("Completează toate câmpurile.");
  }

  if (newPassword !== confirmPassword) {
    return alert("Parolele noi nu coincid.");
  }

  if (newPassword.length < 6) {
    return alert("Parola nouă trebuie să aibă minim 6 caractere.");
  }

  const result = await api("/api/change-password", {
    method: "POST",
    body: JSON.stringify({
      userId: currentUser.id,
      oldPassword,
      newPassword,
    }),
  });

  if (!result.success) {
    return alert(result.error || "Parola nu a putut fi schimbată.");
  }

  alert("Parola a fost schimbată. Te rugăm să te loghezi din nou.");
  logout();
}

async function resetUserPassword() {
  const userId = el("resetUserSelect")?.value || "";
  const newPassword = el("resetUserPassword")?.value || "";

  if (!userId || !newPassword) {
    return alert("Alege userul și completează parola nouă.");
  }

  if (newPassword.length < 6) {
    return alert("Parola trebuie să aibă minim 6 caractere.");
  }

  const result = await api("/api/admin/reset-password", {
    method: "POST",
    body: JSON.stringify({
      userId,
      newPassword,
    }),
  });

  if (!result.success) {
    return alert(result.error || "Parola nu a putut fi resetată.");
  }

  el("resetUserPassword").value = "";
  alert("Parola userului a fost resetată.");
}

function exportCsv() {
  const header = ["Nume", "Telefon", "Trainer", "Tip", "Grup", "Data", "Ora", "Durata", "Status", "Checkin", "Pret", "Plata", "Waiting"];
  const rows = appointments.map((a) => [a.name, a.phone, a.trainer, a.type, a.groupName, a.date, a.time, a.duration, a.status, a.checkin, a.price, a.paymentAccount, a.waitingList ? "DA" : "NU"]);
  const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(",")).join("\\n");
  downloadFile("programari.csv", csv, "text/csv");
}

function downloadBackup() {
  downloadFile("fitness-backup.json", JSON.stringify({ users, appointments, memberships, payments, debts }, null, 2), "application/json");
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function importBackup(file) {
  const text = await file.text();
  const payload = JSON.parse(text);
  const result = await api("/api/backup/import", { method: "POST", body: JSON.stringify(payload) });
  if (!result.success) return alert("Import eșuat.");
  await loadAll();
  alert("Backup importat.");
}

function toggleTheme() {
  document.body.classList.toggle("light");
  localStorage.setItem("fitnessTheme", document.body.classList.contains("light") ? "light" : "dark");
}


async function registerClientFromLogin() {
  const name = el("registerName")?.value.trim();
  const email = el("registerEmail")?.value.trim();
  const phone = el("registerPhone")?.value.trim();
  const password = el("registerPassword")?.value.trim();

  if (!name || !email || !password) {
    if (el("registerError")) el("registerError").textContent = "Completează nume, email și parolă.";
    return;
  }

  const data = await api("/api/register", {
    method: "POST",
    body: JSON.stringify({
      name,
      email,
      username: email,
      phone,
      password,
      role: "client",
    }),
  });

  if (!data.success) {
    if (el("registerError")) el("registerError").textContent = data.error || "Nu am putut crea contul.";
    return;
  }

  currentUser = data.user;
  localStorage.setItem("fitnessUser", JSON.stringify(currentUser));
  await loadAll();
  showApp();
}

document.addEventListener("DOMContentLoaded", async () => {
  registerServiceWorker();
  setupMobileBottomNavigation();
  updateMobileStatus();
  replaceAlertsWithToasts();
  setDefaultPayrollMonth();
  if (el("cashReportDate")) el("cashReportDate").value = todayIso();
  if (localStorage.getItem("fitnessTheme") === "light") document.body.classList.add("light");

  const saved = localStorage.getItem("fitnessUser");
  if (saved) currentUser = JSON.parse(saved);

  if (el("calendar")) {
    calendar = new FullCalendar.Calendar(el("calendar"), {
      initialView: "timeGridWeek",
      locale: "ro",
      height: "auto",
      editable: true,
      eventClick(info) { openEditModal(info.event.id); },
      async eventDrop(info) {
        await api(`/api/appointments/${info.event.id}`, {
          method: "PUT",
          body: JSON.stringify({
            date: info.event.start.toISOString().slice(0, 10),
            time: info.event.start.toTimeString().slice(0, 5),
          }),
        });
        await loadAll();
      },
      async eventResize(info) {
        const duration = Math.round((info.event.end - info.event.start) / 60000);
        await api(`/api/appointments/${info.event.id}`, { method: "PUT", body: JSON.stringify({ duration }) });
        await loadAll();
      },
    });
    calendar.render();
  }

  await loadAll();
  if (currentUser) showApp();

  setInterval(checkDueNotifications, 30000);

    setInterval(async () => { if (currentUser && currentUser.role === "admin") await loadAll(); }, 5000);
  setInterval(checkAutomaticReminderPopup, 60000);

  el("loginBtn")?.addEventListener("click", login);
  el("registerClientBtn")?.addEventListener("click", registerClientFromLogin);
  el("logoutBtn")?.addEventListener("click", logout);
  el("clientLogoutBtn")?.addEventListener("click", logout);
  el("themeBtn")?.addEventListener("click", toggleTheme);
  el("clientThemeBtn")?.addEventListener("click", toggleTheme);

  el("saveAppointmentBtn")?.addEventListener("click", () => createAppointment(false));
  el("clientBookBtn")?.addEventListener("click", () => createAppointment(true));
  el("saveMembershipBtn")?.addEventListener("click", saveMembership);
  el("savePaymentBtn")?.addEventListener("click", savePayment);
  el("refreshNotificationsBtn")?.addEventListener("click", renderNotifications);
  el("installAppBtn")?.addEventListener("click", installPwaApp);
  el("analyticsPeriod")?.addEventListener("change", renderAnalyticsDashboard);
  el("crmSearch")?.addEventListener("input", renderCrmClients);
  el("saveClientProfileBtn")?.addEventListener("click", saveClientProfile);
  el("saveProgressBtn")?.addEventListener("click", saveClientProgress);
  el("generateBusinessInsightsBtn")?.addEventListener("click", generateBusinessInsights);
  el("createMarketingCampaignBtn")?.addEventListener("click", createMarketingCampaign);
  el("aiEstimateNutritionBtn")?.addEventListener("click", estimateNutrition);
  el("saveNutritionEntryBtn")?.addEventListener("click", () => saveNutritionEntry(false));
  el("clearNutritionBtn")?.addEventListener("click", () => clearNutritionForm(false));
  el("scanBarcodeBtn")?.addEventListener("click", scanBarcodeDemo);
  el("saveBodyEntryBtn")?.addEventListener("click", saveBodyEntry);
  el("clientSaveNutritionBtn")?.addEventListener("click", () => saveNutritionEntry(true));
  el("saveProductBtn")?.addEventListener("click", saveProduct);
  el("clearProductBtn")?.addEventListener("click", clearProductForm);
  el("productSearchInput")?.addEventListener("input", renderProducts);
  el("productCategoryFilter")?.addEventListener("change", renderProducts);
  el("clientProductSearchInput")?.addEventListener("input", renderClientProducts);
  el("clientProductCategoryFilter")?.addEventListener("change", renderClientProducts);
  el("clientCheckoutBtn")?.addEventListener("click", checkoutClientCart);
  el("savePromoBtn")?.addEventListener("click", savePromoCode);
  el("saveVideoWorkoutBtn")?.addEventListener("click", saveVideoWorkout);
  el("clearVideoFormBtn")?.addEventListener("click", clearVideoForm);
  el("videoSearchInput")?.addEventListener("input", renderVideoWorkouts);
  el("videoCategoryFilter")?.addEventListener("change", renderVideoWorkouts);
  el("installPwaBtn")?.addEventListener("click", installPwaApp);
  el("createSocialPostBtn")?.addEventListener("click", createSocialPost);
  el("createChallengeBtn")?.addEventListener("click", createChallenge);
  el("saveBodyScanBtn")?.addEventListener("click", saveBodyScan);
  el("generateBodyAiBtn")?.addEventListener("click", generateBodyAiPreview);
  el("saveBrandingBtn")?.addEventListener("click", saveBranding);
  el("saveOnboardingBtn")?.addEventListener("click", saveOnboarding);
  el("exportFullDataBtn")?.addEventListener("click", exportFullData);
  el("createAutoBackupBtn")?.addEventListener("click", createAutoBackup);
  el("enablePushBtn")?.addEventListener("click", enablePushNotifications);
  el("testNotificationBtn")?.addEventListener("click", sendTestNotification);
  el("schedulePushBtn")?.addEventListener("click", schedulePushReminder);
  el("copyPublicBookingLinkBtn")?.addEventListener("click", copyPublicBookingLink);
  el("runAiAnalysisBtn")?.addEventListener("click", runAiAnalysis);
  el("saveAiMessageBtn")?.addEventListener("click", saveAiMessage);
  el("printAiReportBtn")?.addEventListener("click", printAiReport);
  el("saveWorkoutPlanBtn")?.addEventListener("click", saveWorkoutPlan);
  el("saveMealPlanBtn")?.addEventListener("click", saveMealPlan);
  el("saveExerciseBtn")?.addEventListener("click", saveExercise);
  el("saveProgressBtn")?.addEventListener("click", saveFitnessProgress);
  el("exerciseSearch")?.addEventListener("input", renderExerciseLibrary);
  el("workoutSearch")?.addEventListener("input", renderWorkoutPlans);
  el("mealSearch")?.addEventListener("input", renderMealPlans);
  el("progressClientName")?.addEventListener("input", renderFitnessProgress);
  el("exportWorkoutPlanBtn")?.addEventListener("click", () => printWorkoutPlan());
  el("exportMealPlanBtn")?.addEventListener("click", () => printMealPlan());
  el("savePosSaleBtn")?.addEventListener("click", savePosSale);
  el("printLastReceiptBtn")?.addEventListener("click", printLastReceipt);
  el("loadCashReportBtn")?.addEventListener("click", loadCashReport);
  el("closeCashDayBtn")?.addEventListener("click", closeCashDay);
  el("exportPosCsvBtn")?.addEventListener("click", exportPosCsv);
  el("calculatePayrollBtn")?.addEventListener("click", calculatePayroll);
  el("exportPayrollBtn")?.addEventListener("click", exportPayrollCsv);
  el("payrollMonth")?.addEventListener("change", calculatePayroll);
  el("payrollTrainer")?.addEventListener("change", calculatePayroll);
  el("saveSmartMembershipBtn")?.addEventListener("click", saveSmartMembership);
  el("smartMembershipSearch")?.addEventListener("input", renderSmartMembershipList);
  el("runMembershipAutomationBtn")?.addEventListener("click", runMembershipAutomation);
  el("exportMembershipsBtn")?.addEventListener("click", exportSmartMembershipsCsv);
  el("generateClientQrBtn")?.addEventListener("click", generateSelectedClientQr);
  el("startQrScannerBtn")?.addEventListener("click", startQrScanner);
  el("stopQrScannerBtn")?.addEventListener("click", stopQrScanner);
  el("notificationWindow")?.addEventListener("change", renderNotifications);
  el("saveReminderTemplateBtn")?.addEventListener("click", saveReminderTemplate);
  el("saveDebtBtn")?.addEventListener("click", saveDebt);
  el("paymentSearch")?.addEventListener("input", renderPayments);
  el("paymentMethodFilter")?.addEventListener("change", renderPayments);
  el("createUserBtn")?.addEventListener("click", createUser);
  el("changePasswordBtn")?.addEventListener("click", () => changeMyPassword(""));
  el("clientChangePasswordBtn")?.addEventListener("click", () => changeMyPassword("client"));
  el("resetUserPasswordBtn")?.addEventListener("click", resetUserPassword);
  el("adminUserSearch")?.addEventListener("input", renderAdminUsersTable);
  el("adminRoleFilter")?.addEventListener("change", renderAdminUsersTable);
  el("saveUserEditBtn")?.addEventListener("click", saveUserEdit);
  el("deleteUserBtn")?.addEventListener("click", deleteUser);
  el("closeUserEditBtn")?.addEventListener("click", closeUserEditModal);

  el("exportCsvBtn")?.addEventListener("click", exportCsv);
  el("downloadBackupBtn")?.addEventListener("click", downloadBackup);
  el("importBackupInput")?.addEventListener("change", (e) => e.target.files[0] && importBackup(e.target.files[0]));

  el("searchInput")?.addEventListener("input", renderTodayAppointments);
  el("updateAppointmentBtn")?.addEventListener("click", updateAppointment);
  el("deleteAppointmentBtn")?.addEventListener("click", deleteAppointment);
  el("closeModalBtn")?.addEventListener("click", closeEditModal);

  if (el("date")) el("date").value = todayIso();
  if (el("clientDate")) el("clientDate").value = todayIso();
  if (el("paymentDate")) el("paymentDate").value = todayIso();
  if (el("progressDate")) el("progressDate").value = todayIso();
  if (el("defaultReminderMessage")) el("defaultReminderMessage").value = getReminderTemplate();

  el("type")?.addEventListener("change", () => el("groupName")?.classList.toggle("hidden", el("type").value !== "group"));
  el("clientType")?.addEventListener("change", () => el("clientGroupName")?.classList.toggle("hidden", el("clientType").value !== "group"));
  el("editType")?.addEventListener("change", () => el("editGroupName")?.classList.toggle("hidden", el("editType").value !== "group"));
});


let deferredPwaPrompt = null;

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    updateMobileStatus("Service Worker nu este suportat în acest browser.");
    return;
  }

  navigator.serviceWorker.register("/sw.js")
    .then(() => updateMobileStatus("PWA activă. Aplicația poate funcționa parțial offline."))
    .catch((e) => updateMobileStatus("Service Worker error: " + e.message));
}

function updateMobileStatus(extra = "") {
  const box = el("mobileAppStatus");
  if (!box) return;

  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  const notificationStatus = "Notification" in window ? Notification.permission : "nesuportat";

  box.innerHTML = `
    <div class="mobile-status-row"><b>PWA instalată:</b><span>${standalone ? "Da" : "Nu"}</span></div>
    <div class="mobile-status-row"><b>Notificări:</b><span>${notificationStatus}</span></div>
    <div class="mobile-status-row"><b>Offline:</b><span>${navigator.onLine ? "Online" : "Offline"}</span></div>
    ${extra ? `<p>${esc(extra)}</p>` : ""}
  `;
}

async function installPwaApp() {
  if (!deferredPwaPrompt) {
    alert("Dacă folosești Chrome, apasă meniul browserului și alege „Install app” / „Add to Home Screen”.");
    return;
  }

  deferredPwaPrompt.prompt();
  await deferredPwaPrompt.userChoice;
  deferredPwaPrompt = null;
  updateMobileStatus("Instalarea a fost pornită.");
}

async function enablePushNotifications() {
  if (!("Notification" in window)) {
    alert("Browserul nu suportă notificări.");
    return;
  }

  const permission = await Notification.requestPermission();

  if (permission !== "granted") {
    updateMobileStatus("Notificările nu au fost acceptate.");
    return;
  }

  let subscription = null;

  try {
    const reg = await navigator.serviceWorker.ready;
    subscription = await reg.pushManager.getSubscription();
  } catch {
    subscription = { localOnly: true };
  }

  await api("/api/mobile/subscribe", {
    method: "POST",
    body: JSON.stringify({
      userId: currentUser?.id || "",
      role: currentUser?.role || "",
      subscription,
    }),
  });

  updateMobileStatus("Notificările au fost activate.");
  alert("Notificările sunt active.");
}

function showLocalNotification(title, body, url = "/") {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    alert(body);
    return;
  }

  navigator.serviceWorker.ready.then((reg) => {
    reg.showNotification(title, {
      body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url },
    });
  });
}

async function sendTestNotification() {
  if (Notification.permission !== "granted") {
    await enablePushNotifications();
  }

  showLocalNotification(
    "Fitness Scheduler",
    "Notificare test: aplicația mobilă este activă.",
    "/"
  );
}

async function schedulePushReminder() {
  const clientName = el("pushClientName")?.value || "";
  const message = el("pushMessageText")?.value || "Nu uita de antrenamentul programat.";
  const delayMinutes = Number(el("pushDelayMinutes")?.value || 10);

  const result = await api("/api/mobile/schedule-notification", {
    method: "POST",
    body: JSON.stringify({
      clientName,
      message,
      delayMinutes,
    }),
  });

  if (!result.success) {
    alert(result.error || "Reminderul nu a putut fi programat.");
    return;
  }

  alert("Reminder programat.");
  await renderScheduledPushList();
}

async function renderScheduledPushList() {
  const box = el("scheduledPushList");
  if (!box) return;

  const result = await api("/api/mobile/status");

  if (!result.success) {
    box.innerHTML = `<p class="empty-text">Nu pot încărca reminderele.</p>`;
    return;
  }

  const rows = result.scheduled || [];

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există remindere programate.</p>`;
    return;
  }

  box.innerHTML = rows.map((r) => `
    <div class="scheduled-push-row">
      <b>${esc(r.clientName || "Client")}</b>
      <p>${esc(r.message || "")}</p>
      <small>${esc(r.sendAt || "")} • ${esc(r.status || "")}</small>
    </div>
  `).join("");
}

async function checkDueNotifications() {
  if (!currentUser) return;

  const result = await api("/api/mobile/due-notifications");

  if (!result.success) return;

  (result.notifications || []).forEach((n) => {
    showLocalNotification(
      "Reminder fitness",
      n.message || "Ai un reminder programat.",
      "/"
    );
  });

  if ((result.notifications || []).length) {
    await renderScheduledPushList();
  }
}

function setupMobileBottomNavigation() {
  document.querySelectorAll(".mobile-bottom-nav button, [data-scroll-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-scroll-target");
      const section = target ? el(target) : null;

      if (section) {
        section.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }
    });
  });
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredPwaPrompt = event;
  updateMobileStatus("Aplicația poate fi instalată.");
});

window.addEventListener("online", () => updateMobileStatus("Ai revenit online."));
window.addEventListener("offline", () => updateMobileStatus("Ești offline. Unele date pot fi indisponibile."));


let videoWorkouts = [];

function getEmbedUrl(url) {
  const value = String(url || "").trim();

  if (value.includes("youtube.com/watch?v=")) {
    return value.replace("watch?v=", "embed/");
  }

  if (value.includes("youtu.be/")) {
    return "https://www.youtube.com/embed/" + value.split("youtu.be/")[1].split("?")[0];
  }

  if (value.includes("vimeo.com/")) {
    return "https://player.vimeo.com/video/" + value.split("vimeo.com/")[1].split("?")[0];
  }

  return value;
}

async function loadVideoWorkouts() {
  try {
    videoWorkouts = await api("/api/video-workouts");
    renderVideoWorkouts();
    renderClientVideoWorkouts();
  } catch (e) {
    console.error(e);
  }
}

async function saveVideoWorkout() {
  const result = await api("/api/video-workouts", {
    method: "POST",
    body: JSON.stringify({
      title: el("videoTitle")?.value || "",
      category: el("videoCategory")?.value || "workout",
      level: el("videoLevel")?.value || "incepator",
      url: el("videoUrl")?.value || "",
      description: el("videoDescription")?.value || "",
      clientName: el("videoClientName")?.value || "",
    }),
  });

  if (!result.success) {
    alert(result.error || "Video-ul nu a putut fi salvat.");
    return;
  }

  clearVideoForm();
  await loadVideoWorkouts();
  alert("Video salvat.");
}

function clearVideoForm() {
  ["videoTitle", "videoUrl", "videoDescription", "videoClientName"].forEach((id) => {
    if (el(id)) el(id).value = "";
  });
  if (el("videoCategory")) el("videoCategory").value = "workout";
  if (el("videoLevel")) el("videoLevel").value = "incepator";
}

function renderVideoWorkouts() {
  const box = el("videoWorkoutList");
  if (!box) return;

  const search = (el("videoSearchInput")?.value || "").toLowerCase();
  const category = el("videoCategoryFilter")?.value || "all";

  let rows = [...videoWorkouts];

  if (search) {
    rows = rows.filter((v) =>
      `${v.title || ""} ${v.description || ""} ${v.clientName || ""}`.toLowerCase().includes(search)
    );
  }

  if (category !== "all") {
    rows = rows.filter((v) => v.category === category);
  }

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există video-uri salvate.</p>`;
    return;
  }

  box.innerHTML = rows.map((v) => `
    <div class="video-card">
      <div class="video-frame">
        <iframe src="${esc(getEmbedUrl(v.url))}" loading="lazy" allowfullscreen></iframe>
      </div>

      <div class="video-card-content">
        <h3>${esc(v.title)}</h3>
        <p>${esc(v.description || "")}</p>
        <div class="video-tags">
          <span>${esc(v.category || "workout")}</span>
          <span>${esc(v.level || "incepator")}</span>
          ${v.clientName ? `<span>Client: ${esc(v.clientName)}</span>` : `<span>Toți clienții</span>`}
          <span>Vizualizări: ${Number(v.views || 0)}</span>
        </div>

        <div class="fitness-actions">
          <button type="button" onclick="openVideoWorkout('${esc(v.id)}', '${esc(v.url)}')">Deschide</button>
          <button type="button" class="danger" onclick="deleteVideoWorkout('${esc(v.id)}')">Șterge</button>
        </div>
      </div>
    </div>
  `).join("");
}

function renderClientVideoWorkouts() {
  const box = el("clientVideoWorkoutList");
  if (!box || !currentUser) return;

  const clientName = String(currentUser.name || "").toLowerCase();

  const rows = videoWorkouts.filter((v) =>
    !v.clientName || String(v.clientName || "").toLowerCase() === clientName
  );

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu ai video-uri asignate încă.</p>`;
    return;
  }

  box.innerHTML = rows.map((v) => `
    <div class="video-card client-video">
      <div class="video-frame">
        <iframe src="${esc(getEmbedUrl(v.url))}" loading="lazy" allowfullscreen></iframe>
      </div>
      <div class="video-card-content">
        <h3>${esc(v.title)}</h3>
        <p>${esc(v.description || "")}</p>
        <button type="button" onclick="openVideoWorkout('${esc(v.id)}', '${esc(v.url)}')">Încep video</button>
      </div>
    </div>
  `).join("");
}

async function openVideoWorkout(id, url) {
  await api(`/api/video-workouts/${id}/view`, { method: "PUT" });
  window.open(url, "_blank");
  await loadVideoWorkouts();
}

async function deleteVideoWorkout(id) {
  if (!confirm("Ștergi acest video?")) return;

  await api(`/api/video-workouts/${id}`, { method: "DELETE" });
  await loadVideoWorkouts();
}


let storeProducts = [];
let storeOrders = [];
let promoCodes = [];
let clientCart = [];

async function loadStoreData() {
  try {
    storeProducts = await api("/api/store/products");
    storeOrders = await api("/api/store/orders");
    promoCodes = await api("/api/store/promos");

    renderProducts();
    renderClientProducts();
    renderStoreOrders();
    renderPromoCodes();
    renderStoreAnalytics();
    renderClientCart();
  } catch (e) {
    console.error(e);
  }
}

async function saveProduct() {
  const result = await api("/api/store/products", {
    method: "POST",
    body: JSON.stringify({
      name: el("productName")?.value || "",
      category: el("productCategory")?.value || "protein",
      price: Number(el("productPrice")?.value || 0),
      stock: Number(el("productStock")?.value || 0),
      image: el("productImage")?.value || "",
      description: el("productDescription")?.value || "",
    }),
  });

  if (!result.success) {
    alert(result.error || "Produsul nu a putut fi salvat.");
    return;
  }

  clearProductForm();
  await loadStoreData();
  alert("Produs salvat.");
}

function clearProductForm() {
  ["productName", "productPrice", "productStock", "productImage", "productDescription"].forEach((id) => {
    if (el(id)) el(id).value = "";
  });
}

function filteredProducts(client = false) {
  const search = (el(client ? "clientProductSearchInput" : "productSearchInput")?.value || "").toLowerCase();
  const category = el(client ? "clientProductCategoryFilter" : "productCategoryFilter")?.value || "all";

  return storeProducts.filter((p) => {
    const matchesSearch = !search || `${p.name || ""} ${p.description || ""}`.toLowerCase().includes(search);
    const matchesCategory = category === "all" || p.category === category;
    return matchesSearch && matchesCategory;
  });
}

function productImageHtml(p) {
  if (p.image) return `<img src="${esc(p.image)}" alt="${esc(p.name)}" />`;
  return `<div class="product-placeholder">💪</div>`;
}

function renderProducts() {
  const box = el("productsList");
  if (!box) return;

  const rows = filteredProducts(false);

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există produse.</p>`;
    return;
  }

  box.innerHTML = rows.map((p) => `
    <div class="product-card">
      <div class="product-image">${productImageHtml(p)}</div>
      <div>
        <h3>${esc(p.name)}</h3>
        <p>${esc(p.description || "")}</p>
        <div class="video-tags">
          <span>${esc(p.category)}</span>
          <span>${Number(p.price || 0)} lei</span>
          <span>Stoc: ${Number(p.stock || 0)}</span>
        </div>
        <button type="button" class="danger" onclick="deleteProduct('${esc(p.id)}')">Șterge</button>
      </div>
    </div>
  `).join("");
}

function renderClientProducts() {
  const box = el("clientProductsList");
  if (!box) return;

  const rows = filteredProducts(true);

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există produse disponibile.</p>`;
    return;
  }

  box.innerHTML = rows.map((p) => `
    <div class="product-card">
      <div class="product-image">${productImageHtml(p)}</div>
      <div>
        <h3>${esc(p.name)}</h3>
        <p>${esc(p.description || "")}</p>
        <div class="video-tags">
          <span>${Number(p.price || 0)} lei</span>
          <span>Stoc: ${Number(p.stock || 0)}</span>
        </div>
        <button type="button" ${Number(p.stock || 0) <= 0 ? "disabled" : ""} onclick="addToCart('${esc(p.id)}')">Adaugă în coș</button>
      </div>
    </div>
  `).join("");
}

async function deleteProduct(id) {
  if (!confirm("Ștergi produsul?")) return;
  await api(`/api/store/products/${id}`, { method: "DELETE" });
  await loadStoreData();
}

function addToCart(productId) {
  const existing = clientCart.find((i) => i.productId === productId);
  if (existing) existing.qty += 1;
  else clientCart.push({ productId, qty: 1 });
  renderClientCart();
}

function removeFromCart(productId) {
  clientCart = clientCart.filter((i) => i.productId !== productId);
  renderClientCart();
}

function renderClientCart() {
  const box = el("clientCartList");
  if (!box) return;

  if (!clientCart.length) {
    box.innerHTML = `<p class="empty-text">Coșul este gol.</p>`;
    return;
  }

  let total = 0;

  box.innerHTML = clientCart.map((item) => {
    const p = storeProducts.find((x) => x.id === item.productId);
    if (!p) return "";
    total += Number(p.price || 0) * Number(item.qty || 1);

    return `
      <div class="cart-row">
        <b>${esc(p.name)}</b>
        <span>${item.qty} x ${Number(p.price || 0)} lei</span>
        <button type="button" class="danger" onclick="removeFromCart('${esc(item.productId)}')">X</button>
      </div>
    `;
  }).join("") + `<div class="cart-total">Total estimat: ${total.toFixed(2)} lei</div>`;
}

async function checkoutClientCart() {
  if (!currentUser) {
    alert("Trebuie să fii logat ca să comanzi.");
    return;
  }

  const result = await api("/api/store/orders", {
    method: "POST",
    body: JSON.stringify({
      clientName: currentUser.name,
      clientPhone: currentUser.phone || "",
      items: clientCart,
      promoCode: el("clientPromoCode")?.value || "",
    }),
  });

  if (!result.success) {
    alert(result.error || "Comanda nu a putut fi trimisă.");
    return;
  }

  clientCart = [];
  await loadStoreData();
  alert("Comanda a fost trimisă.");
}

async function savePromoCode() {
  const result = await api("/api/store/promos", {
    method: "POST",
    body: JSON.stringify({
      code: el("promoCodeName")?.value || "",
      discount: Number(el("promoDiscount")?.value || 0),
    }),
  });

  if (!result.success) {
    alert(result.error || "Codul promo nu a putut fi salvat.");
    return;
  }

  el("promoCodeName").value = "";
  el("promoDiscount").value = "";
  await loadStoreData();
}

function renderPromoCodes() {
  const box = el("promoCodesList");
  if (!box) return;

  if (!promoCodes.length) {
    box.innerHTML = `<p class="empty-text">Nu există coduri promo.</p>`;
    return;
  }

  box.innerHTML = promoCodes.map((p) => `
    <div class="cart-row">
      <b>${esc(p.code)}</b>
      <span>${Number(p.discount || 0)}%</span>
    </div>
  `).join("");
}

function renderStoreOrders() {
  const box = el("storeOrdersList");
  if (!box) return;

  if (!storeOrders.length) {
    box.innerHTML = `<p class="empty-text">Nu există comenzi.</p>`;
    return;
  }

  box.innerHTML = storeOrders.map((o) => `
    <div class="order-card">
      <h3>${esc(o.clientName || "Client")}</h3>
      <p>Total: <b>${Number(o.total || 0).toFixed(2)} lei</b> • Status: ${esc(o.status)}</p>
      <p>Cod promo: ${esc(o.promoCode || "-")} • Discount: ${Number(o.discount || 0)}%</p>
      <div class="fitness-actions">
        <button type="button" onclick="updateStoreOrderStatus('${esc(o.id)}','paid')">Plătită</button>
        <button type="button" onclick="updateStoreOrderStatus('${esc(o.id)}','delivered')">Livrată</button>
        <button type="button" class="danger" onclick="updateStoreOrderStatus('${esc(o.id)}','cancelled')">Anulată</button>
      </div>
    </div>
  `).join("");
}

async function updateStoreOrderStatus(id, status) {
  await api(`/api/store/orders/${id}/status`, {
    method: "PUT",
    body: JSON.stringify({ status }),
  });
  await loadStoreData();
}

function renderStoreAnalytics() {
  const revenueBox = el("storeRevenueBox");
  const lowStockBox = el("lowStockBox");

  const revenue = storeOrders
    .filter((o) => o.status !== "cancelled")
    .reduce((sum, o) => sum + Number(o.total || 0), 0);

  if (revenueBox) revenueBox.textContent = `${revenue.toFixed(2)} lei`;

  if (lowStockBox) {
    const low = storeProducts.filter((p) => Number(p.stock || 0) <= 3);
    lowStockBox.innerHTML = low.length
      ? low.map((p) => `<p>⚠️ ${esc(p.name)} — stoc ${Number(p.stock || 0)}</p>`).join("")
      : `<p class="empty-text">Stocurile sunt ok.</p>`;
  }
}


let nutritionEntries = [];
let bodyEntries = [];

async function loadNutritionData() {
  try {
    nutritionEntries = await api("/api/nutrition/entries");
    bodyEntries = await api("/api/body/entries");

    renderNutritionDashboard();
    renderNutritionEntries();
    renderBodyEntries();
    renderClientNutrition();
  } catch (e) {
    console.error(e);
  }
}

async function estimateNutrition() {
  const result = await api("/api/nutrition/estimate", {
    method: "POST",
    body: JSON.stringify({
      foodName: el("nutritionFoodName")?.value || "",
    }),
  });

  if (!result.success) {
    alert(result.error || "Nu am putut estima.");
    return;
  }

  const e = result.estimate;

  if (el("nutritionCalories")) el("nutritionCalories").value = e.calories;
  if (el("nutritionProtein")) el("nutritionProtein").value = e.protein;
  if (el("nutritionCarbs")) el("nutritionCarbs").value = e.carbs;
  if (el("nutritionFat")) el("nutritionFat").value = e.fat;

  alert(`${e.note} Scor masă: ${e.score}/100`);
}

function nutritionFormData(clientMode = false) {
  const prefix = clientMode ? "clientNutrition" : "nutrition";

  return {
    clientName: clientMode ? (currentUser?.name || "") : (el("nutritionClientName")?.value || ""),
    foodName: el(`${prefix}FoodName`)?.value || "",
    barcode: el(`${prefix}Barcode`)?.value || "",
    calories: Number(el(`${prefix}Calories`)?.value || 0),
    protein: Number(el(`${prefix}Protein`)?.value || 0),
    carbs: Number(el(`${prefix}Carbs`)?.value || 0),
    fat: Number(el(`${prefix}Fat`)?.value || 0),
    mealType: el(`${prefix}MealType`)?.value || "snack",
    date: clientMode ? todayIso() : (el("nutritionDate")?.value || todayIso()),
  };
}

async function saveNutritionEntry(clientMode = false) {
  const result = await api("/api/nutrition/entries", {
    method: "POST",
    body: JSON.stringify(nutritionFormData(clientMode)),
  });

  if (!result.success) {
    alert(result.error || "Masa nu a putut fi salvată.");
    return;
  }

  clearNutritionForm(clientMode);
  await loadNutritionData();
  alert("Masa a fost salvată.");
}

function clearNutritionForm(clientMode = false) {
  const ids = clientMode
    ? ["clientNutritionFoodName", "clientNutritionBarcode", "clientNutritionCalories", "clientNutritionProtein", "clientNutritionCarbs", "clientNutritionFat"]
    : ["nutritionClientName", "nutritionFoodName", "nutritionBarcode", "nutritionCalories", "nutritionProtein", "nutritionCarbs", "nutritionFat"];

  ids.forEach((id) => {
    if (el(id)) el(id).value = "";
  });
}

function scanBarcodeDemo() {
  const code = prompt("Introdu codul de bare scanat:");
  if (!code) return;
  if (el("nutritionBarcode")) el("nutritionBarcode").value = code;

  const product = storeProducts.find((p) => String(p.id) === code || String(p.barcode || "") === code || String(p.name || "").toLowerCase().includes(code.toLowerCase()));

  if (product) {
    el("nutritionFoodName").value = product.name;
    el("nutritionCalories").value = Math.round(Number(product.price || 0) * 10);
  }
}

function nutritionStatsFor(clientName = "") {
  const today = todayIso();
  const rows = nutritionEntries.filter((e) => {
    const clientOk = !clientName || String(e.clientName || "").toLowerCase() === String(clientName).toLowerCase();
    return clientOk && e.date === today;
  });

  return rows.reduce((acc, e) => {
    acc.calories += Number(e.calories || 0);
    acc.protein += Number(e.protein || 0);
    acc.carbs += Number(e.carbs || 0);
    acc.fat += Number(e.fat || 0);
    acc.score += Number(e.score || 0);
    acc.count += 1;
    return acc;
  }, { calories: 0, protein: 0, carbs: 0, fat: 0, score: 0, count: 0 });
}

function nutritionDashboardHtml(stats) {
  const avgScore = stats.count ? Math.round(stats.score / stats.count) : 0;

  return `
    <div class="nutrition-stats">
      <div><b>${Math.round(stats.calories)}</b><span>kcal azi</span></div>
      <div><b>${Math.round(stats.protein)}g</b><span>proteine</span></div>
      <div><b>${Math.round(stats.carbs)}g</b><span>carbo</span></div>
      <div><b>${Math.round(stats.fat)}g</b><span>grăsimi</span></div>
      <div><b>${avgScore}/100</b><span>scor</span></div>
    </div>
  `;
}

function renderNutritionDashboard() {
  const box = el("nutritionDashboard");
  if (!box) return;

  box.innerHTML = nutritionDashboardHtml(nutritionStatsFor());
}

function renderNutritionEntries() {
  const box = el("nutritionEntriesList");
  if (!box) return;

  if (!nutritionEntries.length) {
    box.innerHTML = `<p class="empty-text">Nu există mese salvate.</p>`;
    return;
  }

  box.innerHTML = nutritionEntries.slice(0, 50).map((e) => `
    <div class="nutrition-entry-card">
      <h3>${esc(e.foodName)} <span>${Number(e.score || 0)}/100</span></h3>
      <p>${esc(e.clientName)} • ${esc(e.mealType)} • ${esc(e.date)}</p>
      <div class="video-tags">
        <span>${Number(e.calories || 0)} kcal</span>
        <span>P ${Number(e.protein || 0)}g</span>
        <span>C ${Number(e.carbs || 0)}g</span>
        <span>F ${Number(e.fat || 0)}g</span>
      </div>
      <button type="button" class="danger" onclick="deleteNutritionEntry('${esc(e.id)}')">Șterge</button>
    </div>
  `).join("");
}

async function deleteNutritionEntry(id) {
  if (!confirm("Ștergi masa?")) return;
  await api(`/api/nutrition/entries/${id}`, { method: "DELETE" });
  await loadNutritionData();
}

async function saveBodyEntry() {
  const result = await api("/api/body/entries", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("bodyClientName")?.value || "",
      weight: Number(el("bodyWeight")?.value || 0),
      bodyFat: Number(el("bodyFat")?.value || 0),
      water: Number(el("bodyWater")?.value || 0),
      date: el("bodyDate")?.value || todayIso(),
    }),
  });

  if (!result.success) {
    alert(result.error || "Progresul nu a putut fi salvat.");
    return;
  }

  ["bodyClientName", "bodyWeight", "bodyFat", "bodyWater"].forEach((id) => {
    if (el(id)) el(id).value = "";
  });

  await loadNutritionData();
}

function renderBodyEntries() {
  const box = el("bodyTrackerList");
  if (!box) return;

  if (!bodyEntries.length) {
    box.innerHTML = `<p class="empty-text">Nu există progres salvat.</p>`;
    return;
  }

  box.innerHTML = bodyEntries.slice(0, 40).map((e) => `
    <div class="body-entry-row">
      <b>${esc(e.clientName)}</b>
      <span>${esc(e.date)}</span>
      <span>${Number(e.weight || 0)} kg</span>
      <span>${Number(e.bodyFat || 0)}% BF</span>
      <span>${Number(e.water || 0)} L apă</span>
    </div>
  `).join("");
}

function renderClientNutrition() {
  const dash = el("clientNutritionDashboard");
  const list = el("clientNutritionEntriesList");

  if (!currentUser) return;

  const name = currentUser.name || "";

  if (dash) {
    dash.innerHTML = nutritionDashboardHtml(nutritionStatsFor(name));
  }

  if (list) {
    const rows = nutritionEntries.filter((e) => String(e.clientName || "").toLowerCase() === String(name).toLowerCase());

    list.innerHTML = rows.length
      ? rows.slice(0, 30).map((e) => `
        <div class="nutrition-entry-card">
          <h3>${esc(e.foodName)} <span>${Number(e.score || 0)}/100</span></h3>
          <p>${esc(e.mealType)} • ${esc(e.date)}</p>
          <div class="video-tags">
            <span>${Number(e.calories || 0)} kcal</span>
            <span>P ${Number(e.protein || 0)}g</span>
            <span>C ${Number(e.carbs || 0)}g</span>
            <span>F ${Number(e.fat || 0)}g</span>
          </div>
        </div>
      `).join("")
      : `<p class="empty-text">Nu ai mese salvate.</p>`;
  }
}


let businessInsights = null;
let marketingCampaigns = [];

async function loadBusinessAutomation() {
  try {
    const data = await api("/api/business/insights");
    if (data.success) businessInsights = data;

    marketingCampaigns = await api("/api/business/campaigns");

    renderBusinessInsights();
    renderRevenueForecast();
    renderChurnRisk();
    renderMarketingCampaigns();
    renderSmartRecommendations();
    renderPeakHours();
  } catch (e) {
    console.error(e);
  }
}

async function generateBusinessInsights() {
  await loadBusinessAutomation();
  alert("AI Insights generate.");
}

async function createMarketingCampaign() {
  const result = await api("/api/business/campaigns/auto", {
    method: "POST",
    body: JSON.stringify({})
  });

  if (!result.success) {
    alert(result.error || "Campania nu a putut fi creată.");
    return;
  }

  await loadBusinessAutomation();
  alert("Campanie automată creată.");
}

function renderBusinessInsights() {
  const box = el("businessInsightsBox");
  if (!box || !businessInsights) return;

  const s = businessInsights.summary || {};
  const insights = businessInsights.insights || [];

  box.innerHTML = `
    <div class="ai-kpi-grid">
      <div><b>${Number(s.clients || 0)}</b><span>clienți</span></div>
      <div><b>${Number(s.appointments30Days || 0)}</b><span>programări 30 zile</span></div>
      <div><b>${Number(s.cancelled30Days || 0)}</b><span>anulări/absențe</span></div>
      <div><b>${Number(s.totalRevenue || 0).toFixed(0)} lei</b><span>venit total</span></div>
    </div>

    <div class="ai-insights-list">
      ${insights.map(i => `<p>🤖 ${esc(i)}</p>`).join("")}
    </div>
  `;
}

function renderRevenueForecast() {
  const box = el("revenueForecastBox");
  if (!box || !businessInsights) return;

  const f = businessInsights.forecast || {};

  box.innerHTML = `
    <div class="forecast-card">
      <h3>${Number(f.nextMonthOptimistic || 0).toFixed(2)} lei</h3>
      <p>Forecast optimist luna următoare</p>
    </div>

    <div class="forecast-card secondary">
      <h3>${Number(f.nextMonthConservative || 0).toFixed(2)} lei</h3>
      <p>Forecast conservator</p>
    </div>
  `;
}

function renderChurnRisk() {
  const box = el("churnRiskBox");
  if (!box || !businessInsights) return;

  const rows = businessInsights.churnRisk || [];

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există clienți cu risc mare.</p>`;
    return;
  }

  box.innerHTML = rows.map(c => `
    <div class="risk-client-row">
      <div>
        <b>${esc(c.name)}</b>
        <p>Ultima programare: ${esc(c.lastDate || "-")} • ${Number(c.daysInactive || 0)} zile inactive</p>
      </div>
      <span>${Number(c.risk || 0)}%</span>
    </div>
  `).join("");
}

function renderMarketingCampaigns() {
  const box = el("marketingCampaignsBox");
  if (!box) return;

  if (!marketingCampaigns.length) {
    box.innerHTML = `<p class="empty-text">Nu există campanii create.</p>`;
    return;
  }

  box.innerHTML = marketingCampaigns.map(c => `
    <div class="campaign-card">
      <h3>${esc(c.title)}</h3>
      <p>${esc(c.target)}</p>
      <p>${esc(c.message)}</p>
      <div class="video-tags">
        <span>${esc(c.type)}</span>
        <span>${esc(c.status)}</span>
      </div>
    </div>
  `).join("");
}

function renderSmartRecommendations() {
  const box = el("smartRecommendationsBox");
  if (!box || !businessInsights) return;

  const rows = businessInsights.recommendations || [];

  box.innerHTML = rows.map(r => `
    <div class="recommendation-row">💡 ${esc(r)}</div>
  `).join("");
}

function renderPeakHours() {
  const box = el("peakHoursBox");
  if (!box || !businessInsights) return;

  const rows = businessInsights.peakHours || [];

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există suficiente date.</p>`;
    return;
  }

  box.innerHTML = rows.map(h => `
    <div class="peak-hour-row">
      <b>${esc(h.hour)}</b>
      <span>${Number(h.count || 0)} programări</span>
    </div>
  `).join("");
}


let mobileStatus = null;
let offlineQueue = JSON.parse(localStorage.getItem("offlineQueue") || "[]");

async function loadMobileExperience() {
  try {
    const data = await api("/api/mobile/status");
    if (data.success) mobileStatus = data;

    renderMobileStatus();
    renderMobileDashboard();
    renderOfflineSync();
    renderPushHistory();

    registerPwaServiceWorker();
  } catch (e) {
    console.error(e);
    renderOfflineSync(true);
  }
}

async function registerPwaServiceWorker() {
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("/sw.js");
    } catch (e) {
      console.warn("Service worker nereușit", e);
    }
  }
}

async function enablePushNotifications() {
  if (!("Notification" in window)) {
    alert("Browserul nu suportă notificări.");
    return;
  }

  const permission = await Notification.requestPermission();

  if (permission === "granted") {
    new Notification("Fitness Scheduler", {
      body: "Notificările au fost activate.",
      icon: "/icon-192.png"
    });
  }

  await logMobileEvent("push_permission", { permission });
  await loadMobileExperience();
}

async function sendPushDemo() {
  const title = el("pushTitle")?.value || "Fitness Scheduler";
  const message = el("pushMessage")?.value || "Ai o notificare nouă.";
  const target = el("pushTarget")?.value || "all";

  const result = await api("/api/mobile/push-demo", {
    method: "POST",
    body: JSON.stringify({ title, message, target })
  });

  if (!result.success) {
    alert(result.error || "Notificarea nu a putut fi salvată.");
    return;
  }

  if ("Notification" in window && Notification.permission === "granted") {
    new Notification(title, { body: message });
  }

  await loadMobileExperience();
  alert("Notificare demo trimisă/salvată.");
}

async function logMobileEvent(type, payload = {}) {
  try {
    await api("/api/mobile/event", {
      method: "POST",
      body: JSON.stringify({ type, payload })
    });
  } catch (e) {
    offlineQueue.push({ type, payload, createdAt: new Date().toISOString() });
    localStorage.setItem("offlineQueue", JSON.stringify(offlineQueue));
  }
}

async function syncOfflineQueue() {
  const queue = [...offlineQueue];

  for (const item of queue) {
    await api("/api/mobile/event", {
      method: "POST",
      body: JSON.stringify(item)
    });
  }

  offlineQueue = [];
  localStorage.setItem("offlineQueue", JSON.stringify(offlineQueue));
  renderOfflineSync();
  alert("Offline queue sincronizată.");
}

function renderMobileStatus() {
  const box = el("mobileStatusBox");
  if (!box || !mobileStatus) return;

  box.innerHTML = `
    <div class="mobile-status-grid">
      <div><b>Online</b><span>${mobileStatus.online ? "Da" : "Nu"}</span></div>
      <div><b>PWA</b><span>${mobileStatus.pwaReady ? "Activ" : "Inactiv"}</span></div>
      <div><b>Useri</b><span>${Number(mobileStatus.totalUsers || 0)}</span></div>
      <div><b>Azi</b><span>${Number(mobileStatus.todayAppointments || 0)} programări</span></div>
    </div>
  `;
}

function renderMobileDashboard() {
  const box = el("mobileDashboardBox");
  if (!box) return;

  const today = appointments.filter(a => a.date === todayIso());
  const pending = today.filter(a => String(a.status || "") === "pending");
  const done = today.filter(a => ["done", "checked_in", "confirmed"].includes(String(a.status || "")));

  box.innerHTML = `
    <div class="phone-preview">
      <div class="phone-notch"></div>
      <h3>Dashboard mobil</h3>
      <div class="mobile-mini-card">📅 Azi: <b>${today.length}</b> programări</div>
      <div class="mobile-mini-card">⏳ Pending: <b>${pending.length}</b></div>
      <div class="mobile-mini-card">✅ Confirmate: <b>${done.length}</b></div>
      <div class="mobile-mini-card">🤖 AI: <b>Activ</b></div>
    </div>
  `;
}

function renderOfflineSync(errorMode = false) {
  const box = el("offlineSyncBox");
  if (!box) return;

  box.innerHTML = `
    <div class="offline-box ${errorMode ? "offline" : ""}">
      <h3>${navigator.onLine ? "Conectat" : "Offline"}</h3>
      <p>Evenimente în așteptare: <b>${offlineQueue.length}</b></p>
      <p>${errorMode ? "Serverul nu a răspuns. Datele se pot pune în queue." : "Sincronizarea este pregătită."}</p>
    </div>
  `;
}

function renderPushHistory() {
  const box = el("pushHistoryBox");
  if (!box || !mobileStatus) return;

  const rows = mobileStatus.notifications || [];

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există notificări.</p>`;
    return;
  }

  box.innerHTML = rows.map(n => `
    <div class="push-row">
      <b>${esc(n.title)}</b>
      <p>${esc(n.message)}</p>
      <span>${esc(n.target)} • ${esc(n.createdAt || "")}</span>
    </div>
  `).join("");
}

function mobileQuickBooking() {
  const target = el("name") || el("clientName");
  if (target) {
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.focus();
  }
}

function mobileQuickCheckin() {
  const target = el("todayAppointments");
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
}

function mobileQuickQr() {
  const target = el("qr-checkin") || el("qrCheckinBox") || el("todayAppointments");
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
}


let saasStatus=null;let auditLogs=[];
async function loadSaasCommercial(){try{const data=await api("/api/saas/status");if(data.success){saasStatus=data;applyBranding(data.branding||{})}auditLogs=await api("/api/saas/audit");renderLicenseStatus();renderBillingDashboard();renderAuditLogs();renderUsageAnalytics()}catch(e){console.error(e)}}
function applyBranding(b){if(b.gymName){document.title=b.gymName}if(b.primaryColor)document.documentElement.style.setProperty("--saas-primary",b.primaryColor);if(b.accentColor)document.documentElement.style.setProperty("--saas-accent",b.accentColor)}
async function selectSaasPlan(plan){const r=await api("/api/saas/plan",{method:"POST",body:JSON.stringify({plan})});if(!r.success){alert(r.error||"Planul nu a putut fi schimbat.");return}await loadSaasCommercial();alert(`Plan activat: ${plan}`)}
async function saveBranding(){const r=await api("/api/saas/branding",{method:"POST",body:JSON.stringify({gymName:el("brandGymName")?.value||"",logoUrl:el("brandLogoUrl")?.value||"",primaryColor:el("brandPrimaryColor")?.value||"#bef264",accentColor:el("brandAccentColor")?.value||"#22c55e"})});if(!r.success){alert(r.error||"Brandingul nu a putut fi salvat.");return}await loadSaasCommercial();alert("Branding salvat.")}
async function saveOnboarding(){const r=await api("/api/saas/onboarding",{method:"POST",body:JSON.stringify({gymName:el("onboardingGymName")?.value||"",ownerName:el("onboardingOwnerName")?.value||"",phone:el("onboardingPhone")?.value||"",plan:el("onboardingPlan")?.value||"trial"})});if(!r.success){alert(r.error||"Setup-ul nu a putut fi salvat.");return}await loadSaasCommercial();alert("Onboarding finalizat.")}
function renderLicenseStatus(){const box=el("licenseStatusBox");if(!box||!saasStatus)return;const l=saasStatus.license||{},features=l.features||[];box.innerHTML=`<div class="license-card ${l.status==="expired"?"expired":""}"><div><h3>Plan: ${esc(l.plan||"trial")}</h3><p>Status: ${esc(l.status||"active")} ${l.plan==="trial"?`• ${Number(saasStatus.trialDaysLeft||0)} zile rămase`:""}</p></div><span>${features.length} funcții active</span></div><div class="feature-list">${features.map(f=>`<span>${esc(f)}</span>`).join("")}</div>`}
function renderBillingDashboard(){const box=el("billingDashboardBox");if(!box||!saasStatus)return;const l=saasStatus.license||{},prices={trial:0,basic:99,pro:199,premium:399},price=prices[l.plan]??0;box.innerHTML=`<div class="billing-card"><h3>${price} lei / lună</h3><p>Plan curent: ${esc(l.plan||"trial")}</p><p>Status licență: ${esc(l.status||"active")}</p><p>Mod locație: o singură locație</p></div>`}
function renderAuditLogs(){const box=el("auditLogBox");if(!box)return;if(!auditLogs.length){box.innerHTML=`<p class="empty-text">Nu există audit logs.</p>`;return}box.innerHTML=auditLogs.slice(0,30).map(log=>`<div class="audit-row"><b>${esc(log.action)}</b><span>${esc(log.createdAt||"")}</span><p>${esc(log.details||"")}</p></div>`).join("")}
function renderUsageAnalytics(){const box=el("usageAnalyticsBox");if(!box||!saasStatus)return;const u=saasStatus.usage||{};box.innerHTML=`<div class="usage-grid"><div><b>${Number(u.users||0)}</b><span>utilizatori</span></div><div><b>${Number(u.appointments||0)}</b><span>programări</span></div><div><b>${Number(u.orders||0)}</b><span>comenzi</span></div><div><b>${esc(u.storageMode||"-")}</b><span>storage</span></div></div>`}
async function exportFullData(){const r=await api("/api/saas/export");if(!r.success){alert(r.error||"Exportul nu a putut fi făcut.");return}const blob=new Blob([JSON.stringify(r.data,null,2)],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`fitness-full-export-${Date.now()}.json`;a.click();URL.revokeObjectURL(a.href);await loadSaasCommercial()}
async function createAutoBackup(){const r=await api("/api/saas/backup",{method:"POST",body:JSON.stringify({})});if(!r.success){alert(r.error||"Backup-ul nu a putut fi creat.");return}await loadSaasCommercial();alert(`Backup creat: ${r.filename}`)}


let bodyScans = [];
let lastBodyAiPreview = null;

async function loadBodyScanner() {
  try {
    bodyScans = await api("/api/body-scans");
    renderBodyTransformation();
    renderProgressGallery();
    renderMeasurementsTimeline();
    renderPhysiqueScore();
    renderBodyRecommendations();
  } catch (e) {
    console.error(e);
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve("");
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function getBodyFormData() {
  return {
    clientName: el("bodyClientName")?.value || "",
    weight: Number(el("bodyWeight")?.value || 0),
    bodyFat: Number(el("bodyFat")?.value || 0),
    chest: Number(el("bodyChest")?.value || 0),
    waist: Number(el("bodyWaist")?.value || 0),
    arm: Number(el("bodyArm")?.value || 0),
    thigh: Number(el("bodyThigh")?.value || 0),
    notes: el("bodyNotes")?.value || ""
  };
}

async function saveBodyScan() {
  const file = el("bodyPhotoInput")?.files?.[0];
  const body = getBodyFormData();
  body.photoData = await fileToBase64(file);

  if (!body.clientName) {
    alert("Completează numele clientului.");
    return;
  }

  const result = await api("/api/body-scans", {
    method: "POST",
    body: JSON.stringify(body)
  });

  if (!result.success) {
    alert(result.error || "Scanarea nu a putut fi salvată.");
    return;
  }

  clearBodyForm();
  await loadBodyScanner();
  alert("Scanare salvată.");
}

async function generateBodyAiPreview() {
  const body = getBodyFormData();

  if (!body.clientName) {
    alert("Completează numele clientului.");
    return;
  }

  const result = await api("/api/body-scans/ai-preview", {
    method: "POST",
    body: JSON.stringify(body)
  });

  if (!result.success) {
    alert(result.error || "Analiza AI nu a putut fi generată.");
    return;
  }

  lastBodyAiPreview = result;
  renderBodyAiPreview();
}

function renderBodyAiPreview() {
  const box = el("bodyAiResultBox");
  if (!box || !lastBodyAiPreview) return;

  box.innerHTML = `
    <div class="body-ai-preview">
      <h3>Scor estimativ: ${Number(lastBodyAiPreview.score || 0)}/100</h3>
      <p>${esc(lastBodyAiPreview.analysis || "")}</p>
      <div class="body-rec-list">
        ${(lastBodyAiPreview.recommendations || []).map(r => `<span>💡 ${esc(r)}</span>`).join("")}
      </div>
    </div>
  `;
}

function clearBodyForm() {
  ["bodyClientName", "bodyWeight", "bodyFat", "bodyChest", "bodyWaist", "bodyArm", "bodyThigh", "bodyNotes"].forEach(id => {
    const x = el(id);
    if (x) x.value = "";
  });
  if (el("bodyPhotoInput")) el("bodyPhotoInput").value = "";
  if (el("bodyAiResultBox")) el("bodyAiResultBox").innerHTML = "";
}

function renderBodyTransformation() {
  const box = el("bodyTransformationBox");
  if (!box) return;

  if (!bodyScans.length) {
    box.innerHTML = `<p class="empty-text">Nu există scanări salvate.</p>`;
    return;
  }

  const latest = bodyScans[0];
  const clientRows = bodyScans.filter(s => s.clientName === latest.clientName);
  const oldest = clientRows[clientRows.length - 1];

  const weightDiff = Number(latest.weight || 0) - Number(oldest?.weight || 0);
  const waistDiff = Number(latest.waist || 0) - Number(oldest?.waist || 0);

  box.innerHTML = `
    <div class="transformation-hero">
      <h3>${esc(latest.clientName)}</h3>
      <p>Ultima scanare: ${esc(latest.createdAt || "")}</p>
      <div class="transformation-metrics">
        <div><b>${Number(latest.aiScore || 0)}</b><span>score</span></div>
        <div><b>${Number(weightDiff || 0).toFixed(1)} kg</b><span>diferență greutate</span></div>
        <div><b>${Number(waistDiff || 0).toFixed(1)} cm</b><span>diferență talie</span></div>
      </div>
      <p>${esc(latest.aiAnalysis || "")}</p>
    </div>
  `;
}

function renderProgressGallery() {
  const box = el("progressGalleryBox");
  if (!box) return;

  const rows = bodyScans.filter(s => s.photoData).slice(0, 12);

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există poze de progres.</p>`;
    return;
  }

  box.innerHTML = `
    <div class="progress-gallery">
      ${rows.map(s => `
        <div class="progress-photo-card">
          <img src="${s.photoData}" alt="Progress photo">
          <b>${esc(s.clientName)}</b>
          <span>${esc(String(s.createdAt || "").slice(0, 10))}</span>
        </div>
      `).join("")}
    </div>
  `;
}

function renderMeasurementsTimeline() {
  const box = el("measurementsTimelineBox");
  if (!box) return;

  if (!bodyScans.length) {
    box.innerHTML = `<p class="empty-text">Nu există măsurători.</p>`;
    return;
  }

  box.innerHTML = bodyScans.slice(0, 10).map(s => `
    <div class="measurement-row">
      <div>
        <b>${esc(s.clientName)}</b>
        <p>${esc(String(s.createdAt || "").slice(0, 10))}</p>
      </div>
      <span>${Number(s.weight || 0)} kg</span>
      <span>${Number(s.bodyFat || 0)}% BF</span>
      <span>${Number(s.waist || 0)} cm talie</span>
    </div>
  `).join("");
}

function renderPhysiqueScore() {
  const box = el("physiqueScoreBox");
  if (!box) return;

  if (!bodyScans.length) {
    box.innerHTML = `<p class="empty-text">Nu există scoruri.</p>`;
    return;
  }

  const rows = [...bodyScans].sort((a,b) => Number(b.aiScore || 0) - Number(a.aiScore || 0)).slice(0, 8);

  box.innerHTML = rows.map(s => `
    <div class="score-row">
      <div>
        <b>${esc(s.clientName)}</b>
        <p>${esc(String(s.createdAt || "").slice(0, 10))}</p>
      </div>
      <strong>${Number(s.aiScore || 0)}/100</strong>
    </div>
  `).join("");
}

function renderBodyRecommendations() {
  const box = el("bodyRecommendationsBox");
  if (!box) return;

  const recommendations = [
    "Folosește aceeași lumină și aceeași poziție la fiecare poză de progres.",
    "Combină pozele cu măsurători: talie, piept, braț, coapsă și greutate.",
    "Pentru slăbire, urmărește scăderea taliei, nu doar greutatea.",
    "Pentru masă musculară, urmărește creșterea progresivă în antrenament.",
    "Actualizează scanarea la 2-4 săptămâni, nu zilnic."
  ];

  box.innerHTML = recommendations.map(r => `<div class="recommendation-row">💡 ${esc(r)}</div>`).join("");
}


let socialSummary = {
  posts: [],
  comments: [],
  challenges: [],
  progress: [],
  badges: [],
  leaderboard: [],
  analytics: {}
};

async function loadSocialFitnessPlatform() {
  try {
    const data = await api("/api/social/summary");
    if (data.success) {
      socialSummary = data;
    }

    renderSocialFeed();
    renderChallenges();
    renderLeaderboard();
    renderBadges();
    renderCommunityWall();
    renderSocialAnalytics();
  } catch (e) {
    console.error(e);
  }
}

async function createSocialPost() {
  const result = await api("/api/social/posts", {
    method: "POST",
    body: JSON.stringify({
      author: el("socialAuthor")?.value || currentUser?.name || "Admin",
      type: el("socialPostType")?.value || "announcement",
      text: el("socialPostText")?.value || ""
    })
  });

  if (!result.success) {
    alert(result.error || "Postarea nu a putut fi publicată.");
    return;
  }

  if (el("socialPostText")) el("socialPostText").value = "";
  await loadSocialFitnessPlatform();
}

async function likeSocialPost(postId) {
  await api(`/api/social/posts/${postId}/like`, {
    method: "POST",
    body: JSON.stringify({})
  });
  await loadSocialFitnessPlatform();
}

async function addSocialComment(postId) {
  const text = prompt("Scrie comentariul:");
  if (!text) return;

  await api(`/api/social/posts/${postId}/comments`, {
    method: "POST",
    body: JSON.stringify({
      author: currentUser?.name || "Client",
      text
    })
  });

  await loadSocialFitnessPlatform();
}

async function createChallenge() {
  const result = await api("/api/social/challenges", {
    method: "POST",
    body: JSON.stringify({
      title: el("challengeTitle")?.value || "",
      description: el("challengeDescription")?.value || "",
      goal: Number(el("challengeGoal")?.value || 0),
      unit: el("challengeUnit")?.value || "",
      endDate: el("challengeEndDate")?.value || ""
    })
  });

  if (!result.success) {
    alert(result.error || "Challenge-ul nu a putut fi creat.");
    return;
  }

  ["challengeTitle", "challengeDescription", "challengeGoal", "challengeUnit", "challengeEndDate"].forEach(id => {
    if (el(id)) el(id).value = "";
  });

  await loadSocialFitnessPlatform();
}

async function addChallengeProgress(challengeId) {
  const clientName = prompt("Nume client:");
  if (!clientName) return;

  const value = Number(prompt("Valoare progres:") || 0);

  await api(`/api/social/challenges/${challengeId}/progress`, {
    method: "POST",
    body: JSON.stringify({ clientName, value })
  });

  await loadSocialFitnessPlatform();
}

function renderSocialFeed() {
  const box = el("socialFeedBox");
  if (!box) return;

  const posts = socialSummary.posts || [];
  const comments = socialSummary.comments || [];

  if (!posts.length) {
    box.innerHTML = `<p class="empty-text">Nu există postări încă.</p>`;
    return;
  }

  box.innerHTML = posts.map(p => {
    const postComments = comments.filter(c => c.postId === p.id).slice(0, 3);

    return `
      <div class="social-post-card">
        <div class="social-post-head">
          <div>
            <b>${esc(p.author)}</b>
            <span>${esc(p.type)} • ${esc(String(p.createdAt || "").slice(0, 16))}</span>
          </div>
          <strong>${Number(p.likes || 0)} ❤️</strong>
        </div>

        <p>${esc(p.text)}</p>

        <div class="social-actions">
          <button type="button" onclick="likeSocialPost('${p.id}')">❤️ Like</button>
          <button type="button" onclick="addSocialComment('${p.id}')">💬 Comentariu</button>
        </div>

        <div class="social-comments">
          ${postComments.map(c => `<div><b>${esc(c.author)}:</b> ${esc(c.text)}</div>`).join("")}
        </div>
      </div>
    `;
  }).join("");
}

function renderChallenges() {
  const box = el("challengesBox");
  if (!box) return;

  const challenges = socialSummary.challenges || [];
  const progress = socialSummary.progress || [];

  if (!challenges.length) {
    box.innerHTML = `<p class="empty-text">Nu există challenge-uri.</p>`;
    return;
  }

  box.innerHTML = challenges.map(ch => {
    const total = progress
      .filter(p => p.challengeId === ch.id)
      .reduce((s, p) => s + Number(p.value || 0), 0);

    const pct = ch.goal ? Math.min(100, Math.round((total / Number(ch.goal)) * 100)) : 0;

    return `
      <div class="challenge-card">
        <h3>${esc(ch.title)}</h3>
        <p>${esc(ch.description)}</p>
        <div class="challenge-bar"><span style="width:${pct}%"></span></div>
        <small>${total}/${Number(ch.goal || 0)} ${esc(ch.unit || "")} • final: ${esc(ch.endDate || "-")}</small>
        <button type="button" onclick="addChallengeProgress('${ch.id}')">Adaugă progres</button>
      </div>
    `;
  }).join("");
}

function renderLeaderboard() {
  const box = el("leaderboardBox");
  if (!box) return;

  const rows = socialSummary.leaderboard || [];

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există date pentru leaderboard.</p>`;
    return;
  }

  box.innerHTML = rows.map((r, i) => `
    <div class="leaderboard-row">
      <strong>#${i + 1}</strong>
      <div>
        <b>${esc(r.clientName)}</b>
        <span>${Number(r.checkins || 0)} check-in-uri</span>
      </div>
      <em>${Number(r.points || 0)} pts</em>
    </div>
  `).join("");
}

function renderBadges() {
  const box = el("badgesBox");
  if (!box) return;

  const badges = socialSummary.badges || [];

  const autoBadges = [
    { clientName: "Comunitate", badge: "Consistency", reason: "Se acordă clienților cu prezență constantă." },
    { clientName: "Comunitate", badge: "Transformation", reason: "Se acordă pentru progres vizibil." },
    { clientName: "Comunitate", badge: "Challenge Champion", reason: "Se acordă câștigătorilor de challenge." }
  ];

  const rows = badges.length ? badges : autoBadges;

  box.innerHTML = rows.map(b => `
    <div class="badge-card">
      <div>🎖️</div>
      <b>${esc(b.badge)}</b>
      <span>${esc(b.clientName)}</span>
      <p>${esc(b.reason)}</p>
    </div>
  `).join("");
}

function renderCommunityWall() {
  const box = el("communityWallBox");
  if (!box) return;

  const posts = (socialSummary.posts || []).slice(0, 6);

  if (!posts.length) {
    box.innerHTML = `<p class="empty-text">Community wall este gol.</p>`;
    return;
  }

  box.innerHTML = `
    <div class="community-wall-grid">
      ${posts.map(p => `
        <div class="community-tile">
          <span>${esc(p.type)}</span>
          <h3>${esc(p.author)}</h3>
          <p>${esc(p.text)}</p>
        </div>
      `).join("")}
    </div>
  `;
}

function renderSocialAnalytics() {
  const box = el("socialAnalyticsBox");
  if (!box) return;

  const a = socialSummary.analytics || {};

  box.innerHTML = `
    <div class="social-analytics-grid">
      <div><b>${Number(a.posts || 0)}</b><span>postări</span></div>
      <div><b>${Number(a.comments || 0)}</b><span>comentarii</span></div>
      <div><b>${Number(a.likes || 0)}</b><span>like-uri</span></div>
      <div><b>${Number(a.activeChallenges || 0)}</b><span>challenge-uri active</span></div>
    </div>
  `;
}


let smartGymSummary = {
  devices: [],
  accessLogs: [],
  occupancy: {},
  equipment: [],
  lockers: [],
  analytics: {}
};

async function loadSmartGymIot() {
  try {
    const data = await api("/api/iot/summary");
    if (data.success) smartGymSummary = data;

    renderAccessResult();
    renderIotDevices();
    renderOccupancy();
    renderEquipmentHeatmap();
    renderLockers();
    renderHealthSync();
  } catch (e) {
    console.error(e);
  }
}

async function validateGymAccess() {
  const result = await api("/api/iot/access/validate", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("accessClientName")?.value || "",
      code: el("accessCode")?.value || "",
      method: el("accessMethod")?.value || "qr"
    })
  });

  if (!result.success) {
    alert(result.error || "Accesul nu a putut fi validat.");
    return;
  }

  await loadSmartGymIot();
}

async function generateAccessCode() {
  const result = await api("/api/iot/access/generate", {
    method: "POST",
    body: JSON.stringify({
      clientName: el("accessClientName")?.value || "Client"
    })
  });

  if (result.success && el("accessCode")) {
    el("accessCode").value = result.code;
  }

  renderAccessResult(result);
}

async function addIotDevice() {
  const result = await api("/api/iot/devices", {
    method: "POST",
    body: JSON.stringify({
      name: el("iotDeviceName")?.value || "",
      type: el("iotDeviceType")?.value || "sensor",
      status: el("iotDeviceStatus")?.value || "online"
    })
  });

  if (!result.success) {
    alert(result.error || "Device-ul nu a putut fi adăugat.");
    return;
  }

  if (el("iotDeviceName")) el("iotDeviceName").value = "";
  await loadSmartGymIot();
}

async function saveOccupancy() {
  await api("/api/iot/occupancy", {
    method: "POST",
    body: JSON.stringify({
      current: Number(el("occupancyCurrent")?.value || 0),
      max: Number(el("occupancyMax")?.value || 100)
    })
  });

  await loadSmartGymIot();
}

async function saveEquipmentUsage() {
  const result = await api("/api/iot/equipment", {
    method: "POST",
    body: JSON.stringify({
      name: el("equipmentName")?.value || "",
      usage: Number(el("equipmentUsage")?.value || 0)
    })
  });

  if (!result.success) {
    alert(result.error || "Utilizarea aparatului nu a putut fi salvată.");
    return;
  }

  if (el("equipmentName")) el("equipmentName").value = "";
  if (el("equipmentUsage")) el("equipmentUsage").value = "";
  await loadSmartGymIot();
}

async function saveLocker() {
  const result = await api("/api/iot/lockers", {
    method: "POST",
    body: JSON.stringify({
      number: el("lockerNumber")?.value || "",
      status: el("lockerStatus")?.value || "free"
    })
  });

  if (!result.success) {
    alert(result.error || "Lockerul nu a putut fi salvat.");
    return;
  }

  if (el("lockerNumber")) el("lockerNumber").value = "";
  await loadSmartGymIot();
}

function renderAccessResult(customResult = null) {
  const box = el("accessResultBox");
  if (!box) return;

  const logs = smartGymSummary.accessLogs || [];
  const latest = customResult?.code
    ? { allowed: true, clientName: customResult.clientName, code: customResult.code, method: "generated", reason: "Cod generat" }
    : logs[0];

  if (!latest) {
    box.innerHTML = `<p class="empty-text">Nu există accesări încă.</p>`;
    return;
  }

  box.innerHTML = `
    <div class="access-result ${latest.allowed ? "allowed" : "denied"}">
      <h3>${latest.allowed ? "✅ Acces permis" : "⛔ Acces respins"}</h3>
      <p>${esc(latest.clientName || "-")} • ${esc(latest.method || "-")}</p>
      <b>${esc(latest.code || "")}</b>
      <small>${esc(latest.reason || "")}</small>
    </div>
  `;
}

function renderIotDevices() {
  const box = el("iotDevicesBox");
  if (!box) return;

  const devices = smartGymSummary.devices || [];

  if (!devices.length) {
    box.innerHTML = `<p class="empty-text">Nu există device-uri IoT.</p>`;
    return;
  }

  box.innerHTML = devices.map(d => `
    <div class="iot-device-row ${esc(d.status)}">
      <div>
        <b>${esc(d.name)}</b>
        <span>${esc(d.type)} • ${esc(d.lastPing || "")}</span>
      </div>
      <strong>${esc(d.status)}</strong>
    </div>
  `).join("");
}

function renderOccupancy() {
  const box = el("occupancyBox");
  if (!box) return;

  const o = smartGymSummary.occupancy || {};
  const current = Number(o.current || 0);
  const max = Number(o.max || 100);
  const pct = max ? Math.min(100, Math.round((current / max) * 100)) : 0;

  box.innerHTML = `
    <div class="occupancy-card">
      <h3>${current}/${max}</h3>
      <p>Capacitate curentă: ${pct}%</p>
      <div class="capacity-bar"><span style="width:${pct}%"></span></div>
      <small>Actualizat: ${esc(o.updatedAt || "-")}</small>
    </div>
  `;
}

function renderEquipmentHeatmap() {
  const box = el("equipmentHeatmapBox");
  if (!box) return;

  const rows = [...(smartGymSummary.equipment || [])].sort((a,b) => Number(b.usage || 0) - Number(a.usage || 0));

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există utilizări salvate.</p>`;
    return;
  }

  const max = Math.max(...rows.map(r => Number(r.usage || 0)), 1);

  box.innerHTML = rows.map(r => {
    const pct = Math.round((Number(r.usage || 0) / max) * 100);
    return `
      <div class="equipment-row">
        <b>${esc(r.name)}</b>
        <div class="heat-bar"><span style="width:${pct}%"></span></div>
        <em>${Number(r.usage || 0)}</em>
      </div>
    `;
  }).join("");
}

function renderLockers() {
  const box = el("lockersBox");
  if (!box) return;

  const rows = smartGymSummary.lockers || [];

  if (!rows.length) {
    box.innerHTML = `<p class="empty-text">Nu există lockere salvate.</p>`;
    return;
  }

  box.innerHTML = `
    <div class="locker-grid">
      ${rows.map(l => `
        <div class="locker-card ${esc(l.status)}">
          <b>#${esc(l.number)}</b>
          <span>${esc(l.status)}</span>
        </div>
      `).join("")}
    </div>
  `;
}

function renderHealthSync() {
  const box = el("healthSyncBox");
  if (!box) return;

  const a = smartGymSummary.analytics || {};

  box.innerHTML = `
    <div class="health-sync-grid">
      <div><b>⌚</b><span>Smartwatch ready</span></div>
      <div><b>Google Fit</b><span>sync pregătit</span></div>
      <div><b>Apple Health</b><span>sync pregătit</span></div>
      <div><b>${Number(a.alerts || 0)}</b><span>alerte device</span></div>
      <div><b>${Number(a.onlineDevices || 0)}/${Number(a.totalDevices || 0)}</b><span>device-uri online</span></div>
      <div><b>${Number(a.todayAccess || 0)}</b><span>accesări azi</span></div>
    </div>
  `;
}
