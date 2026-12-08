/* =========================================================
   GAME INVENTORY — логіка (Vanilla JS + Fetch API)
   ========================================================= */

// ---------------------------------------------------------
// 1. НАЛАШТУВАННЯ
// Адресу API можна змінити лише тут:
// ---------------------------------------------------------
const API_URL = "http://127.0.0.1:8000";

// Скільки "місць" у рюкзаку (декоративний індикатор)
const BACKPACK_CAPACITY = 30;

// Дані про рідкість: підпис і іконка за замовчуванням
const RARITY_INFO = {
  common:    { label: "Common",    icon: "fa-cube" },
  uncommon:  { label: "Uncommon",  icon: "fa-leaf" },
  rare:      { label: "Rare",      icon: "fa-gem" },
  epic:      { label: "Epic",      icon: "fa-wand-sparkles" },
  legendary: { label: "Legendary", icon: "fa-crown" },
};

// Іконка за типом предмета — шукаємо ключові слова в назві (укр. та англ.)
const TYPE_ICONS = [
  { words: ["sword", "blade", "меч", "клинок", "шабл"],               icon: "fa-khanda" },
  { words: ["axe", "сокир", "топір"],                                   icon: "fa-axe" },
  { words: ["bow", "arrow", "лук", "стріл"],                            icon: "fa-bullseye" },
  { words: ["shield", "щит"],                                           icon: "fa-shield-halved" },
  { words: ["potion", "elixir", "зілля", "еліксир", "ліки"],            icon: "fa-flask" },
  { words: ["helmet", "armor", "armour", "шолом", "броня", "обладун"],  icon: "fa-helmet-safety" },
  { words: ["staff", "wand", "magic", "посох", "паличк", "магі", "чар"],icon: "fa-wand-magic-sparkles" },
  { words: ["book", "scroll", "spell", "книг", "сувій", "заклин"],      icon: "fa-book-skull" },
  { words: ["key", "ключ"],                                             icon: "fa-key" },
  { words: ["gold", "coin", "money", "золот", "монет", "гроші"],        icon: "fa-coins" },
  { words: ["gem", "crystal", "diamond", "камін", "кристал", "алмаз"],  icon: "fa-gem" },
  { words: ["ring", "amulet", "кільц", "амулет"],                       icon: "fa-ring" },
  { words: ["apple", "bread", "food", "meat", "яблук", "хліб", "їжа", "м'яс"], icon: "fa-apple-whole" },
  { words: ["map", "compass", "карта", "компас"],                       icon: "fa-map" },
  { words: ["torch", "lamp", "факел", "лампа"],                         icon: "fa-fire" },
  { words: ["dragon", "дракон"],                                        icon: "fa-dragon" },
  { words: ["boot", "shoe", "чобіт", "взутт"],                          icon: "fa-shoe-prints" },
  { words: ["crown", "корон"],                                          icon: "fa-crown" },
];

// ---------------------------------------------------------
// 2. СТАН ДОДАТКУ
// ---------------------------------------------------------
let allItems = [];        // усі предмети, отримані з API
let newItemId = null;     // id щойно доданого предмета (для анімації)

// ---------------------------------------------------------
// 3. ПОШУК ЕЛЕМЕНТІВ DOM
// ---------------------------------------------------------
const $ = (id) => document.getElementById(id);

const grid = $("inventory-grid");
const loadingState = $("loading-state");
const errorState = $("error-state");
const errorText = $("error-text");
const emptyState = $("empty-state");
const noResultsState = $("no-results-state");

const searchInput = $("search-input");
const rarityFilter = $("rarity-filter");
const sortSelect = $("sort-select");

const addModal = $("add-modal");
const viewModal = $("view-modal");
const addForm = $("add-form");
const submitBtn = $("submit-btn");

// ---------------------------------------------------------
// 4. ДОПОМІЖНІ ФУНКЦІЇ
// ---------------------------------------------------------

// Захист від XSS: екрануємо текст, який приходить від користувача/сервера
function escapeHtml(value) {
  const div = document.createElement("div");
  div.textContent = String(value ?? "");
  return div.innerHTML;
}

// Повертає безпечне значення рідкості (якщо раптом прийшло щось дивне)
function normalizeRarity(rarity) {
  const r = String(rarity || "common").toLowerCase();
  return RARITY_INFO[r] ? r : "common";
}

// Підбирає іконку: спочатку за типом предмета в назві, інакше — за рідкістю
function getItemIcon(item) {
  const title = String(item.title || "").toLowerCase();
  for (const type of TYPE_ICONS) {
    if (type.words.some((w) => title.includes(w))) return type.icon;
  }
  return RARITY_INFO[normalizeRarity(item.rarity)].icon;
}

// ---------------------------------------------------------
// 5. TOAST-ПОВІДОМЛЕННЯ
// ---------------------------------------------------------
function showToast(message, type = "success") {
  const icons = {
    success: "fa-circle-check",
    error: "fa-triangle-exclamation",
    info: "fa-circle-info",
  };
  const toast = document.createElement("div");
  toast.className = `toast toast--${type}`;
  toast.innerHTML = `<i class="fa-solid ${icons[type]}"></i><span>${escapeHtml(message)}</span>`;
  $("toasts").appendChild(toast);

  // Автоматично прибираємо через 3.5 секунди
  setTimeout(() => {
    toast.classList.add("hide");
    toast.addEventListener("animationend", () => toast.remove());
  }, 3500);
}

// ---------------------------------------------------------
// 6. ЗАПИТИ ДО API (Fetch API)
// ---------------------------------------------------------

// Перетворює помилку fetch у зрозуміле повідомлення українською
async function buildHttpError(response) {
  let details = "";
  try {
    // FastAPI зазвичай повертає {"detail": "..."} або {"detail": [ {...} ]}
    const data = await response.json();
    if (typeof data.detail === "string") {
      details = data.detail;
    } else if (Array.isArray(data.detail)) {
      details = data.detail.map((d) => d.msg).join("; ");
    }
  } catch (_) { /* тіло відповіді не JSON — ігноруємо */ }

  if (response.status === 404) return new Error(details || "Предмет не знайдено (404).");
  if (response.status === 422) return new Error(details || "Сервер не прийняв дані (422).");
  if (response.status >= 500) return new Error(details || `Помилка сервера (${response.status}).`);
  return new Error(details || `Помилка запиту (${response.status}).`);
}

// Спільна функція: виконує fetch і обробляє помилки мережі та HTTP
async function apiRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, options);
  } catch (networkError) {
    // fetch кидає TypeError, коли сервер недоступний (backend вимкнений, CORS тощо)
    const err = new Error(
      "Немає зв'язку з сервером. Перевір, чи запущено FastAPI за адресою " + API_URL
    );
    err.isNetwork = true;
    throw err;
  }

  if (!response.ok) throw await buildHttpError(response);
  return response.json();
}

// GET /inventory/ — отримати всі предмети
async function fetchAllItems() {
  return apiRequest("/inventory/");
}

// GET /inventory/{item_id} — отримати один предмет
async function fetchItemById(id) {
  return apiRequest(`/inventory/${encodeURIComponent(id)}`);
}

// POST /inventory/ — створити новий предмет (дані відправляємо як JSON)
async function createItem(data) {
  return apiRequest("/inventory/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

// ---------------------------------------------------------
// 7. ЗАВАНТАЖЕННЯ ТА ВІДОБРАЖЕННЯ
// ---------------------------------------------------------

// Показує потрібний стан: "loading" | "error" | "empty" | "content"
function setView(view) {
  loadingState.hidden = view !== "loading";
  errorState.hidden = view !== "error";
  emptyState.hidden = view !== "empty";
  if (view !== "content") {
    grid.innerHTML = "";
    noResultsState.hidden = true;
  }
}

async function loadInventory() {
  setView("loading");
  try {
    const data = await fetchAllItems();
    allItems = Array.isArray(data) ? data : [];
    updateStats();
    renderInventory();
  } catch (error) {
    allItems = [];
    updateStats();
    errorText.textContent = error.message;
    setView("error");
  }
}

// Оновлює лічильники та індикатор заповненості
function updateStats() {
  const unique = allItems.length;
  const total = allItems.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);

  $("stat-unique").textContent = unique;
  $("stat-total").textContent = total;

  // Декоративний індикатор: заповненість = кількість предметів / місткість
  const used = Math.min(total, BACKPACK_CAPACITY);
  $("capacity-text").textContent = `${used}/${BACKPACK_CAPACITY}`;
  $("capacity-fill").style.width = `${(used / BACKPACK_CAPACITY) * 100}%`;
}

// Фільтрація + сортування на frontend
function getVisibleItems() {
  const query = searchInput.value.trim().toLowerCase();
  const rarity = rarityFilter.value;
  const sort = sortSelect.value;

  let items = allItems.filter((it) => {
    const matchesText = String(it.title || "").toLowerCase().includes(query);
    const matchesRarity = rarity === "all" || normalizeRarity(it.rarity) === rarity;
    return matchesText && matchesRarity;
  });

  switch (sort) {
    case "title-asc":
      items.sort((a, b) => String(a.title).localeCompare(String(b.title), "uk"));
      break;
    case "title-desc":
      items.sort((a, b) => String(b.title).localeCompare(String(a.title), "uk"));
      break;
    case "qty-desc":
      items.sort((a, b) => b.quantity - a.quantity);
      break;
    case "qty-asc":
      items.sort((a, b) => a.quantity - b.quantity);
      break;
  }
  return items;
}

// Малює сітку карток
function renderInventory() {
  // Якщо інвентар повністю порожній — показуємо красивий екран
  if (allItems.length === 0) {
    setView("empty");
    return;
  }

  setView("content");
  const items = getVisibleItems();
  noResultsState.hidden = items.length > 0;

  grid.innerHTML = items
    .map((item, index) => {
      const rarity = normalizeRarity(item.rarity);
      const isNew = item.id === newItemId ? " is-new" : "";
      return `
        <article class="card card--${rarity}${isNew}" data-id="${escapeHtml(item.id)}"
                 style="animation-delay:${Math.min(index * 0.05, 0.6)}s"
                 tabindex="0" role="button" aria-label="Відкрити предмет ${escapeHtml(item.title)}">
          <div class="card__top">
            <div class="card__icon"><i class="fa-solid ${getItemIcon(item)}"></i></div>
            <div class="card__qty">×${escapeHtml(item.quantity)}</div>
          </div>
          <h3 class="card__title">${escapeHtml(item.title)}</h3>
          <p class="card__desc">${escapeHtml(item.description || "Опису поки немає.")}</p>
          <span class="badge">${RARITY_INFO[rarity].label}</span>
        </article>`;
    })
    .join("");

  newItemId = null; // анімація нового предмета відбувається один раз
}

// ---------------------------------------------------------
// 8. МОДАЛКИ
// ---------------------------------------------------------
function openModal(modal) {
  modal.hidden = false;
  document.body.style.overflow = "hidden";
}
function closeModal(modal) {
  modal.hidden = true;
  document.body.style.overflow = "";
}

// ---- Додавання предмета ----
function openAddModal() {
  addForm.reset();
  $("f-quantity").value = 1;
  clearFormErrors();
  openModal(addModal);
  setTimeout(() => $("f-title").focus(), 50);
}

function clearFormErrors() {
  $("err-title").textContent = "";
  $("err-quantity").textContent = "";
  document.querySelectorAll(".form-group.invalid").forEach((el) => el.classList.remove("invalid"));
}

function setFieldError(inputId, errId, message) {
  $(errId).textContent = message;
  $(inputId).closest(".form-group").classList.add("invalid");
}

// Перевірка введених даних. Повертає об'єкт для відправки або null.
function validateForm() {
  clearFormErrors();
  const title = $("f-title").value.trim();
  const description = $("f-description").value.trim();
  const quantityRaw = $("f-quantity").value;
  const quantity = Number(quantityRaw);
  const rarity = $("f-rarity").value;
  let valid = true;

  if (!title) {
    setFieldError("f-title", "err-title", "Вкажи назву предмета!");
    valid = false;
  }
  if (quantityRaw === "" || !Number.isInteger(quantity) || quantity < 1) {
    setFieldError("f-quantity", "err-quantity", "Кількість — ціле число від 1.");
    valid = false;
  } else if (quantity > 9999) {
    setFieldError("f-quantity", "err-quantity", "Забагато! Максимум 9999.");
    valid = false;
  }
  if (!RARITY_INFO[rarity]) valid = false;

  return valid ? { title, description, quantity, rarity } : null;
}

// Обробка відправки форми: POST-запит
async function handleAddSubmit(event) {
  event.preventDefault();
  const data = validateForm();
  if (!data) return;

  submitBtn.disabled = true;
  submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Додаємо...';

  try {
    const created = await createItem(data); // POST /inventory/
    newItemId = created && created.id !== undefined ? created.id : null;

    closeModal(addModal);
    showToast(`«${data.title}» додано до інвентарю!`, "success");

    // Оновлюємо список без перезавантаження сторінки
    allItems = await fetchAllItems();
    updateStats();
    renderInventory();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    submitBtn.disabled = false;
    submitBtn.innerHTML = '<i class="fa-solid fa-circle-plus"></i> Додати до інвентарю';
  }
}

// ---- Перегляд предмета ----
async function openViewModal(id) {
  const content = $("view-content");
  content.innerHTML = '<div class="state" style="border:none"><div class="spinner"></div><p>Завантаження...</p></div>';
  openModal(viewModal);

  try {
    const item = await fetchItemById(id); // GET /inventory/{item_id}
    const rarity = normalizeRarity(item.rarity);
    content.innerHTML = `
      <div class="view view--${rarity}">
        <div class="view__icon"><i class="fa-solid ${getItemIcon(item)}"></i></div>
        <span class="badge" style="display:inline-block">${RARITY_INFO[rarity].label}</span>
        <h2 class="view__title" id="view-title">${escapeHtml(item.title)}</h2>
        <p class="view__desc">${escapeHtml(item.description || "Опису поки немає.")}</p>
        <div class="view__meta">
          <div class="meta"><span>Кількість</span><strong>×${escapeHtml(item.quantity)}</strong></div>
          <div class="meta"><span>ID предмета</span><strong>#${escapeHtml(item.id)}</strong></div>
        </div>
      </div>`;
  } catch (error) {
    closeModal(viewModal);
    showToast(error.message, "error");
  }
}

// ---------------------------------------------------------
// 9. ПОДІЇ
// ---------------------------------------------------------
$("open-add-btn").addEventListener("click", openAddModal);
$("retry-btn").addEventListener("click", loadInventory);
addForm.addEventListener("submit", handleAddSubmit);

// Пошук, фільтр, сортування — просто перемальовуємо список
searchInput.addEventListener("input", renderInventory);
rarityFilter.addEventListener("change", renderInventory);
sortSelect.addEventListener("change", renderInventory);

// Клік по картці (делегування подій) та підтримка клавіатури
grid.addEventListener("click", (e) => {
  const card = e.target.closest(".card");
  if (card) openViewModal(card.dataset.id);
});
grid.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    const card = e.target.closest(".card");
    if (card) { e.preventDefault(); openViewModal(card.dataset.id); }
  }
});

// Закриття модалок: хрестик, фон, клавіша Esc
document.querySelectorAll(".modal").forEach((modal) => {
  modal.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) closeModal(modal);
  });
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeModal(addModal);
    closeModal(viewModal);
  }
});

// ---------------------------------------------------------
// 10. СТАРТ
// ---------------------------------------------------------
loadInventory();
