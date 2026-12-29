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

// Шляхи ендпоінтів авторизації. /me/ і /logout/ задано в умовах завдання;
// шляхи реєстрації та входу — припущення (якщо у твоєму API вони інші — зміни тут):
const AUTH_PATHS = { register: "/register/", login: "/login/", me: "/me/", logout: "/logout/" };

// Ключі localStorage: токен, ім'я та список імен для швидкого входу (паролі не зберігаються!)
const STORAGE_TOKEN = "gameInventory.token";
const STORAGE_USERNAME = "gameInventory.username";
const STORAGE_RECENT = "gameInventory.recentUsers";

// Правила валідації
const USERNAME_RE = /^[A-Za-z0-9_]{3,30}$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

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

// ---------------------------------------------------------
// Сесія користувача (Bearer-токен)
// У localStorage зберігаємо ЛИШЕ токен та ім'я користувача.
// Пароль у frontend не зберігається ніколи.
// ---------------------------------------------------------
const auth = { token: null, username: null };

function loadStoredAuth() {
  try {
    auth.token = localStorage.getItem(STORAGE_TOKEN) || null;
    auth.username = localStorage.getItem(STORAGE_USERNAME) || null;
  } catch (_) { auth.token = null; auth.username = null; }
}

function saveAuth(token, username) {
  auth.token = token;
  auth.username = username;
  try {
    localStorage.setItem(STORAGE_TOKEN, token);
    localStorage.setItem(STORAGE_USERNAME, username);
  } catch (_) { /* приватний режим: сесія діятиме до перезавантаження */ }
}

function clearAuth() {
  auth.token = null;
  auth.username = null;
  try {
    localStorage.removeItem(STORAGE_TOKEN);
    localStorage.removeItem(STORAGE_USERNAME);
  } catch (_) { /* ігноруємо */ }
}

// Залишає в тексті помилки сервера лише україномовні повідомлення
// (англійські технічні тексти замінюємо на власні, зрозумілі).
function friendlyDetail(details) {
  return /[а-яіїєґ]/i.test(details) ? details : "";
}

// Перетворює HTTP-помилку (коли сервер відповів, але зі статусом 4xx/5xx)
// у зрозумілий Error зі статусом. FastAPI зазвичай повертає {"detail": "..."}.
async function buildHttpError(response, isPublic) {
  let details = "";
  try {
    const data = await response.json();
    if (typeof data.detail === "string") details = data.detail;
  } catch (_) { /* тіло відповіді не JSON — ігноруємо */ }

  const status = response.status;
  let message;
  switch (status) {
    case 400:
      message = friendlyDetail(details) || "Цю дію зараз не можна виконати.";
      break;
    case 401:
      message = isPublic ? "Неправильний логін або пароль." : "Сесію завершено. Увійди знову.";
      break;
    case 403:
      message = "У тебе немає доступу до цього предмета.";
      break;
    case 404:
      message = "Предмет не знайдено або в тебе немає до нього доступу.";
      break;
    case 409:
      message = "Користувач із таким логіном уже існує. Придумай інший!";
      break;
    case 422:
      message = "Сервер не прийняв дані. Перевір, чи все заповнено правильно.";
      break;
    case 429: {
      const wait = Number(response.headers.get("Retry-After"));
      message = wait > 0
        ? `Забагато спроб входу. Зачекай ${Math.ceil(wait)} с і спробуй ще раз.`
        : "Забагато спроб входу. Зачекай трохи й спробуй ще раз.";
      break;
    }
    default:
      message = status >= 500
        ? "Помилка сервера. Спробуй ще раз трохи пізніше."
        : `Щось пішло не так (код ${status}).`;
  }

  const error = new Error(message);
  error.status = status;
  return error;
}

// Спільна функція для ВСІХ запитів до API.
//  • сама додає заголовок Authorization: Bearer TOKEN (токен ніколи не йде в URL);
//  • обробляє помилки мережі та HTTP-статуси (200, 201, 204, 400, 401, 404, 409, 422, 429, 500);
//  • 204 / порожня відповідь → повертає null (JSON не читаємо);
//  • якщо захищений запит отримав 401 — токен видаляється, показується екран входу.
// Додаткові опції:
//  public: true      — запит без токена (реєстрація, вхід, GET /)
//  keepSession: true — не виходити автоматично при 401 (наприклад, під час виходу)
async function apiRequest(path, options = {}) {
  const { public: isPublic = false, keepSession = false, ...fetchOptions } = options;

  const headers = new Headers(fetchOptions.headers || {});
  if (!isPublic && auth.token) headers.set("Authorization", `Bearer ${auth.token}`);
  fetchOptions.headers = headers;

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, fetchOptions);
  } catch (_) {
    // fetch кидає помилку, коли сервер недоступний (вимкнений backend, CORS тощо)
    const err = new Error("Немає зв'язку з сервером. Перевір, чи запущено FastAPI за адресою " + API_URL);
    err.isNetwork = true;
    throw err;
  }

  if (!response.ok) {
    const error = await buildHttpError(response, isPublic);
    if (response.status === 401 && !isPublic && !keepSession) {
      handleSessionExpired(); // токен недійсний → назад на екран входу
      error.handled = true;   // повідомлення вже показано, дублювати не треба
    }
    throw error;
  }

  // 204 No Content — успіх без тіла (наприклад, DELETE або logout)
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch (_) { return null; }
}

// Показує помилку у toast (якщо її ще не показано) і, якщо предмета вже немає
// на сервері (404), тихо оновлює список, щоб "застарілу" картку прибрати.
function reportError(error) {
  if (error.handled) return;
  showToast(error.message, "error");
  if (error.status === 404 && auth.token) refreshInventory();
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
const apiCheck   = ()         => apiRequest("/", { public: true });                                        // GET /
const apiRegister = (u, p)    => apiRequest(AUTH_PATHS.register, { ...jsonOptions("POST", { username: u, password: p }), public: true }); // POST реєстрація
const apiLogin    = (u, p)    => apiRequest(AUTH_PATHS.login,    { ...jsonOptions("POST", { username: u, password: p }), public: true }); // POST вхід
const apiMe       = ()        => apiRequest(AUTH_PATHS.me);                                                // GET /me/
const apiLogout   = ()        => apiRequest(AUTH_PATHS.logout, { method: "POST", keepSession: true });     // POST /logout/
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
    if (error.handled) return; // 401: сесію завершено, екран входу вже показано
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
    if (!error.handled) showToast("Зміни збережено, але список не оновився: " + error.message, "error");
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
    reportError(error);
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
    reportError(error);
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
    reportError(error);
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
    if (error.status === 400) {
      // Сервер не дозволив використати предмет (кількість уже 0)
      showToast("Предмет закінчився!", "error");
      refreshInventory();
    } else {
      reportError(error);
    }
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
    reportError(error);
  } finally {
    setButtonBusy(deleteConfirmBtn, false);
    $("delete-cancel-btn").disabled = false;
  }
}

// ---------------------------------------------------------
// 9. КОЛЕСО ФОРТУНИ
// Правило: випадковість визначає JavaScript (rollPrize), а колесо лише
// показує результат — воно зупиняється на секторі саме цієї рідкості.
// Порядок кожного обертання:
//   1) визначаємо предмет  2) зберігаємо його через POST /inventory/
//   3) крутимо колесо до потрібного сектора  4) показуємо виграш
// ---------------------------------------------------------

// Порядок секторів за годинниковою стрілкою (від покажчика зверху)
const RARITY_ORDER = ["common", "uncommon", "rare", "epic", "legendary"];
const SECTOR_ANGLE = 360 / RARITY_ORDER.length;

// Шанси випадіння, % (сума = 100)
const RARITY_CHANCES = { common: 45, uncommon: 25, rare: 16, epic: 10, legendary: 4 };

// Кольори секторів і конфетті
const RARITY_COLORS = {
  common: "#9aa3b5", uncommon: "#4ade80", rare: "#4aa8ff", epic: "#b266ff", legendary: "#ffc83a",
};

// Вбудований каталог предметів для колеса (quantity завжди 1)
const WHEEL_POOL = {
  common: [
    { name: "Дерев'яний меч",   emoji: "🗡️", description: "Простий тренувальний меч для юних героїв." },
    { name: "Кам'яна сокира",   emoji: "🪓", description: "Важка сокира, висічена з міцного каменю." },
    { name: "Маленьке зілля",   emoji: "🧪", description: "Трохи відновлює здоров'я." },
    { name: "Старий щит",       emoji: "🛡️", description: "Потертий, але ще надійний щит." },
    { name: "Шкіряний шолом",   emoji: "⛑️", description: "Легкий шолом із міцної шкіри." },
    { name: "Хлібна пайка",     emoji: "🍞", description: "Смачна їжа для довгої подорожі." },
    { name: "Міцна мотузка",    emoji: "🪢", description: "Стане в пригоді в будь-якому поході." },
    { name: "Дорожній факел",   emoji: "🔥", description: "Освітлює темні печери." },
  ],
  uncommon: [
    { name: "Залізний меч",      emoji: "⚔️", description: "Надійний клинок із гартованого заліза." },
    { name: "Срібний амулет",    emoji: "📿", description: "Захищає власника від дрібних чар." },
    { name: "Зілля сили",        emoji: "⚗️", description: "Робить руки сильними на кілька хвилин." },
    { name: "Мисливський лук",   emoji: "🏹", description: "Точний лук для далеких пострілів." },
    { name: "Бронзовий щит",     emoji: "🛡️", description: "Блискучий щит, що витримує сильні удари." },
    { name: "Мапа скарбів",      emoji: "🗺️", description: "На ній позначено щось цікаве!" },
    { name: "Ключ від скрині",   emoji: "🗝️", description: "Відчиняє старі скрині в підземеллях." },
    { name: "Яблуко бадьорості", emoji: "🍎", description: "Додає сил для нових пригод." },
  ],
  rare: [
    { name: "Крижаний меч",        emoji: "❄️", description: "Клинок, що вкриває ворогів інеєм." },
    { name: "Магічний посох",      emoji: "🪄", description: "Посилює будь-які закляття." },
    { name: "Зілля дракона",       emoji: "🧪", description: "Дарує силу й відвагу дракона." },
    { name: "Перстень швидкості",  emoji: "💍", description: "Той, хто його носить, біжить як вітер." },
    { name: "Кристал магії",       emoji: "💎", description: "Кристал, що світиться чистою магією." },
    { name: "Плащ-невидимка",      emoji: "🧥", description: "Робить героя непомітним для ворогів." },
    { name: "Книга заклять",       emoji: "📖", description: "Містить десятки давніх чаклунських формул." },
    { name: "Золотий ключ",        emoji: "🔑", description: "Відчиняє найсекретніші двері." },
  ],
  epic: [
    { name: "Меч блискавки",     emoji: "⚡", description: "Кожен удар супроводжується громом." },
    { name: "Посох вогню",       emoji: "🔥", description: "Викликає полум'я за помахом руки." },
    { name: "Броня фенікса",     emoji: "🦅", description: "Вогняна броня, що лікує свого власника." },
    { name: "Амулет безсмертя",  emoji: "🧿", description: "Один раз рятує від поразки." },
    { name: "Темний артефакт",   emoji: "🔮", description: "Таємничий предмет із темної магії." },
    { name: "Чоботи вітру",      emoji: "👢", description: "Дозволяють майже літати над землею." },
    { name: "Гримуар магів",     emoji: "📕", description: "Заборонена книга найсильніших чаклунів." },
    { name: "Лук зірок",         emoji: "🌠", description: "Стріли з нього летять, як падаючі зорі." },
  ],
  legendary: [
    { name: "Меч дракона",            emoji: "🐲", description: "Легендарний клинок, викутий у вогні дракона." },
    { name: "Корона короля",          emoji: "👑", description: "Той, хто її носить, керує цілим королівством." },
    { name: "Серце фенікса",          emoji: "❤️", description: "Б'ється вогнем і воскрешає героя." },
    { name: "Клинок часу",            emoji: "⏳", description: "Може на мить зупинити час." },
    { name: "Кристал нескінченності", emoji: "💠", description: "Дає владу над усіма стихіями." },
    { name: "Крила світла",           emoji: "👼", description: "Піднімають героя до самих хмар." },
    { name: "Щит титана",             emoji: "🏛️", description: "Його не пробити жодною зброєю." },
    { name: "Зоряна палиця",          emoji: "🌟", description: "У ній ховається сила цілого сузір'я." },
  ],
};

// Резервний предмет — якщо раптом каталог порожній (щоб ніколи не було помилки)
const FALLBACK_PRIZE = {
  name: "Загадкова скриня", emoji: "🎁", rarity: "common", quantity: 1,
  description: "Невеликий сюрприз від колеса фортуни.",
};

// Стан колеса (тільки в межах поточного сеансу сторінки)
const wheelState = {
  busy: false,                 // true, поки колесо крутиться — блокує повторний запуск
  angle: 0,                    // накопичений кут повороту колеса
  count: 1,                    // вибрана кількість обертань
  spins: 0,                    // усього успішних обертань
  counts: { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0 },
  history: [],                 // історія виграшів (не зберігається між сеансами)
};

const wheelEl = $("wheel");
const wheelWrap = $("wheel-wrap");
const spinBtn = $("spin-btn");
const wheelHub = $("wheel-hub");
const prizeModal = $("prize-modal");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// --- Випадковість (єдине місце, де вибирається результат) ---

// Обирає рідкість за шансами. Якщо для рідкості немає предметів — її шанс
// автоматично перерозподіляється між наявними категоріями.
function rollRarity() {
  const available = RARITY_ORDER.filter((r) => (WHEEL_POOL[r] || []).length > 0);
  if (available.length === 0) return null;
  const total = available.reduce((sum, r) => sum + RARITY_CHANCES[r], 0);
  let roll = Math.random() * total;
  for (const r of available) {
    roll -= RARITY_CHANCES[r];
    if (roll < 0) return r;
  }
  return available[available.length - 1];
}

// Визначає виграш: рідкість → випадковий предмет цієї рідкості
function rollPrize() {
  const rarity = rollRarity();
  if (!rarity) return { ...FALLBACK_PRIZE };
  const pool = WHEEL_POOL[rarity];
  const base = pool[Math.floor(Math.random() * pool.length)];
  return { name: base.name, description: base.description, quantity: 1, rarity, emoji: base.emoji };
}

// --- Збереження виграшу в SQLite через FastAPI (POST /inventory/) ---
// Емодзі в backend не відправляємо — лише поля name, description, quantity, rarity.
async function saveWinning(prize) {
  const created = await apiCreate({
    name: prize.name,
    description: prize.description,
    quantity: prize.quantity,
    rarity: prize.rarity,
  });
  return { ...prize, id: created && created.id !== undefined ? created.id : "—" };
}

// --- Побудова колеса ---
function buildWheel() {
  const stops = RARITY_ORDER.map((r, i) => `${RARITY_COLORS[r]} ${i * SECTOR_ANGLE}deg ${(i + 1) * SECTOR_ANGLE}deg`);
  wheelEl.style.background = `conic-gradient(from 0deg, ${stops.join(", ")})`;

  wheelEl.innerHTML = RARITY_ORDER.map((r, i) => `
    <div class="wheel__divider" style="transform: rotate(${i * SECTOR_ANGLE}deg)"></div>
    <div class="wheel__label" style="transform: rotate(${i * SECTOR_ANGLE + SECTOR_ANGLE / 2}deg)">
      <span><i class="fa-solid ${RARITY_INFO[r].icon}"></i>${RARITY_INFO[r].label}</span>
    </div>`).join("");

  // Шанси випадіння
  $("chances-list").innerHTML = RARITY_ORDER.map((r) => `
    <li class="rar-${r}">
      <span class="chances__name">${RARITY_INFO[r].label}</span>
      <div class="chances__bar"><span style="width:${RARITY_CHANCES[r]}%"></span></div>
      <span class="chances__pct">${RARITY_CHANCES[r]}%</span>
    </li>`).join("");
}

// --- Анімація колеса до сектора потрібної рідкості ---
function animateWheelTo(rarity, fast) {
  return new Promise((resolve) => {
    const index = RARITY_ORDER.indexOf(rarity);
    // Випадкова точка всередині сектора (але не ближче 14° до краю)
    const spot = index * SECTOR_ANGLE + SECTOR_ANGLE / 2 + (Math.random() - 0.5) * (SECTOR_ANGLE - 28);
    // Точка колеса на куті "spot" після повороту R опиняється на (spot + R).
    // Покажчик зверху (0°), тому треба (spot + R) ≡ 0 (mod 360).
    const targetMod = (360 - (spot % 360)) % 360;
    const currentMod = ((wheelState.angle % 360) + 360) % 360;
    const delta = (targetMod - currentMod + 360) % 360;
    wheelState.angle += (fast ? 4 : 6) * 360 + delta;

    const duration = fast ? 3200 : 5000;
    wheelEl.style.transition = `transform ${duration}ms cubic-bezier(0.12, 0.6, 0.1, 1)`;
    wheelEl.style.transform = `rotate(${wheelState.angle}deg)`;

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      wheelEl.removeEventListener("transitionend", onEnd);
      resolve();
    };
    const onEnd = (e) => { if (e.target === wheelEl && e.propertyName === "transform") finish(); };
    wheelEl.addEventListener("transitionend", onEnd);
    setTimeout(finish, duration + 400); // запасний варіант, якщо transitionend не спрацює
  });
}

// --- Конфетті та частинки (canvas) ---
const confetti = { canvas: $("confetti-canvas"), parts: [], raf: null };

function launchConfetti(amount, colors, origin) {
  const c = confetti.canvas;
  c.width = window.innerWidth;
  c.height = window.innerHeight;
  const ox = origin ? origin.x : c.width / 2;
  const oy = origin ? origin.y : c.height * 0.3;
  for (let i = 0; i < amount; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 4 + Math.random() * 10;
    confetti.parts.push({
      x: ox, y: oy,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 5,
      size: 5 + Math.random() * 7, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      color: colors[Math.floor(Math.random() * colors.length)],
      round: Math.random() < 0.35, life: 0, max: 90 + Math.random() * 70,
    });
  }
  if (!confetti.raf) confetti.raf = requestAnimationFrame(tickConfetti);
}

function tickConfetti() {
  const c = confetti.canvas;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  confetti.parts = confetti.parts.filter((p) => p.life < p.max && p.y < c.height + 40);
  for (const p of confetti.parts) {
    p.life++;
    p.vy += 0.28; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
    ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2); ctx.fill(); }
    else ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  confetti.raf = confetti.parts.length ? requestAnimationFrame(tickConfetti) : null;
  if (!confetti.raf) ctx.clearRect(0, 0, c.width, c.height);
}

// Палітра конфетті для рідкості
function confettiColors(rarity) {
  if (rarity === "legendary") return ["#ffc83a", "#ffe08a", "#ff7a3b", "#ffffff"];
  return [RARITY_COLORS[rarity], "#ffffff", "#ffe08a"];
}
const CONFETTI_AMOUNT = { common: 0, uncommon: 20, rare: 45, epic: 100, legendary: 240 };

// --- Реакція на виграш одного обертання ---
function celebrateSpin(prize, withBurst) {
  // Світіння колеса кольором рідкості та "удар" покажчика
  wheelWrap.style.setProperty("--glowc", RARITY_COLORS[prize.rarity]);
  wheelWrap.classList.remove("is-glow");
  void wheelWrap.offsetWidth; // перезапуск анімації
  wheelWrap.classList.add("is-glow");
  const pointer = $("wheel-pointer");
  pointer.classList.remove("is-hit");
  void pointer.offsetWidth;
  pointer.classList.add("is-hit");

  if (withBurst && !prefersReducedMotion()) {
    const rect = wheelWrap.getBoundingClientRect();
    const amount = Math.max(12, Math.round(CONFETTI_AMOUNT[prize.rarity] / 2));
    launchConfetti(amount, confettiColors(prize.rarity), { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }

  // Підпис під колесом
  const last = $("wheel-last");
  last.hidden = false;
  last.className = `wheel-last rar-${prize.rarity}`;
  last.innerHTML = `<span class="wheel-last__emoji">${escapeHtml(prize.emoji)}</span>
    <span>Випало: ${escapeHtml(prize.name)} · <span style="color:var(--c)">${RARITY_INFO[prize.rarity].label}</span></span>`;
}

// --- Історія та статистика колеса ---
function registerWin(prize) {
  wheelState.spins += 1;
  wheelState.counts[prize.rarity] += 1;
  wheelState.history.unshift({ ...prize, time: new Date().toLocaleTimeString("uk-UA") });
  if (wheelState.history.length > 100) wheelState.history.pop();
  renderWheelStats();
  renderHistory();
}

function renderWheelStats() {
  document.querySelectorAll("[data-wstat]").forEach((el) => {
    const key = el.dataset.wstat;
    el.textContent = key === "spins" ? wheelState.spins : wheelState.counts[key];
  });
}

function renderHistory() {
  const list = $("history-list");
  if (wheelState.history.length === 0) {
    list.innerHTML = '<li class="history__empty">Поки порожньо — крутни колесо!</li>';
    return;
  }
  list.innerHTML = wheelState.history.map((h) => `
    <li class="rar-${h.rarity}">
      <span class="history__emoji">${escapeHtml(h.emoji)}</span>
      <span class="history__name">${escapeHtml(h.name)}<small>${RARITY_INFO[h.rarity].label}</small></span>
      <span class="history__time">${escapeHtml(h.time)}</span>
    </li>`).join("");
}

// --- Блокування інтерфейсу під час обертання ---
function setWheelBusy(busy) {
  wheelState.busy = busy;
  spinBtn.disabled = busy;
  wheelHub.disabled = busy;
  document.querySelectorAll(".spin-opt").forEach((b) => (b.disabled = busy));
  $("spin-btn-text").textContent = busy ? "Колесо крутиться..." : `Крутити колесо ×${wheelState.count}`;
}

function setSpinCount(count) {
  wheelState.count = count;
  document.querySelectorAll(".spin-opt").forEach((b) => {
    const active = Number(b.dataset.count) === count;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-checked", String(active));
  });
  $("spin-btn-text").textContent = `Крутити колесо ×${count}`;
}

// --- Головна функція: запуск x1 / x2 / x5 / x10 (обертання йдуть ПО ЧЕРЗІ) ---
async function startSpin() {
  if (wheelState.busy) return; // захист від повторного запуску
  const total = wheelState.count;
  const results = [];
  let failure = null;

  setWheelBusy(true);
  $("wheel-last").hidden = true;

  try {
    for (let i = 0; i < total; i++) {
      $("wheel-progress").textContent = total > 1 ? `Обертання ${i + 1} з ${total}...` : "Колесо крутиться...";

      const prize = rollPrize();               // 1. JS визначає рідкість і предмет
      const saved = await saveWinning(prize);  // 2. зберігаємо в SQLite (кине помилку — виграшу не буде)
      await animateWheelTo(saved.rarity, total > 1); // 3. колесо зупиняється на секторі саме цієї рідкості
      registerWin(saved);                      // 4. історія + статистика
      celebrateSpin(saved, total > 1);
      results.push(saved);

      if (i < total - 1) await sleep(prefersReducedMotion() ? 100 : 900); // пауза, щоб побачити результат
    }
  } catch (error) {
    failure = error;
    if (!error.handled) showToast(`Не вдалося зберегти предмет: ${error.message}`, "error");
  } finally {
    setWheelBusy(false);
    $("wheel-progress").textContent = failure
      ? "Обертання зупинено через помилку. Спробуй ще раз!"
      : "Готово! Крути ще — це безкоштовно!";
  }

  if (results.length > 0 && auth.token) { // якщо сесію завершено під час обертання — модалку не показуємо
    showPrizeModal(results, failure, total);
    await refreshInventory(); // оновлюємо інвентар після завершення всіх обертань
  }
}

// --- Модальне вікно з результатом ---
function showPrizeModal(results, failure, requested) {
  const best = results.reduce((a, b) => (RARITY_ORDER.indexOf(b.rarity) > RARITY_ORDER.indexOf(a.rarity) ? b : a)).rarity;
  const box = $("prize-box");
  RARITY_ORDER.forEach((r) => box.classList.remove(`rar-${r}`));
  box.classList.add(`rar-${best}`);
  box.classList.toggle("modal__box--single", results.length === 1);

  let html;
  if (results.length === 1) {
    const p = results[0];
    html = `
      <div class="prize prize--${p.rarity}">
        <div class="prize__rays"></div>
        <h2 class="prize__title">ВІТАЄМО! ТИ ОТРИМАВ ПРЕДМЕТ!</h2>
        <div class="prize__emoji">${escapeHtml(p.emoji)}</div>
        <span class="badge">${RARITY_INFO[p.rarity].label}</span>
        <h3 class="prize__name">${escapeHtml(p.name)}</h3>
        <p class="prize__desc">${escapeHtml(p.description)}</p>
        <div class="view__meta">
          <div class="meta"><span>Кількість</span><strong>×${p.quantity}</strong></div>
          <div class="meta"><span>ID предмета</span><strong>#${escapeHtml(p.id)}</strong></div>
        </div>
        <button class="btn btn--primary btn--big" type="button" data-close>Чудово!</button>
      </div>`;
  } else {
    const chips = RARITY_ORDER
      .map((r) => ({ r, n: results.filter((p) => p.rarity === r).length }))
      .filter((x) => x.n > 0)
      .map((x) => `<span class="prize__chip rar-${x.r}">${RARITY_INFO[x.r].label} ×${x.n}</span>`).join("");
    const cards = results.map((p, i) => `
      <div class="prize-card prize-card--${p.rarity} rar-${p.rarity}" style="animation-delay:${Math.min(i * 0.12, 1.4)}s">
        <span class="prize-card__emoji">${escapeHtml(p.emoji)}</span>
        <span class="prize-card__name">${escapeHtml(p.name)}</span>
        <span class="badge">${RARITY_INFO[p.rarity].label}</span>
      </div>`).join("");
    const warn = failure
      ? `<p class="prize__warn"><i class="fa-solid fa-triangle-exclamation"></i> Збережено ${results.length} із ${requested}. ${escapeHtml(failure.message)}</p>`
      : "";
    html = `
      <div class="prize prize--${best}">
        <div class="prize__rays"></div>
        <h2 class="prize__title">ВІТАЄМО! ТИ ОТРИМАВ ПРЕДМЕТИ!</h2>
        <div class="prize__summary">${chips}</div>
        ${warn}
        <div class="prize-grid">${cards}</div>
        <button class="btn btn--primary btn--big" type="button" data-close>Чудово!</button>
      </div>`;
  }

  $("prize-content").innerHTML = html;
  openModal(prizeModal);

  // Ефекти залежно від найкращої рідкості
  if (!prefersReducedMotion() && CONFETTI_AMOUNT[best] > 0) {
    launchConfetti(CONFETTI_AMOUNT[best], confettiColors(best));
    if (best === "legendary") {
      setTimeout(() => launchConfetti(160, confettiColors(best), { x: window.innerWidth * 0.2, y: window.innerHeight * 0.4 }), 350);
      setTimeout(() => launchConfetti(160, confettiColors(best), { x: window.innerWidth * 0.8, y: window.innerHeight * 0.4 }), 700);
    }
  }
}

function initWheel() {
  buildWheel();
  renderWheelStats();
  renderHistory();
  setSpinCount(1);

  spinBtn.addEventListener("click", startSpin);
  wheelHub.addEventListener("click", startSpin);
  $("spin-picker").addEventListener("click", (e) => {
    const opt = e.target.closest(".spin-opt");
    if (opt && !wheelState.busy) setSpinCount(Number(opt.dataset.count));
  });
}

// ---------------------------------------------------------
// 10. АВТОРИЗАЦІЯ: реєстрація, вхід, вихід, перевірка сесії
// Вхід/вихід лише керують токеном. Сам доступ до предметів перевіряє
// сервер: без дійсного токена він повертає 401 (див. apiRequest).
// ---------------------------------------------------------
const bootScreen = $("boot-screen");
const authScreen = $("auth-screen");
const appEl = $("app");
const loginForm = $("login-form");
const registerForm = $("register-form");
const logoutModal = $("logout-modal");
const logoutConfirmBtn = $("logout-confirm-btn");

let authBusy = false;       // true, поки виконується запит входу/реєстрації
let logoutMode = "logout";  // "logout" або "switch" (змінити акаунт)

// Показує один із трьох екранів: "boot" | "auth" | "app"
function showScreen(name) {
  bootScreen.hidden = name !== "boot";
  authScreen.hidden = name !== "auth";
  appEl.hidden = name !== "app";
  window.scrollTo(0, 0);
}

// Повністю очищає дані попереднього користувача (інвентар, колесо, фільтри, вікна),
// щоб після зміни акаунта не лишилося нічого чужого.
function resetSessionState() {
  allItems = [];
  seenIds.clear();
  pendingIds.clear();
  newItemId = null;
  flash = null;
  editingId = null;
  deleteTargetId = null;

  searchInput.value = "";
  rarityFilter.value = "all";
  sortSelect.value = "default";
  renderStats();
  setView("loading");

  // Колесо: історія та статистика належать поточному сеансу користувача
  wheelState.spins = 0;
  Object.keys(wheelState.counts).forEach((r) => (wheelState.counts[r] = 0));
  wheelState.history = [];
  renderWheelStats();
  renderHistory();
  $("wheel-last").hidden = true;
  $("wheel-progress").textContent = "Обери кількість обертань і натисни «Крутити»";

  [itemModal, viewModal, deleteModal, prizeModal, logoutModal].forEach(closeModal);
}

// Сервер відповів 401 на захищений запит: токен недійсний або прострочений
function handleSessionExpired() {
  if (!auth.token) return; // уже вийшли (кілька запитів могли отримати 401 одночасно)
  clearAuth();
  resetSessionState();
  showAuthScreen("login");
  showToast("Сесію завершено. Увійди знову.", "info");
}

// ---- Швидкий вибір акаунта: зберігаємо лише ІМЕНА (без паролів і токенів) ----
function getRecentUsers() {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_RECENT) || "[]");
    return Array.isArray(list) ? list.filter((n) => typeof n === "string" && USERNAME_RE.test(n)).slice(0, 5) : [];
  } catch (_) { return []; }
}

function rememberUser(name) {
  const list = [name, ...getRecentUsers().filter((n) => n !== name)].slice(0, 5);
  try { localStorage.setItem(STORAGE_RECENT, JSON.stringify(list)); } catch (_) { /* ігноруємо */ }
}

function renderRecentUsers() {
  const names = getRecentUsers();
  $("recent-accounts").hidden = names.length === 0;
  $("recent-chips").innerHTML = names.map((n) =>
    `<button type="button" class="chip" data-user="${escapeHtml(n)}"><i class="fa-solid fa-user"></i> ${escapeHtml(n)}</button>`
  ).join("");
}

// ---- Форми: помилки та вкладки ----
function setAuthFieldError(inputId, errId, message) {
  $(errId).textContent = message;
  $(inputId).closest(".form-group").classList.toggle("invalid", Boolean(message));
}

function clearAuthErrors() {
  authScreen.querySelectorAll(".form-error").forEach((el) => (el.textContent = ""));
  authScreen.querySelectorAll(".form-group.invalid").forEach((el) => el.classList.remove("invalid"));
  authScreen.querySelectorAll(".auth__banner").forEach((el) => (el.hidden = true));
}

// Банер із повідомленням у формі: type = "error" | "success"
function showAuthBanner(form, message, type = "error") {
  const banner = $(`${form}-banner`);
  banner.textContent = message;
  banner.className = `auth__banner auth__banner--${type}`;
  banner.hidden = false;
}

function setAuthTab(tab) {
  authScreen.querySelectorAll(".auth__tab").forEach((b) => {
    const active = b.dataset.authTab === tab;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-selected", String(active));
  });
  loginForm.hidden = tab !== "login";
  registerForm.hidden = tab !== "register";
  clearAuthErrors();
  renderRecentUsers();
  setTimeout(() => $(tab === "login" ? "login-username" : "reg-username").focus(), 50);
}

// Показує екран входу з чистими полями (за потреби підставляє логін)
function showAuthScreen(tab = "login", username = "") {
  loginForm.reset();
  registerForm.reset();
  authScreen.querySelectorAll("[data-toggle-pass]").forEach((btn) => setPasswordVisible(btn, false));
  showScreen("auth");
  setAuthTab(tab);
  if (username) $("login-username").value = username;
}

function setPasswordVisible(button, visible) {
  const input = $(button.dataset.togglePass);
  input.type = visible ? "text" : "password";
  button.querySelector("i").className = visible ? "fa-solid fa-eye-slash" : "fa-solid fa-eye";
  button.setAttribute("aria-label", visible ? "Сховати пароль" : "Показати пароль");
}

// ---- Валідація (як вимагає API) ----
function validateUsername(value) {
  if (!value) return "Вкажи логін.";
  if (!USERNAME_RE.test(value)) return "Логін: 3–30 символів, лише латинські літери, цифри та _.";
  return "";
}

function validatePassword(value) {
  if (!value) return "Вкажи пароль.";
  if (value.length < PASSWORD_MIN) return `Пароль має містити щонайменше ${PASSWORD_MIN} символів.`;
  if (value.length > PASSWORD_MAX) return `Пароль не може бути довшим за ${PASSWORD_MAX} символів.`;
  return "";
}

const SPINNER_HTML = (text) => `<i class="fa-solid fa-spinner fa-spin"></i> ${text}`;

// ---- Вхід ----
async function handleLogin(event) {
  event.preventDefault();
  if (authBusy) return; // захист від повторного натискання
  clearAuthErrors();

  const username = $("login-username").value.trim();
  const password = $("login-password").value;
  const userError = validateUsername(username);
  const passError = validatePassword(password);
  setAuthFieldError("login-username", "err-login-username", userError);
  setAuthFieldError("login-password", "err-login-password", passError);
  if (userError || passError) return;

  authBusy = true;
  setButtonBusy($("login-btn"), true, SPINNER_HTML("Входимо..."));
  try {
    // Сервер повертає { access_token, token_type, username }
    const data = await apiLogin(username, password);
    if (!data || !data.access_token) throw new Error("Сервер не повернув токен входу. Спробуй ще раз.");
    completeLogin(data, username);
  } catch (error) {
    showAuthBanner("login", error.message);
  } finally {
    authBusy = false;
    setButtonBusy($("login-btn"), false);
  }
}

// Зберігає сесію й відкриває застосунок
function completeLogin(data, typedName) {
  const name = typeof data.username === "string" && data.username ? data.username : typedName;
  saveAuth(data.access_token, name);
  rememberUser(name);
  loginForm.reset();
  resetSessionState(); // перед завантаженням даних нового користувача
  showApp();
  showToast(`Ласкаво просимо, ${name}!`, "success");
}

// ---- Реєстрація ----
async function handleRegister(event) {
  event.preventDefault();
  if (authBusy) return;
  clearAuthErrors();

  const username = $("reg-username").value.trim();
  const password = $("reg-password").value;
  const confirm = $("reg-confirm").value;
  const userError = validateUsername(username);
  const passError = validatePassword(password);
  const confirmError = !passError && password !== confirm ? "Паролі не збігаються." : "";
  setAuthFieldError("reg-username", "err-reg-username", userError);
  setAuthFieldError("reg-password", "err-reg-password", passError);
  setAuthFieldError("reg-confirm", "err-reg-confirm", confirmError);
  if (userError || passError || confirmError) return;

  authBusy = true;
  setButtonBusy($("register-btn"), true, SPINNER_HTML("Створюємо акаунт..."));
  try {
    await apiRegister(username, password);
    // Успіх: переходимо на вхід, підставляємо логін (пароль користувач вводить сам)
    registerForm.reset();
    setAuthTab("login");
    $("login-username").value = username;
    showAuthBanner("login", "Реєстрацію завершено! Тепер увійди у свій акаунт.", "success");
    showToast("Акаунт створено! Тепер можна увійти.", "success");
    setTimeout(() => $("login-password").focus(), 60);
  } catch (error) {
    if (error.status === 409) setAuthFieldError("reg-username", "err-reg-username", "Цей логін уже зайнятий.");
    showAuthBanner("register", error.message);
  } finally {
    authBusy = false;
    setButtonBusy($("register-btn"), false);
  }
}

// ---- Застосунок після входу ----
function showApp() {
  showScreen("app");
  $("current-username").textContent = auth.username || "Гравець";
  loadInventory();
}

// ---- Вихід / зміна акаунта (з підтвердженням) ----
function openLogoutModal(mode) {
  if (wheelState.busy) {
    showToast("Зачекай, поки колесо зупиниться.", "info");
    return;
  }
  logoutMode = mode;
  const name = auth.username || "поточного акаунта";
  if (mode === "switch") {
    $("logout-title").textContent = "Змінити акаунт?";
    $("logout-text").textContent = `Ти вийдеш з акаунта ${name} і зможеш увійти в інший. Твої предмети збережуться на сервері.`;
  } else {
    $("logout-title").textContent = "Вийти з акаунта?";
    $("logout-text").textContent = `Ти впевнений, що хочеш вийти з акаунта ${name}? Твої предмети збережуться на сервері.`;
  }
  openModal(logoutModal);
}

async function confirmLogout() {
  if (logoutConfirmBtn.disabled) return;
  setButtonBusy(logoutConfirmBtn, true, SPINNER_HTML("Виходимо..."));
  $("logout-cancel-btn").disabled = true;

  let serverProblem = false;
  try {
    await apiLogout(); // POST /logout/ — сервер анулює токен
  } catch (error) {
    // 401 означає, що токен уже недійсний — це нормально. Інакше повідомимо про проблему.
    serverProblem = error.status !== 401;
  } finally {
    setButtonBusy(logoutConfirmBtn, false);
    $("logout-cancel-btn").disabled = false;
  }

  // Локальні дані авторизації очищаємо завжди
  const mode = logoutMode;
  clearAuth();
  resetSessionState();
  showAuthScreen("login");
  showToast(mode === "switch" ? "Обери інший акаунт або створи новий." : "Ти вийшов з акаунта. До зустрічі!", "success");
  if (serverProblem) showToast("Сервер не підтвердив вихід, але на цьому пристрої ти вже вийшов.", "info");
}

// ---- Запуск: перевірка збереженої сесії через GET /me/ ----
async function initAuth() {
  loadStoredAuth();

  // Події екрана входу
  authScreen.querySelectorAll(".auth__tab").forEach((b) =>
    b.addEventListener("click", () => { if (!authBusy) setAuthTab(b.dataset.authTab); }));
  loginForm.addEventListener("submit", handleLogin);
  registerForm.addEventListener("submit", handleRegister);
  authScreen.addEventListener("click", (e) => {
    const toggle = e.target.closest("[data-toggle-pass]");
    if (toggle) setPasswordVisible(toggle, $(toggle.dataset.togglePass).type === "password");
    const chip = e.target.closest(".chip[data-user]");
    if (chip) { $("login-username").value = chip.dataset.user; $("login-password").focus(); }
  });

  // Події панелі користувача та вікна виходу
  $("logout-btn").addEventListener("click", () => openLogoutModal("logout"));
  $("switch-account-btn").addEventListener("click", () => openLogoutModal("switch"));
  logoutConfirmBtn.addEventListener("click", confirmLogout);

  if (!auth.token) {
    showAuthScreen("login");
    return;
  }

  showScreen("boot");
  try {
    const me = await apiMe(); // GET /me/ — токен додається автоматично
    if (me && typeof me.username === "string" && me.username) saveAuth(auth.token, me.username);
    resetSessionState();
    showApp();
  } catch (error) {
    if (error.handled) return; // 401: токен видалено, екран входу вже показано
    // Сервер недоступний чи інша помилка: токен залишаємо, застосунок покаже помилку з кнопкою повтору
    resetSessionState();
    showApp();
  }
}

// ---------------------------------------------------------
// 11. ПОДІЇ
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
    [itemModal, viewModal, deleteModal, prizeModal, logoutModal].forEach(closeModal);
  }
});

// ---------------------------------------------------------
// 12. СТАРТ
// ---------------------------------------------------------
initWheel();
initAuth(); // перевіряє збережений токен: або показує інвентар, або екран входу
