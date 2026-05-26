const el = (id) => document.getElementById(id);

const todayIso = () => new Date().toISOString().slice(0, 10);

async function api(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });

  return response.json();
}

function showMessage(text, type = "info") {
  const box = el("publicBookingMessage");
  if (!box) return;

  box.textContent = text;
  box.className = `public-message ${type}`;
}

function buildTimeOptions(slots = []) {
  const timeSelect = el("publicTime");
  if (!timeSelect) return;

  timeSelect.innerHTML = `<option value="">Alege ora</option>`;

  slots.forEach((slot) => {
    const option = document.createElement("option");
    option.value = slot.time;
    option.textContent = slot.available
      ? `${slot.time} - disponibil`
      : `${slot.time} - ocupat`;
    option.disabled = !slot.available;
    timeSelect.appendChild(option);
  });
}

async function loadTrainers() {
  const data = await api("/api/public/trainers");
  const trainerSelect = el("publicTrainer");

  trainerSelect.innerHTML = `<option value="">Alege trainer</option>`;

  (data.trainers || ["Alex", "Maria", "Andrei"]).forEach((trainer) => {
    const option = document.createElement("option");
    option.value = trainer;
    option.textContent = trainer;
    trainerSelect.appendChild(option);
  });
}

async function loadAvailability() {
  const trainer = el("publicTrainer")?.value || "";
  const date = el("publicDate")?.value || "";
  const type = el("publicType")?.value || "individual";
  const groupName = el("publicGroupName")?.value || "";

  if (!trainer || !date) {
    buildTimeOptions([]);
    return;
  }

  const params = new URLSearchParams({
    trainer,
    date,
    type,
    groupName,
  });

  const data = await api(`/api/public/availability?${params.toString()}`);

  buildTimeOptions(data.slots || []);
  renderAvailabilityInfo(data);
}

function renderAvailabilityInfo(data) {
  const box = el("publicAvailabilityBox");
  if (!box) return;

  box.innerHTML = `
    <div class="public-availability">
      <b>Disponibilitate</b>
      <p>${data.availableCount || 0} intervale disponibile</p>
      ${
        data.groupInfo
          ? `<p>Grupă: ${data.groupInfo.count}/40 participanți</p>`
          : ""
      }
    </div>
  `;
}

async function submitPublicBooking(event) {
  event.preventDefault();

  if (el("publicWebsite")?.value) {
    showMessage("Cererea nu a putut fi trimisă.", "error");
    return;
  }

  const body = {
    name: el("publicName").value,
    phone: el("publicPhone").value,
    email: el("publicEmail").value,
    trainer: el("publicTrainer").value,
    type: el("publicType").value,
    groupName: el("publicGroupName").value,
    date: el("publicDate").value,
    time: el("publicTime").value,
    duration: Number(el("publicDuration").value || 60),
    notes: el("publicNotes").value,
  };

  const result = await api("/api/public/bookings", {
    method: "POST",
    body: JSON.stringify(body),
  });

  if (!result.success) {
    showMessage(result.error || "Programarea nu a putut fi trimisă.", "error");
    return;
  }

  showMessage("Programarea a fost trimisă. Vei fi contactat pentru confirmare.", "success");
  el("publicBookingForm").reset();
  el("publicDate").value = todayIso();
  buildTimeOptions([]);
}

document.addEventListener("DOMContentLoaded", async () => {
  if (el("publicDate")) {
    el("publicDate").value = todayIso();
    el("publicDate").min = todayIso();
  }

  await loadTrainers();

  el("publicTrainer")?.addEventListener("change", loadAvailability);
  el("publicDate")?.addEventListener("change", loadAvailability);
  el("publicGroupName")?.addEventListener("change", loadAvailability);

  el("publicType")?.addEventListener("change", () => {
    const isGroup = el("publicType").value === "group";
    el("publicGroupBox")?.classList.toggle("hidden", !isGroup);
    loadAvailability();
  });

  el("publicBookingForm")?.addEventListener("submit", submitPublicBooking);
});
