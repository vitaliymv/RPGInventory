/* =========================================================
   GAME INVENTORY — логіка (Vanilla JS + Fetch API)
   Працює з FastAPI: GET / , GET/POST /inventory/ ,
   GET/PUT/DELETE /inventory/{id} , PUT /inventory/{id}/use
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
  { words: ["sword", "blade", "меч", "клинок", "шабл"],                 icon: "fa-khanda" },
  { words: ["axe", "hammer", "сокир", "топір", "молот"],                icon: "fa-hammer" },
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
let allItems = [];              // усі предмети, отримані з API (єдине джерело — сервер)
const seenIds = new Set();      // id карток, які вже з'являлися (щоб не програвати анімацію знову)
const pendingIds = new Set();   // id предметів, з якими зараз виконується запит (захист від подвійних кліків)
let newItemId = null;           // id щойно доданого предмета
let flash = null;               // { id } — картка, яку треба "струснути" після використання
let editingId = null;           // null = режим додавання, інакше id предмета, що редагується
let deleteTargetId = null;      // id предмета у вікні підтвердження видалення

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

const itemModal = $("item-modal");
const viewModal = $("view-modal");
const deleteModal = $("delete-modal");
const itemForm = $("item-form");
const submitBtn = $("submit-btn");
const deleteConfirmBtn = $("delete-confirm-btn");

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
  const name = String(item.name || "").toLowerCase();
  for (const type of TYPE_ICONS) {
    if (type.words.some((w) => name.includes(w))) return type.icon;
  }
  return RARITY_INFO[normalizeRarity(item.rarity)].icon;
}

// Знаходить предмет у завантаженому масиві (id порівнюємо як рядки)
function findItem(id) {
  return allItems.find((it) => String(it.id) === String(id));
}

// Блокує/розблоковує кнопку на час запиту (щоб не натиснули двічі)
function setButtonBusy(button, busy, busyHtml) {
  if (!button) return;
  if (busy) {
    button.dataset.idleHtml = button.innerHTML;
    button.innerHTML = busyHtml;
    button.disabled = true;
  } else {
    if (button.dataset.idleHtml) button.innerHTML = button.dataset.idleHtml;
    button.disabled = false;
  }
}

// Блокує всі кнопки конкретної картки під час запиту
function setCardBusy(id, busy) {
  const card = grid.querySelector(`.card[data-id="${CSS.escape(String(id))}"]`);
  if (!card) return;
  card.querySelectorAll("button").forEach((b) => (b.disabled = busy));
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

// Перетворює HTTP-помилку (коли сервер відповів, але зі статусом 4xx/5xx)
// у зрозумілий Error. FastAPI зазвичай повертає {"detail": "..."}.
async function buildHttpError(response) {
  let details = "";
  try {
    const data = await response.json();
    if (typeof data.detail === "string") {
      details = data.detail;
    } else if (Array.isArray(data.detail)) {
      details = data.detail.map((d) => d.msg).join("; ");
    }
  } catch (_) { /* тіло відповіді не JSON — ігноруємо */ }

  if (response.status === 404) return new Error(details || "Предмет не знайдено (404). Можливо, його вже видалили.");
  if (response.status === 422) return new Error(details || "Сервер не прийняв дані (422).");
  if (response.status >= 500) return new Error(details || `Помилка сервера (${response.status}).`);
  return new Error(details || `Помилка запиту (${response.status}).`);
}

// Спільна функція: виконує fetch, обробляє помилки мережі та HTTP,
// повертає розібраний JSON (або null, якщо тіла відповіді немає).
async function apiRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, options);
  } catch (_) {
    // fetch кидає помилку, коли сервер недоступний (вимкнений backend, CORS тощо)
    const err = new Error("Немає зв'язку з сервером. Перевір, чи запущено FastAPI за адресою " + API_URL);
    err.isNetwork = true;
    throw err;
  }

  if (!response.ok) throw await buildHttpError(response);

  // DELETE може повернути порожню відповідь (204) — це нормально
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch (_) { return null; }
}

// Допоміжне: запит із JSON-тілом
function jsonOptions(method, data) {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

// --- Окремі функції для кожного ендпоінта ---
const apiCheck   = ()         => apiRequest("/");                                                          // GET /
const apiGetAll  = ()         => apiRequest("/inventory/");                                                // GET /inventory/
const apiGetOne  = (id)       => apiRequest(`/inventory/${encodeURIComponent(id)}`);                      // GET /inventory/{id}
const apiCreate  = (data)     => apiRequest("/inventory/", jsonOptions("POST", data));                     // POST /inventory/
const apiUpdate  = (id, data) => apiRequest(`/inventory/${encodeURIComponent(id)}`, jsonOptions("PUT", data)); // PUT /inventory/{id}
const apiUse     = (id)       => apiRequest(`/inventory/${encodeURIComponent(id)}/use`, { method: "PUT" });   // PUT /inventory/{id}/use
const apiDelete  = (id)       => apiRequest(`/inventory/${encodeURIComponent(id)}`, { method: "DELETE" });    // DELETE /inventory/{id}

// ---------------------------------------------------------
// 7. ЗАВАНТАЖЕННЯ ТА ВІДОБРАЖЕННЯ
// ---------------------------------------------------------

// Показує індикатор зв'язку з сервером у шапці
function setApiStatus(state, text) {
  $("api-status").className = `status status--${state}`;
  $("api-status-text").textContent = text;
}

// Перевіряє доступність backend (GET /)
async function checkBackend() {
  setApiStatus("checking", "Перевіряємо сервер...");
  try {
    await apiCheck();
    setApiStatus("online", "Сервер на зв'язку");
    return true;
  } catch (_) {
    setApiStatus("offline", "Сервер недоступний");
    return false;
  }
}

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

// Початкове завантаження: GET / (перевірка) + GET /inventory/
async function loadInventory() {
  setView("loading");
  seenIds.clear();
  try {
    const backendOk = await checkBackend();
    if (!backendOk) throw new Error("Немає зв'язку з сервером. Перевір, чи запущено FastAPI за адресою " + API_URL);

    const data = await apiGetAll();
    allItems = Array.isArray(data) ? data : [];
    renderStats();
    renderInventory();
  } catch (error) {
    allItems = [];
    renderStats();
    errorText.textContent = error.message;
    setView("error");
  }
}

// Тихе оновлення після змін (додавання/редагування/використання/видалення).
// Не показує повний екран завантаження — картки просто оновлюються.
async function refreshInventory() {
  try {
    const data = await apiGetAll(); // GET /inventory/
    allItems = Array.isArray(data) ? data : [];
    renderStats();
    renderInventory();
    setApiStatus("online", "Сервер на зв'язку");
    return true;
  } catch (error) {
    showToast("Зміни збережено, але список не оновився: " + error.message, "error");
    return false;
  }
}

// Статистика: оновлюється автоматично після кожної зміни
function renderStats() {
  const stats = {
    unique: allItems.length,
    total: allItems.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0),
    common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0,
  };
  // Кількість РІЗНИХ предметів кожної рідкості
  allItems.forEach((it) => { stats[normalizeRarity(it.rarity)] += 1; });

  document.querySelectorAll("[data-stat]").forEach((el) => {
    el.textContent = stats[el.dataset.stat];
  });

  // Декоративний індикатор заповненості рюкзака
  const used = Math.min(stats.total, BACKPACK_CAPACITY);
  $("capacity-text").textContent = `${used}/${BACKPACK_CAPACITY}`;
  $("capacity-fill").style.width = `${(used / BACKPACK_CAPACITY) * 100}%`;
}

// Фільтрація + пошук + сортування на frontend
function getVisibleItems() {
  const query = searchInput.value.trim().toLowerCase();
  const rarity = rarityFilter.value;
  const sort = sortSelect.value;

  const items = allItems.filter((it) => {
    const name = String(it.name || "").toLowerCase();
    const desc = String(it.description || "").toLowerCase();
    const matchesText = !query || name.includes(query) || desc.includes(query);
    const matchesRarity = rarity === "all" || normalizeRarity(it.rarity) === rarity;
    return matchesText && matchesRarity;
  });

  const byName = (a, b) => String(a.name).localeCompare(String(b.name), "uk");
  switch (sort) {
    case "name-asc":  items.sort(byName); break;
    case "name-desc": items.sort((a, b) => byName(b, a)); break;
    case "qty-desc":  items.sort((a, b) => b.quantity - a.quantity); break;
    case "qty-asc":   items.sort((a, b) => a.quantity - b.quantity); break;
  }
  return items;
}

// HTML однієї картки
function cardHtml(item, index) {
  const rarity = normalizeRarity(item.rarity);
  const qty = Number(item.quantity) || 0;
  const soldOut = qty <= 0;
  const classes = ["card", `card--${rarity}`];
  if (soldOut) classes.push("card--empty");
  if (!seenIds.has(String(item.id))) classes.push("card--enter");
  if (String(item.id) === String(newItemId)) classes.push("card--new");
  const delay = Math.min(index * 0.05, 0.6);

  return `
    <article class="${classes.join(" ")}" data-id="${escapeHtml(item.id)}" style="animation-delay:${delay}s">
      ${soldOut ? '<span class="card__soldout">Закінчився</span>' : ""}
      <div class="card__top">
        <div class="card__icon"><i class="fa-solid ${getItemIcon(item)}"></i></div>
        <div class="card__side">
          <div class="card__qty" title="Кількість">×${qty}</div>
          <span class="card__id">ID: ${escapeHtml(item.id)}</span>
        </div>
      </div>
      <h3 class="card__title">${escapeHtml(item.name)}</h3>
      <p class="card__desc">${escapeHtml(item.description || "Опису поки немає.")}</p>
      <span class="badge">${RARITY_INFO[rarity].label}</span>
      <div class="card__actions">
        <button class="act act--view" type="button" data-action="view"><i class="fa-solid fa-eye"></i> Детальніше</button>
        <button class="act act--use" type="button" data-action="use" ${soldOut ? "disabled" : ""}>
          <i class="fa-solid fa-hand-sparkles"></i> ${soldOut ? "Немає" : "Використати"}
        </button>
        <button class="act act--edit" type="button" data-action="edit"><i class="fa-solid fa-pen"></i> Редагувати</button>
        <button class="act act--del" type="button" data-action="delete"><i class="fa-solid fa-trash"></i> Видалити</button>
      </div>
    </article>`;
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
  grid.innerHTML = items.map(cardHtml).join("");

  items.forEach((it) => seenIds.add(String(it.id)));
  newItemId = null; // анімація нового предмета відбувається один раз
  applyUseFlash();
}

// Анімація використання: картка "пульсує", вилітає "−1"
function applyUseFlash() {
  if (!flash) return;
  const card = grid.querySelector(`.card[data-id="${CSS.escape(String(flash.id))}"]`);
  flash = null;
  if (!card) return;

  card.classList.add("card--used");
  const floating = document.createElement("span");
  floating.className = "use-float";
  floating.textContent = "−1";
  card.appendChild(floating);
  setTimeout(() => { floating.remove(); card.classList.remove("card--used"); }, 900);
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
  // Повертаємо прокрутку лише якщо не залишилось відкритих вікон
  if (!document.querySelector(".modal:not([hidden])")) document.body.style.overflow = "";
}

// ---- Форма: додавання / редагування ----
function clearFormErrors() {
  $("err-name").textContent = "";
  $("err-quantity").textContent = "";
  document.querySelectorAll(".form-group.invalid").forEach((el) => el.classList.remove("invalid"));
}

function setFieldError(inputId, errId, message) {
  $(errId).textContent = message;
  $(inputId).closest(".form-group").classList.add("invalid");
}

// mode: "add" або "edit" (для "edit" передаємо item, щоб заповнити форму)
function openItemModal(mode, item = null) {
  itemForm.reset();
  clearFormErrors();

  if (mode === "edit" && item) {
    editingId = item.id;
    $("item-modal-title").innerHTML = '<i class="fa-solid fa-pen-to-square"></i> Редагування предмета';
    $("f-name").value = item.name ?? "";
    $("f-description").value = item.description ?? "";
    $("f-quantity").value = item.quantity ?? 0;
    $("f-rarity").value = normalizeRarity(item.rarity);
    submitBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Зберегти зміни';
  } else {
    editingId = null;
    $("item-modal-title").innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Новий предмет';
    $("f-quantity").value = 1;
    submitBtn.innerHTML = '<i class="fa-solid fa-circle-plus"></i> Додати до інвентарю';
  }
  delete submitBtn.dataset.idleHtml;

  openModal(itemModal);
  setTimeout(() => $("f-name").focus(), 50);
}

// Перевірка введених даних. Повертає об'єкт для відправки або null.
function validateForm() {
  clearFormErrors();
  const name = $("f-name").value.trim();
  const description = $("f-description").value.trim();
  const quantityRaw = $("f-quantity").value.trim();
  const rarity = $("f-rarity").value;
  let valid = true;

  if (!name) {
    setFieldError("f-name", "err-name", "Вкажи назву предмета!");
    valid = false;
  }

  // Кількість: лише цілі числа, без мінуса й дробів
  if (quantityRaw === "") {
    setFieldError("f-quantity", "err-quantity", "Вкажи кількість.");
    valid = false;
  } else if (/^-/.test(quantityRaw)) {
    setFieldError("f-quantity", "err-quantity", "Кількість не може бути від'ємною.");
    valid = false;
  } else if (!/^\d+$/.test(quantityRaw)) {
    setFieldError("f-quantity", "err-quantity", "Кількість — ціле число (без дробів).");
    valid = false;
  } else if (Number(quantityRaw) > 9999) {
    setFieldError("f-quantity", "err-quantity", "Забагато! Максимум 9999.");
    valid = false;
  }

  if (!RARITY_INFO[rarity]) valid = false;

  // Назви полів — як у backend: name, description, quantity, rarity
  return valid ? { name, description, quantity: Number(quantityRaw), rarity } : null;
}

// Обробка відправки форми: додавання (POST) або редагування (PUT)
async function handleItemSubmit(event) {
  event.preventDefault();
  if (submitBtn.disabled) return; // запит уже виконується
  const data = validateForm();
  if (!data) return;

  if (editingId !== null) await editItem(editingId, data);
  else await addItem(data);
}

// POST /inventory/ — додати предмет
async function addItem(data) {
  setButtonBusy(submitBtn, true, '<i class="fa-solid fa-spinner fa-spin"></i> Додаємо...');
  try {
    const created = await apiCreate(data);
    // Якщо сервер повернув помилку — ми сюди не дійдемо (кине виняток), тому "успіх" не з'явиться
    newItemId = created && created.id !== undefined ? created.id : null;

    closeModal(itemModal);
    showToast(`«${data.name}» додано до інвентарю!`, "success");
    await refreshInventory();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setButtonBusy(submitBtn, false);
  }
}

// PUT /inventory/{id} — редагувати предмет (відправляємо повний JSON)
async function editItem(id, data) {
  setButtonBusy(submitBtn, true, '<i class="fa-solid fa-spinner fa-spin"></i> Зберігаємо...');
  try {
    await apiUpdate(id, data);

    closeModal(itemModal);
    showToast(`«${data.name}» оновлено!`, "success");
    await refreshInventory();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setButtonBusy(submitBtn, false);
  }
}

// ---- Перегляд предмета: GET /inventory/{id} ----
async function getItem(id) {
  const content = $("view-content");
  content.innerHTML = '<div class="state" style="border:none"><div class="spinner"></div><p>Завантаження...</p></div>';
  openModal(viewModal);

  try {
    const item = await apiGetOne(id);
    const rarity = normalizeRarity(item.rarity);
    content.innerHTML = `
      <div class="view view--${rarity}">
        <div class="view__icon"><i class="fa-solid ${getItemIcon(item)}"></i></div>
        <span class="badge">${RARITY_INFO[rarity].label}</span>
        <h2 class="view__title">${escapeHtml(item.name)}</h2>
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

// ---- Використання: PUT /inventory/{id}/use ----
async function useItem(id) {
  if (pendingIds.has(String(id))) return; // запит уже виконується
  const item = findItem(id);
  if (!item) return;

  if (Number(item.quantity) <= 0) {
    showToast("Предмет закінчився!", "error");
    return;
  }

  pendingIds.add(String(id));
  setCardBusy(id, true);
  try {
    await apiUse(id);
    // Кількість сама НЕ змінюється — беремо актуальні дані з сервера через GET
    showToast("Ти використав предмет!", "success");
    flash = { id };
    await refreshInventory();

    const updated = findItem(id);
    if (updated && Number(updated.quantity) <= 0) showToast("Предмет закінчився!", "info");
  } catch (error) {
    showToast(error.message, "error");
    setCardBusy(id, false);
  } finally {
    flash = null;
    pendingIds.delete(String(id));
  }
}

// ---- Видалення: підтвердження + DELETE /inventory/{id} ----
function openDeleteModal(id) {
  const item = findItem(id);
  if (!item) return;
  deleteTargetId = id;
  $("delete-name").textContent = item.name;
  openModal(deleteModal);
}

async function deleteItem() {
  if (deleteTargetId === null || deleteConfirmBtn.disabled) return;
  const id = deleteTargetId;
  const item = findItem(id);

  setButtonBusy(deleteConfirmBtn, true, '<i class="fa-solid fa-spinner fa-spin"></i> Видаляємо...');
  $("delete-cancel-btn").disabled = true;
  try {
    await apiDelete(id);

    closeModal(deleteModal);
    deleteTargetId = null;
    showToast(`«${item ? item.name : "Предмет"}» видалено з інвентарю.`, "success");
    await refreshInventory();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setButtonBusy(deleteConfirmBtn, false);
    $("delete-cancel-btn").disabled = false;
  }
}

// ---------------------------------------------------------
// 9. ПОДІЇ
// ---------------------------------------------------------
$("open-add-btn").addEventListener("click", () => openItemModal("add"));
$("retry-btn").addEventListener("click", loadInventory);
itemForm.addEventListener("submit", handleItemSubmit);
deleteConfirmBtn.addEventListener("click", deleteItem);

// Пошук, фільтр, сортування — просто перемальовуємо список (без запитів до сервера)
searchInput.addEventListener("input", renderInventory);
rarityFilter.addEventListener("change", renderInventory);
sortSelect.addEventListener("change", renderInventory);

// Кнопки на картках (делегування подій)
grid.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || btn.disabled) return;
  const card = btn.closest(".card");
  if (!card) return;
  const id = card.dataset.id;

  switch (btn.dataset.action) {
    case "view":   getItem(id); break;
    case "use":    useItem(id); break;
    case "edit":   { const item = findItem(id); if (item) openItemModal("edit", item); break; }
    case "delete": openDeleteModal(id); break;
  }
});

// Закриття модалок: хрестик, фон, кнопка «Скасувати», клавіша Esc
document.querySelectorAll(".modal").forEach((modal) => {
  modal.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) {
      if (modal === deleteModal) deleteTargetId = null;
      closeModal(modal);
    }
  });
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    deleteTargetId = null;
    [itemModal, viewModal, deleteModal].forEach(closeModal);
  }
});

// ---------------------------------------------------------
// 10. СТАРТ
// ---------------------------------------------------------
loadInventory();
