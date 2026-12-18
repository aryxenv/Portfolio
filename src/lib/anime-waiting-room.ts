export interface AnimeData {
  mal_id: number;
  title_english?: string;
  title?: string;
  status?: string;
  broadcast?: { day?: string; time?: string };
  images?: {
    jpg?: { image_url?: string };
    webp?: { image_url?: string };
  };
}

interface SavedAnime {
  input: string;
  title: string | null;
  cachedData?: AnimeData | null;
  cachedAt?: number;
}

interface TenraiResponse {
  data?: AnimeData[];
}

interface QueueEntry {
  id: string;
  taskFactory: (signal: AbortSignal) => Promise<Response>;
  priority: boolean;
  resolve: (data: unknown) => void;
  reject: (err: unknown) => void;
}

const STORAGE_KEY = "selectedAnimes";
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const activeTimers = new Map<
  string,
  { nextBroadcastDay: Date; element: HTMLElement }
>();
const renderedMalIds = new Set<number>();

let intervalId: ReturnType<typeof setInterval> | null = null;
let animeList: SavedAnime[] = [];
let requestQueue: AnimeRequestQueue | null = null;
let roomAbortController: AbortController | null = null;
let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

class AnimeRequestQueue {
  private delayMs: number;
  private queue: QueueEntry[] = [];
  private isProcessing = false;
  private lastRequestTime = 0;
  private isAborted = false;
  private currentAbortController: AbortController | null = null;

  constructor(delayMs = 350) {
    this.delayMs = delayMs;
  }

  enqueue<T>(
    id: string,
    taskFactory: (signal: AbortSignal) => Promise<Response>,
    priority = false,
  ): Promise<T> {
    if (this.isAborted) return Promise.reject(new Error("Queue aborted"));
    return new Promise<T>((resolve, reject) => {
      this.queue = this.queue.filter((item) => item.id !== id);
      const item: QueueEntry = {
        id,
        taskFactory,
        priority,
        resolve: resolve as (data: unknown) => void,
        reject,
      };
      if (priority) {
        this.queue.unshift(item);
      } else {
        this.queue.push(item);
      }
      void this.processNext();
    });
  }

  cancel(id: string) {
    this.queue = this.queue.filter((item) => item.id !== id);
  }

  abort() {
    this.isAborted = true;
    if (this.currentAbortController) {
      this.currentAbortController.abort();
      this.currentAbortController = null;
    }
    this.queue.forEach((item) => item.reject(new Error("Queue aborted")));
    this.queue = [];
    this.isProcessing = false;
  }

  private async processNext() {
    if (this.isProcessing || this.isAborted || this.queue.length === 0) return;
    this.isProcessing = true;

    while (this.queue.length > 0 && !this.isAborted) {
      const now = Date.now();
      const elapsed = now - this.lastRequestTime;
      if (elapsed < this.delayMs) {
        await new Promise((r) => setTimeout(r, this.delayMs - elapsed));
      }
      if (this.isAborted) break;

      const item = this.queue.shift();
      if (!item) break;

      try {
        const result = await this.executeWithRetry(item.taskFactory);
        this.lastRequestTime = Date.now();
        item.resolve(result);
      } catch (err) {
        this.lastRequestTime = Date.now();
        item.reject(err);
      }
    }

    this.isProcessing = false;
  }

  private async executeWithRetry(
    taskFactory: (signal: AbortSignal) => Promise<Response>,
    maxRetries = 3,
  ): Promise<unknown> {
    let attempt = 0;
    while (!this.isAborted) {
      attempt++;
      this.currentAbortController = new AbortController();
      const signal = this.currentAbortController.signal;

      try {
        const response = await taskFactory(signal);
        this.currentAbortController = null;

        if (response.status === 429) {
          if (attempt > maxRetries) {
            throw new Error(`Rate limit exceeded after ${maxRetries} retries`);
          }
          const retryHeader = response.headers.get("retry-after");
          const retrySec = retryHeader
            ? Math.max(parseFloat(retryHeader), 1)
            : 1;
          const waitTime = Math.round(retrySec * 1000 + 250 + attempt * 200);
          await new Promise((r) => setTimeout(r, waitTime));
          continue;
        }

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        return (await response.json()) as unknown;
      } catch (err: unknown) {
        this.currentAbortController = null;
        const isAbort =
          err instanceof Error &&
          (err.name === "AbortError" || err.message === "Queue aborted");
        if (this.isAborted || isAbort) throw err;
        if (attempt >= maxRetries) throw err;
        const waitTime = Math.min(1000 * Math.pow(2, attempt - 1), 5000);
        await new Promise((r) => setTimeout(r, waitTime));
      }
    }
    throw new Error("Aborted");
  }
}

function getNextDayOfWeek(date: Date, dayOfWeek: number) {
  const nextDay = new Date(date);
  nextDay.setDate(date.getDate() + ((dayOfWeek + 7 - date.getDay()) % 7));
  return nextDay;
}

function parseBroadcast(
  broadcast: { day?: string; time?: string } | null | undefined,
) {
  if (!broadcast?.day || !broadcast?.time) return null;
  const daysMap: Record<string, number> = {
    sunday: 0,
    sundays: 0,
    monday: 1,
    mondays: 1,
    tuesday: 2,
    tuesdays: 2,
    wednesday: 3,
    wednesdays: 3,
    thursday: 4,
    thursdays: 4,
    friday: 5,
    fridays: 5,
    saturday: 6,
    saturdays: 6,
  };
  const dayOfWeek = daysMap[broadcast.day.toLowerCase().trim()];
  if (dayOfWeek === undefined) return null;

  const nowDate = new Date(
    new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" }),
  );
  const nextBroadcastDay = getNextDayOfWeek(nowDate, dayOfWeek);

  const [broadcastHour = "0", broadcastMinute = "0"] =
    broadcast.time.split(":");
  nextBroadcastDay.setHours(
    parseInt(broadcastHour, 10),
    parseInt(broadcastMinute, 10),
    0,
    0,
  );

  if (nextBroadcastDay.getTime() <= nowDate.getTime()) {
    nextBroadcastDay.setDate(nextBroadcastDay.getDate() + 7);
  }

  const [thours = 0, tminutes = 0] = broadcast.time.split(":").map(Number);
  const date = new Date();
  date.setUTCHours(thours - 9, tminutes, 0, 0);

  const localTime = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(date);

  return {
    nextBroadcastDay,
    formattedDate: `${(nextBroadcastDay.getMonth() + 1).toString().padStart(2, "0")}/${nextBroadcastDay.getDate().toString().padStart(2, "0")}/${nextBroadcastDay.getFullYear()} - ${localTime}`,
  };
}

function updateTimers() {
  const nowDate = new Date(
    new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" }),
  );

  activeTimers.forEach((timerInfo) => {
    const { nextBroadcastDay, element } = timerInfo;
    const differenceMs = nextBroadcastDay.getTime() - nowDate.getTime();

    if (differenceMs > 0) {
      const differenceSeconds = Math.floor(differenceMs / 1000);
      const days = Math.floor(differenceSeconds / (60 * 60 * 24));
      const hours = Math.floor(
        (differenceSeconds % (60 * 60 * 24)) / (60 * 60),
      );
      const minutes = Math.floor((differenceSeconds % (60 * 60)) / 60);
      const seconds = differenceSeconds % 60;
      element.textContent = `${days}d ${hours}h ${minutes}m ${seconds}s`;
    } else {
      element.textContent = "0d 0h 0m 0s";
    }
  });
}

async function fetchAnimeInfo(
  animeName: string,
  priority = false,
): Promise<AnimeData | null> {
  if (!requestQueue) return null;
  const url = `https://api.tenrai.org/v1/anime?q=${encodeURIComponent(animeName)}&limit=1&order_by=end_date&sort=desc&type=tv`;
  const data = await requestQueue.enqueue<TenraiResponse>(
    animeName.toLowerCase(),
    (signal) => fetch(url, { signal }),
    priority,
  );
  if (data && Array.isArray(data.data) && data.data.length > 0) {
    return data.data[0] ?? null;
  }
  return null;
}

function escapeHTML(str: string): string {
  const escapes: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  };
  return str.replace(/[&<>'"]/g, (tag) => escapes[tag] ?? tag);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getSavedAnimes(): SavedAnime[] {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return [];
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item: unknown): SavedAnime | null => {
        if (typeof item === "string") {
          const trimmed = item.trim();
          return trimmed
            ? { input: trimmed, title: trimmed, cachedData: null, cachedAt: 0 }
            : null;
        }
        if (isRecord(item)) {
          const rawInput =
            typeof item.input === "string"
              ? item.input
              : typeof item.title === "string"
                ? item.title
                : "";
          const input = rawInput.trim();
          if (!input) return null;
          return {
            input,
            title: typeof item.title === "string" ? item.title : null,
            cachedData: isRecord(item.cachedData)
              ? (item.cachedData as unknown as AnimeData)
              : null,
            cachedAt: typeof item.cachedAt === "number" ? item.cachedAt : 0,
          };
        }
        return null;
      })
      .filter((item): item is SavedAnime => item !== null);
  } catch {
    return [];
  }
}

function persistAnimeList() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(animeList));
  } catch {
    // storage quota or private mode
  }
}

function showSearchFeedback(msg: string) {
  const feedback = document.getElementById("search-feedback");
  if (!feedback) return;
  feedback.textContent = msg;
  feedback.classList.add("visible");
  if (feedbackTimer) clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    feedback.classList.remove("visible");
  }, 3500);
}

function getSkeletonInnerCardHTML(index = 0) {
  const titleWidths = ["58%", "72%", "46%", "64%"];
  const width = titleWidths[index % titleWidths.length];
  return `
    <div class="main-info">
      <div class="skeleton-line skeleton-title" style="width: ${width};"></div>
      <div class="status-row">
        <div class="skeleton-line skeleton-status"></div>
        <div class="skeleton-line skeleton-link"></div>
      </div>
    </div>
    <div class="skeleton-line skeleton-timer"></div>
    <div class="skeleton-line skeleton-btn"></div>
  `;
}

function renderAnimeCard(
  card: HTMLElement,
  animeData: AnimeData,
  inputName: string,
) {
  const { mal_id, title_english, title, status, broadcast } = animeData;
  const displayTitle = title_english || title || inputName;

  card.className = "anime-item glow-card";
  card.removeAttribute("aria-hidden");
  card.id = `anime-card-${mal_id}`;
  card.dataset.input = inputName;
  card.dataset.malId = mal_id.toString();

  let statusText = status || "Unknown";
  let bCastInfo: ReturnType<typeof parseBroadcast> = null;

  if (status === "Currently Airing") {
    bCastInfo = parseBroadcast(broadcast);
    if (bCastInfo) {
      statusText = bCastInfo.formattedDate;
    }
  } else if (status === "Not yet aired") {
    statusText = "To be announced";
  }

  card.innerHTML = `
    <div class="main-info">
      <div class="name">${escapeHTML(displayTitle)}</div>
      <div class="status-row">
        <span class="status">${escapeHTML(statusText)}</span>
        <a href="https://myanimelist.net/anime/${mal_id}" target="_blank" rel="noopener noreferrer" class="mal-link">See Details (MAL)</a>
      </div>
    </div>
    <div class="timer" id="timer-${mal_id}">0d 0h 0m 0s</div>
    <button type="button" class="remove-btn" aria-label="Remove ${escapeHTML(displayTitle)}" data-input="${escapeHTML(inputName)}">
      <i class="bx bx-x"></i>
    </button>
  `;

  const timerEl = card.querySelector<HTMLElement>(`#timer-${mal_id}`);
  if (status === "Currently Airing" && bCastInfo && timerEl) {
    activeTimers.set(mal_id.toString(), {
      nextBroadcastDay: bCastInfo.nextBroadcastDay,
      element: timerEl,
    });
    updateTimers();
  } else {
    activeTimers.delete(mal_id.toString());
  }

  const removeBtn = card.querySelector(".remove-btn");
  removeBtn?.addEventListener("click", () =>
    handleRemove(inputName, mal_id.toString(), card),
  );
}

function renderErrorCard(
  card: HTMLElement,
  inputName: string,
  errorType: "not_found" | "network_error",
) {
  card.className = "anime-item anime-error-item glow-card";
  card.removeAttribute("aria-hidden");
  card.dataset.input = inputName;

  const isNotFound = errorType === "not_found";
  const message = isNotFound
    ? "Anime not found on MyAnimeList."
    : "Unable to load schedule (network / rate limit).";

  card.innerHTML = `
    <div class="main-info">
      <div class="name">${escapeHTML(inputName)}</div>
      <div class="status-row">
        <span class="status error-msg">${escapeHTML(message)}</span>
      </div>
    </div>
    <div class="error-actions">
      ${
        !isNotFound
          ? `<button type="button" class="retry-btn" aria-label="Retry loading ${escapeHTML(inputName)}" data-input="${escapeHTML(inputName)}">
              <i class="bx bx-refresh"></i>
            </button>`
          : ""
      }
      <button type="button" class="remove-btn" aria-label="Remove ${escapeHTML(inputName)}" data-input="${escapeHTML(inputName)}">
        <i class="bx bx-x"></i>
      </button>
    </div>
  `;

  const retryBtn = card.querySelector(".retry-btn");
  retryBtn?.addEventListener("click", () => {
    card.className = "anime-item glow-card skeleton-card";
    card.setAttribute("aria-hidden", "true");
    card.innerHTML = getSkeletonInnerCardHTML(0);
    void fetchAndBindCard(card, inputName, true);
  });

  const removeBtn = card.querySelector(".remove-btn");
  removeBtn?.addEventListener("click", () =>
    handleRemove(inputName, null, card),
  );
}

function handleRemove(
  inputName: string,
  malIdStr: string | null,
  card: HTMLElement,
) {
  card.classList.add("fade-out");
  setTimeout(() => {
    card.remove();
  }, 300);

  if (malIdStr) {
    activeTimers.delete(malIdStr);
    renderedMalIds.delete(parseInt(malIdStr, 10));
  }
  requestQueue?.cancel(inputName.toLowerCase());

  animeList = animeList.filter(
    (a) => a.input.toLowerCase() !== inputName.toLowerCase(),
  );
  persistAnimeList();

  if (animeList.length === 0) {
    document.querySelector(".anime-container")?.classList.add("empty-state");
    document.getElementById("anime-form")?.classList.add("expanded");
    document.querySelector(".search-box-wrapper")?.classList.add("expanded");
  }
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.message === "Queue aborted" || err.name === "AbortError")
  );
}

async function fetchAndBindCard(
  card: HTMLElement,
  inputName: string,
  priority = false,
) {
  try {
    const data = await fetchAnimeInfo(inputName, priority);
    if (!data) {
      renderErrorCard(card, inputName, "not_found");
      return;
    }

    if (renderedMalIds.has(data.mal_id)) {
      card.remove();
      animeList = animeList.filter(
        (a) => a.input.toLowerCase() !== inputName.toLowerCase(),
      );
      persistAnimeList();
      return;
    }

    renderedMalIds.add(data.mal_id);
    renderAnimeCard(card, data, inputName);

    const found = animeList.find(
      (a) => a.input.toLowerCase() === inputName.toLowerCase(),
    );
    if (found) {
      found.cachedData = data;
      found.cachedAt = Date.now();
      found.title = data.title_english || data.title || found.title;
      persistAnimeList();
    }
  } catch (err: unknown) {
    if (isAbortError(err)) return;
    renderErrorCard(card, inputName, "network_error");
  }
}

export function cleanupAnimeRoom() {
  document.documentElement.classList.remove("anime-empty-preset");
  roomAbortController?.abort();
  roomAbortController = null;
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
  if (feedbackTimer) {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
  }
  activeTimers.clear();
  renderedMalIds.clear();
  if (requestQueue) {
    requestQueue.abort();
    requestQueue = null;
  }
}

export function initAnimeRoom() {
  cleanupAnimeRoom();

  const listContainer = document.getElementById("anime-list");
  const form = document.getElementById("anime-form");
  const searchBoxWrapper = document.querySelector(".search-box-wrapper");
  const input = document.getElementById(
    "anime-search",
  ) as HTMLInputElement | null;
  const container = document.querySelector(".anime-container");

  if (!listContainer || !form || !input || !container) return;

  roomAbortController = new AbortController();
  requestQueue = new AnimeRequestQueue(350);
  animeList = getSavedAnimes();

  if (animeList.length === 0) {
    listContainer.innerHTML = "";
    listContainer.removeAttribute("aria-busy");
    container.classList.add("empty-state");
    form.classList.add("expanded");
    searchBoxWrapper?.classList.add("expanded");
  } else {
    container.classList.remove("empty-state");
    form.classList.remove("expanded");
    searchBoxWrapper?.classList.remove("expanded");
    listContainer.innerHTML = "";
    listContainer.setAttribute("aria-busy", "true");

    const now = Date.now();

    animeList.forEach((item, index) => {
      const card = document.createElement("div");

      if (item.cachedData) {
        renderedMalIds.add(item.cachedData.mal_id);
        renderAnimeCard(card, item.cachedData, item.input);
        listContainer.appendChild(card);

        if (now - (item.cachedAt || 0) > CACHE_TTL_MS) {
          fetchAnimeInfo(item.input, false)
            .then((freshData) => {
              if (
                freshData &&
                (!item.cachedData ||
                  freshData.status !== item.cachedData.status ||
                  freshData.broadcast?.time !== item.cachedData.broadcast?.time)
              ) {
                item.cachedData = freshData;
                item.cachedAt = Date.now();
                persistAnimeList();
                renderAnimeCard(card, freshData, item.input);
              }
            })
            .catch(() => {
              // Stale cache remains in place on error
            });
        }
      } else {
        card.className = "anime-item glow-card skeleton-card";
        card.setAttribute("aria-hidden", "true");
        card.style.setProperty("--card-index", index.toString());
        card.innerHTML = getSkeletonInnerCardHTML(index);
        listContainer.appendChild(card);

        void fetchAndBindCard(card, item.input, false);
      }
    });

    listContainer.removeAttribute("aria-busy");
  }

  intervalId = setInterval(updateTimers, 1000);

  form.addEventListener(
    "submit",
    async (e) => {
      e.preventDefault();
      const query = input.value.trim();
      if (!query) return;

      const existing = animeList.find(
        (a) => a.input.toLowerCase() === query.toLowerCase(),
      );
      if (existing) {
        showSearchFeedback(`"${query}" is already in your waiting room!`);
        input.value = "";
        const existingCard = listContainer.querySelector<HTMLElement>(
          `[data-input="${CSS.escape(existing.input)}"]`,
        );
        if (existingCard) {
          existingCard.classList.remove("highlight-pulse");
          void existingCard.offsetWidth;
          existingCard.classList.add("highlight-pulse");
          existingCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        return;
      }

      container.classList.remove("empty-state");
      form.classList.remove("expanded");
      searchBoxWrapper?.classList.remove("expanded");

      const tempCard = document.createElement("div");
      tempCard.className = "anime-item glow-card skeleton-card";
      tempCard.setAttribute("aria-hidden", "true");
      tempCard.innerHTML = getSkeletonInnerCardHTML(0);
      listContainer.insertBefore(tempCard, listContainer.firstChild);

      animeList.unshift({
        input: query,
        title: query,
        cachedData: null,
        cachedAt: 0,
      });
      persistAnimeList();
      input.value = "";

      try {
        const data = await fetchAnimeInfo(query, true);
        if (!data) {
          tempCard.remove();
          animeList = animeList.filter(
            (a) => a.input.toLowerCase() !== query.toLowerCase(),
          );
          persistAnimeList();
          showSearchFeedback(
            `No anime found matching "${query}". Check title spelling.`,
          );
          if (animeList.length === 0) {
            container.classList.add("empty-state");
            form.classList.add("expanded");
            searchBoxWrapper?.classList.add("expanded");
          }
          return;
        }

        if (renderedMalIds.has(data.mal_id)) {
          tempCard.remove();
          animeList = animeList.filter(
            (a) => a.input.toLowerCase() !== query.toLowerCase(),
          );
          persistAnimeList();
          showSearchFeedback("This anime is already in your waiting room!");
          return;
        }

        renderedMalIds.add(data.mal_id);
        renderAnimeCard(tempCard, data, query);

        const found = animeList.find(
          (a) => a.input.toLowerCase() === query.toLowerCase(),
        );
        if (found) {
          found.cachedData = data;
          found.cachedAt = Date.now();
          found.title = data.title_english || data.title || found.title;
          persistAnimeList();
        }
      } catch (err: unknown) {
        if (isAbortError(err)) return;
        renderErrorCard(tempCard, query, "network_error");
      }
    },
    { signal: roomAbortController.signal },
  );
}
