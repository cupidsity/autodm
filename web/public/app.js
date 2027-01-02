const $ = (selector, root = document) => root.querySelector(selector);

// the folder this page is in, so it also works under a path of another site, like /admin/
const HOME = new URL(".", document.currentScript.src).pathname;
let rules = [];
let replies = [];
let greetings = [];
let setupDone = true;
let sha = null;
let busy = false;
let view = "all";
let setup = { repo: "", hasToken: true };

const VIEWS = {
  all: ["All posts", "No posts yet. Add one, and people who comment your keyword will get your DM."],
  on: ["On", "Nothing is on right now."],
  paused: ["Paused", "Nothing is paused."],
  draft: ["Drafts", "No drafts in this browser."],
  settings: ["Settings", ""],
  comments: ["Comments", ""],
  setup: ["Set up", ""],
};

// drafts stay in this browser: config.json is public on github, and an unfinished post shouldn't be
const DRAFTS_KEY = "autodm_drafts";

function readDrafts() {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFTS_KEY));
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function writeDrafts(drafts) {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    throw new Error("This browser won't save drafts. Private browsing can cause that.");
  }
}

const removeDraft = (draftId) => writeDrafts(readDrafts().filter((draft) => draft.id !== draftId));

async function api(path, method = "GET", data) {
  let response;
  try {
    response = await fetch(`${HOME}api/${path}`, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data && JSON.stringify(data),
    });
  } catch {
    throw new Error("Couldn't connect. Check your internet and try again.");
  }
  const result = await response.json().catch(() => ({}));
  if (response.ok) return result;
  const error = new Error(result.error || "Something went wrong. Try again in a minute.");
  error.status = response.status;
  throw error;
}

function show(loggedIn) {
  $("#login").hidden = loggedIn;
  $("#dashboard").hidden = !loggedIn;
  $("#logout").hidden = !loggedIn;
  $("#header").hidden = !loggedIn;
  $("#shell").classList.toggle("inside", loggedIn);
  if (!loggedIn) {
    $("#password").focus();
  }
}

function problem(text) {
  $("#problem").textContent = text || "";
  $("#problem").hidden = !text;
}

let toastTimer;
function toast(text) {
  $("#toast").textContent = text;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 5000);
}

// the page this browser showed last, so the skeleton has the same shape
const LAST_KEY = "autodm_last";
let lastPage = null;
try {
  lastPage = localStorage.getItem(LAST_KEY);
} catch {}

function rememberPage(name) {
  lastPage = name || lastPage;
  try {
    if (name) localStorage.setItem(LAST_KEY, name);
    else localStorage.removeItem(LAST_KEY);
  } catch {}
}

function loading(on) {
  $("#shell").classList.toggle("loading", on);
  $("main").setAttribute("aria-busy", on);
  $("#header").inert = $("#dashboard").inert = on;
  if (!on) return;
  const home = lastPage === "home";
  show(true);
  $("#shell").classList.toggle("plain", !home);
  $("#shell").classList.toggle("setting-up", lastPage === "setup");
  $("#view-title").textContent = home ? hello() : "Let's set up autodm";
  for (const part of ["nav", ".tools [data-view=settings]", ".tools [data-view=comments]", "#overview", "#posts-title", "#add"]) $(part).hidden = !home;
}

async function load(loggedIn) {
  problem("");
  // on a new browser, wait to see if it's the login page that opens
  if (loggedIn) loading(true);
  let found = false;
  try {
    setup = await api("setup");
    found = true;
    loading(true);
    fillSetup();
    if (setup.hasToken) {
      const status = api("status").catch(() => null);
      ({ rules, replies, greetings, setupDone, sha } = await api("posts"));
      render();
      fillSettings();
      // the numbers can come in later if they're slow
      const shown = status.then((result) => result && showStatus(result));
      await Promise.race([shown, new Promise((done) => setTimeout(done, 4000))]);
    }
    loading(false);
    showView(locked() ? "setup" : "all");
  } catch (error) {
    loading(false);
    if (error.status === 401) {
      rememberPage(null);
      return show(false);
    }
    problem(error.message);
    if (found) showView(view);
    $("#dashboard").hidden = $("#header").hidden = !found;
    $("#empty").hidden = true;
  }
}

async function save(changes, done, draftId) {
  if (busy) return;
  busy = true;
  try {
    ({ rules, replies, greetings, setupDone, sha } = await api("posts", "PUT", { ...changes, sha }));
    if (draftId) removeDraft(draftId);
    if (changes.rules) render();
    if (changes.rules && view === "setup" && STEPS[step]) say("");
    toast(changes.setupDone ? done : `${done} Your server picks it up within 5 minutes.`);
  } catch (error) {
    if (error.status === 401) show(false);
    throw error;
  } finally {
    busy = false;
  }
}

const GREETING = "here you go! ♡\n\n";

const words = (text, by) => text.split(by).map((word) => word.trim()).filter(Boolean);

function read(form) {
  const { name, post, keywords, message } = form.elements;
  return {
    name: name.value.trim(),
    post: post.value.trim(),
    keywords: words(keywords.value, ","),
    message: message.value.trim(),
  };
}

function showReply(bubble) {
  bubble.textContent = replies[0] || "";
  bubble.hidden = !replies.length;
}

// what the DM looks like with the first greeting on the list on top
function withGreeting(message, keyword) {
  if (!greetings.length) return message;
  const greeting = greetings[0].replaceAll("{name}", "@theirname").replaceAll("{keyword}", keyword);
  return message ? `${greeting}\n\n${message}` : greeting;
}

function preview(form) {
  const draft = read(form);
  $(".p-keyword", form).textContent = draft.keywords[0] || "your keyword";
  showReply($(".reply", form));
  $(".p-message", form).textContent = withGreeting(draft.message, draft.keywords[0] || "your keyword") || "Your DM shows up here.";
  const size = (text) => new TextEncoder().encode(text).length;
  const longest = Math.max(0, ...greetings.map((greeting) => size(`${greeting.replaceAll("{name}", "n".repeat(31))}\n\n`)));
  const left = 1000 - longest - size(draft.message);
  $(".count", form).textContent = left < 0 ? `${-left} too long` : left < 200 ? `${left} left` : "";
}

function card(rule, index, draftId) {
  const item = $("#post-template").content.cloneNode(true).firstElementChild;
  const form = $("form", item);
  const open = $(".open", item);
  const pause = $(".pause", item);
  const remove = $(".delete", item);
  const isNew = index === -1;
  const error = $(".error", form);

  const place = rule.post ? rule.post.replace(/^https:\/\/(www\.)?instagram\.com/, "").replace(/\/$/, "") : "All recent posts";
  $(".name", item).textContent = isNew && !draftId ? "New post" : rule.name || (draftId ? "Untitled" : place);
  const status = draftId ? "Draft, not live yet" : rule.paused ? "Paused" : "";
  $(".detail", item).textContent = isNew && !draftId ? "" : [status, rule.name && !draftId && place].filter(Boolean).join(", ");
  item.classList.toggle("paused", Boolean(rule.paused));
  pause.setAttribute("aria-checked", !rule.paused);
  pause.setAttribute("aria-label", `Reply to ${rule.name || place}`);

  $(".flow", item).hidden = isNew && !draftId;
  $(".chips", item).replaceChildren(...(rule.keywords || []).slice(0, 3).map((keyword) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = keyword;
    return chip;
  }));
  $(".excerpt", item).textContent = rule.message || "No DM yet";
  item.classList.toggle("draft", Boolean(draftId));
  item.dataset.state = draftId ? "draft" : isNew ? "new" : rule.paused ? "paused" : "on";
  pause.hidden = isNew;
  remove.hidden = isNew && !draftId;
  $(".save-draft", form).hidden = !isNew;
  if (isNew) $(".save", form).textContent = "Go live";

  const fill = () => {
    form.elements.name.value = rule.name || "";
    form.elements.post.value = rule.post || "";
    form.elements.keywords.value = (rule.keywords || []).join(", ");
    form.elements.message.value = rule.message || "";
    error.textContent = "";
    preview(form);
  };
  const toggle = (opened) => {
    form.hidden = !opened;
    open.setAttribute("aria-expanded", opened);
  };
  const run = async (button, next, done, publishedDraft) => {
    button.disabled = true;
    error.textContent = "";
    try {
      await save({ rules: next }, done, publishedDraft);
    } catch (failure) {
      toggle(true);
      error.textContent = failure.message;
    } finally {
      button.disabled = false;
    }
  };

  fill();
  toggle(isNew && !draftId);
  open.addEventListener("click", () => (!isNew || draftId) && toggle(form.hidden));
  form.addEventListener("input", () => preview(form));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const typed = form.elements.message.value.trim();
    if (isNew && (!typed || typed === GREETING.trim())) {
      error.textContent = "Add your links to the DM first.";
      return;
    }
    const edited = { ...read(form), paused: Boolean(rule.paused) };
    const next = isNew ? [edited, ...rules] : rules.map((old, i) => (i === index ? edited : old));
    run($(".save", form), next, "Saved.", draftId);
  });
  $(".save-draft", form).addEventListener("click", () => {
    const draft = { ...read(form), id: draftId || crypto.randomUUID() };
    try {
      const others = readDrafts().filter((saved) => saved.id !== draft.id);
      writeDrafts([draft, ...others]);
    } catch (failure) {
      error.textContent = failure.message;
      return;
    }
    item.replaceWith(card(draft, -1, draft.id));
    summarize();
    empty();
    toast("Draft saved in this browser. It's not live yet.");
  });
  $(".cancel", form).addEventListener("click", () => {
    if (isNew && !draftId) return item.remove(), empty();
    fill();
    toggle(false);
  });
  pause.addEventListener("click", () => run(pause,
    rules.map((old, i) => (i === index ? { ...old, paused: !old.paused } : old)),
    rule.paused ? "Turned on." : "Paused."));
  remove.addEventListener("click", () => {
    if (!remove.classList.contains("sure")) {
      remove.classList.add("sure");
      remove.textContent = "Delete for good?";
      return;
    }
    if (draftId) {
      removeDraft(draftId);
      item.remove();
      summarize();
      empty();
      toast("Draft deleted.");
      return;
    }
    run(remove, rules.filter((_, i) => i !== index), "Deleted.");
  });
  return item;
}

const OTHER_PAGES = ["settings", "setup", "comments"];

function empty() {
  const items = [...$("#posts").children];
  for (const item of items) item.hidden = ![view, "new"].includes(item.dataset.state) && !["all", "setup"].includes(view);
  $("#empty").hidden = OTHER_PAGES.includes(view) || items.some((item) => !item.hidden);
  $("#empty").textContent = VIEWS[view][1];
}

function hello() {
  const hour = new Date().getHours();
  return hour < 5 || hour > 17 ? "Good evening!" : hour < 12 ? "Good morning!" : "Good afternoon!";
}
$("#view-title").textContent = hello();

// until setup is finished, it's the only thing there is
const locked = () => !setup.hasToken || setupDone === false;

// slides the pill in the nav bar to the open tab
function movePill() {
  const nav = $("nav");
  const tab = nav.querySelector("[aria-current]");
  if (!tab || !tab.offsetWidth) return nav.removeAttribute("data-open");
  for (const [name, size] of [["left", tab.offsetLeft], ["top", tab.offsetTop], ["width", tab.offsetWidth], ["height", tab.offsetHeight]]) {
    nav.style.setProperty(`--tab-${name}`, `${size}px`);
  }
  // when no tab was open, put it in place first so it fades in there
  if (!nav.hasAttribute("data-open")) nav.getBoundingClientRect();
  nav.setAttribute("data-open", "");
}
const pillWatcher = new ResizeObserver(movePill);
for (const item of [$("nav"), ...$("nav").children]) pillWatcher.observe(item);

function showView(name) {
  if (locked()) name = "setup";
  view = name;
  $("nav").hidden = $(".tools [data-view=settings]").hidden = $(".tools [data-view=comments]").hidden = locked();
  $("#view-title").textContent = locked() ? "Let's set up autodm" : name === "all" ? hello() : VIEWS[name][0];
  $("#setup").hidden = name !== "setup";
  $("#settings").hidden = name !== "settings";
  $("#themes").hidden = $("#redo").hidden = name !== "settings";
  $("#comments").hidden = name !== "comments";
  if (name === "comments") openComments();
  $("#posts").hidden = OTHER_PAGES.includes(name);
  showOverview();
  $("#add").hidden = !setup.hasToken || OTHER_PAGES.includes(name);
  if (name === "setup") showStep(nextStep());
  else $("#empty").after($("#posts"));
  for (const button of document.querySelectorAll("[data-view]")) {
    if (button.dataset.view === name) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  movePill();
  empty();
  rememberPage(locked() ? "setup" : "home");
}

// the numbers only show on the first page, once there's something to show
function showOverview() {
  const ready = Boolean($("#status-title").textContent);
  $("#overview").hidden = view !== "all" || !ready;
  $("#posts-title").hidden = view !== "all" || !ready;
}

for (const [name, [label]] of Object.entries(THEMES)) {
  const choice = document.createElement("label");
  const radio = document.createElement("input");
  const swatch = document.createElement("span");
  radio.type = "radio";
  radio.name = "theme";
  radio.value = name;
  radio.checked = name === currentTheme();
  radio.addEventListener("change", () => {
    useTheme(name);
    try {
      localStorage.setItem(THEME_KEY, name);
    } catch {
      toast("This browser won't remember your colors. Private browsing can cause that.");
    }
  });
  swatch.className = "swatch";
  swatch.dataset.theme = name;
  swatch.append(document.createElement("i"), document.createElement("i"));
  choice.append(radio, swatch, label);
  $("#swatches").append(choice);
}

const DAY_NAMES = { weekday: "short" };

// the server counts by the hour, so each bar is a day in this browser's time zone
function daysFrom(status) {
  const days = [];
  for (let back = 6; back >= 0; back -= 1) {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - back);
    days.push({ day, sent: 0 });
  }
  status.hours.forEach((sent, index) => {
    const when = new Date((status.from + index) * 3600_000);
    const found = days.findLast(({ day }) => when >= day);
    if (found) found.sent += sent;
  });
  return days;
}

function showWeek(status) {
  $("#week").hidden = !status?.hours;
  if (!status?.hours) return;
  const days = daysFrom(status);
  const most = Math.max(...days.map(({ sent }) => sent));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000].find((size) => size * 4 >= most) || 5000;
  const line = (value) => {
    const item = document.createElement("li");
    item.textContent = value.toLocaleString();
    return item;
  };
  $("#chart-lines").replaceChildren(...[4, 3, 2, 1, 0].map((row) => line(row * step)));
  $("#bars").replaceChildren(...days.map(({ day, sent }, index) => {
    const item = document.createElement("li");
    const bar = document.createElement("i");
    const value = document.createElement("b");
    const name = document.createElement("span");
    bar.style.height = `${(sent / (step * 4)) * 100}%`;
    value.textContent = sent.toLocaleString();
    name.textContent = index === 6 ? "Today" : day.toLocaleDateString([], DAY_NAMES);
    item.classList.toggle("today", index === 6);
    bar.append(value);
    item.append(bar, name);
    return item;
  }));
  $("#week-total").textContent = days.reduce((sum, { sent }) => sum + sent, 0).toLocaleString();
}

const SEGMENTS = 21;
for (let index = 0; index < SEGMENTS; index += 1) {
  const angle = Math.PI * (1 - index / (SEGMENTS - 1));
  const at = (radius) => [110 + radius * Math.cos(angle), 112 - radius * Math.sin(angle)];
  const segment = document.createElementNS("http://www.w3.org/2000/svg", "line");
  const [[x1, y1], [x2, y2]] = [at(76), at(99)];
  for (const [key, value] of Object.entries({ x1, y1, x2, y2 })) segment.setAttribute(key, value.toFixed(1));
  $("#dial").append(segment);
}

function showPace(status) {
  $("#pace").hidden = !status?.limit;
  if (!status?.limit) return;
  const lit = Math.ceil(Math.min(1, status.hour / status.limit) * SEGMENTS);
  [...$("#dial").children].forEach((segment, index) => segment.classList.toggle("lit", index < lit));
  $("#pace-sent").textContent = status.hour;
  $("#pace-most").textContent = `of ${status.limit}`;
}

const clock = (seconds) => {
  const when = new Date(seconds * 1000);
  const time = when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (when.toDateString() === new Date().toDateString()) return `at ${time}`;
  return `${when.toLocaleDateString([], { weekday: "long" })} at ${time}`;
};

// what the server needs to send its status here
const dashboardLogin = () => `${location.origin}${HOME.replace(/\/$/, "")} ${setup.statusKey}`;

function showStatus({ status }) {
  if (status && locked()) { // a connected server means everything before the last step is done
    const progress = readProgress();
    progress.done = [...new Set([...progress.done, ...STEPS.slice(0, -1).keys()])];
    saveProgress(progress);
  }
  if (!status && !rules.length) return; // still setting up, and that connects it
  showWeek(status);
  showPace(status);

  const quietFor = status ? Date.now() / 1000 - status.at : 0;
  const lost = quietFor > 15 * 60; // it checks in at least every 5 minutes
  const state = !status ? "none" : lost ? "lost" : status.state;
  const [title, detail] = {
    none: ["See how autodm is doing", "Run this once in Google's Cloud Shell to show how many people are waiting and if it's working."],
    lost: ["Your server isn't answering", `It last checked in ${clock(status?.at)}. These numbers are from then.`],
    settings: ["Stopped", "There's a problem in config.json, so nothing is being sent."],
    blocked: ["Paused by Meta", `Sending looked like spam to Meta. autodm tries again ${clock(status?.again)}.`],
    quiet: ["Quiet hours", "Nothing is sent right now. Everyone gets their DM after."],
    running: ["Running", status?.pace ? `Sending up to ${status.pace} DMs an hour for now.` : "New comments get a DM within a few minutes."],
  }[state];
  const extra = [];
  if (status?.deadline && status.waiting) extra.push(`The first person waiting runs out of time ${clock(status.deadline)}.`);
  if (status?.replies) extra.push(`${status.replies} public ${status.replies === 1 ? "reply" : "replies"} still to post.`);
  if (status?.failed) extra.push(`${status.failed} ${status.failed === 1 ? "DM" : "DMs"} failed this week.`);
  $("#status").dataset.state = state;
  $("#status-title").textContent = title;
  $("#status-detail").textContent = [detail, ...extra].join(" ");
  $("#stats").hidden = !status;
  for (const name of ["waiting", "hour", "day"]) $(`#status-${name}`).textContent = (status?.[name] ?? 0).toLocaleString();
  $("#status-connect").hidden = Boolean(status);
  $("#status-command").textContent = `gcloud compute ssh autodm --zone=us-central1-a --command="cd autodm && python3 autodm.py dashboard ${dashboardLogin()}"`;
  showOverview();
}

async function checkStatus() {
  try {
    showStatus(await api("status"));
  } catch {
    // the posts still work without it, so leave whatever was there
  }
}
setInterval(() => {
  if (!document.hidden && !$("#dashboard").hidden && setup.hasToken) checkStatus();
}, 60_000);

// the two lists in Settings work the same way
const LISTS = [
  { name: "greetings", label: "Greeting", limit: 200, get: () => greetings },
  { name: "replies", label: "Reply", limit: 300, get: () => replies },
].map((list) => ({ ...list, rows: $(`#${list.name}`), add: $(`#add-${list.name}`), none: $(`#no-${list.name}`) }));

const countRows = (list) => (list.none.hidden = list.rows.children.length > 0);

function listRow(list, text) {
  const row = document.createElement("li");
  const input = document.createElement("input");
  const remove = document.createElement("button");
  input.value = text;
  input.maxLength = list.limit;
  input.setAttribute("aria-label", list.label);
  remove.type = "button";
  remove.innerHTML = '<span class="long">Remove</span><svg class="short" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15"/></svg>';
  remove.setAttribute("aria-label", `Remove ${text || `this ${list.label.toLowerCase()}`}`);
  remove.addEventListener("click", () => {
    row.remove();
    countRows(list);
    list.add.focus();
  });
  row.append(input, remove);
  return row;
}

function fillSettings() {
  for (const list of LISTS) {
    list.rows.replaceChildren(...list.get().map((text) => listRow(list, text)));
    countRows(list);
  }
  $("#settings .error").textContent = "";
}

for (const list of LISTS)
  list.add.addEventListener("click", () => {
    const row = listRow(list, "");
    list.rows.append(row);
    countRows(list);
    $("input", row).focus();
  });
$("#settings .cancel").addEventListener("click", fillSettings);
$("#settings").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#settings .save");
  const error = $("#settings .error");
  button.disabled = true;
  error.textContent = "";
  try {
    const changes = Object.fromEntries(LISTS.map((list) =>
      [list.name, [...list.rows.querySelectorAll("input")].map((input) => input.value)]));
    await save(changes, "Saved.");
    fillSettings();
    document.querySelectorAll("#posts .editor").forEach(preview);
  } catch (failure) {
    error.textContent = failure.message;
  } finally {
    button.disabled = false;
  }
});

const STEPS = [...document.querySelectorAll(".step")];
const PROGRESS_KEY = "autodm_setup";
let step = 0;

// which steps are done is remembered in this browser only. typed tokens and codes never are.
function readProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROGRESS_KEY));
    if (Array.isArray(saved?.done)) return { done: saved.done, ticked: saved.ticked || {} };
  } catch {}
  return { done: [], ticked: {} };
}

function saveProgress(progress) {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch {}
}

function nextStep() {
  const { done } = readProgress();
  const first = STEPS.findIndex((_, index) => !done.includes(index));
  return first === -1 ? STEPS.length : first;
}

function say(text, good) {
  const result = $(".result", STEPS[step]);
  result.textContent = text;
  result.classList.toggle("done", Boolean(good));
}

function showStep(index) {
  step = index;
  const { done, ticked } = readProgress();
  const finished = index >= STEPS.length;
  // the last step is adding a post, so the posts go right under it
  const withPosts = view === "setup" && index === STEPS.length - 1;
  (withPosts ? $("#setup") : $("#empty")).after($("#posts"));
  $("#posts").hidden = !withPosts;
  STEPS.forEach((item, position) => { item.hidden = position !== index; });
  $("#setup-finished").hidden = !finished;
  $("#setup-count").textContent = finished ? "" : `Step ${index + 1} of ${STEPS.length}`;
  $("#progress").replaceChildren(...STEPS.map((item, position) => {
    const dot = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", `Step ${position + 1}: ${$("h2", item).textContent}${done.includes(position) ? ", done" : ""}`);
    button.classList.toggle("finished", done.includes(position));
    button.disabled = position > nextStep();
    if (position === index) button.setAttribute("aria-current", "step");
    button.addEventListener("click", () => showStep(position));
    dot.append(button);
    return dot;
  }));
  if (finished) return;
  const current = STEPS[index];
  current.querySelectorAll("[type=checkbox]").forEach((box, position) => { box.checked = Boolean(ticked[index]?.[position]); });
  $(".back", current).hidden = index === 0;
  $(".skip", current).hidden = true;
  say(done.includes(index) ? "Done. You can check it again if you changed something." : "", done.includes(index));
}

function finishStep() {
  const progress = readProgress();
  progress.done = [...new Set([...progress.done, step])];
  saveProgress(progress);
  showStep(step + 1);
  scrollTo({ top: 0 });
  if (step >= STEPS.length && locked()) completeSetup();
}

async function completeSetup() {
  try {
    await save({ setupDone: true }, "You're all set up.");
    problem("");
    await checkStatus();
    return true;
  } catch (failure) {
    problem(failure.message);
    return false;
  }
}

async function checkStep() {
  const current = STEPS[step];
  const { check } = current.dataset;
  const boxes = [...current.querySelectorAll("[type=checkbox]")];
  if (boxes.some((box) => !box.checked)) return say("Tick each part once you've done it.");
  if (!check) return finishStep();
  const answer = $(".answer input", current);
  if (answer && !answer.value.trim()) return say(answer.name === "token" ? "Paste your token so it can be checked." : "Type in the code first.");
  const button = $(".next", current);
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Checking...";
  say("");
  try {
    const { message } = await api("check", "POST", { check, ...(answer && { [answer.name]: answer.value }) });
    if (answer) answer.value = "";
    finishStep();
    toast(message);
  } catch (failure) {
    if (failure.status === 401) return show(false);
    say(failure.message);
    $(".skip", current).hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

$("#setup").addEventListener("submit", (event) => {
  event.preventDefault();
  checkStep();
});
for (const item of STEPS) {
  $(".back", item).addEventListener("click", () => showStep(step - 1));
  $(".skip", item).addEventListener("click", finishStep);
  item.addEventListener("change", () => {
    const progress = readProgress();
    progress.ticked[step] = [...item.querySelectorAll("[type=checkbox]")].map((box) => box.checked);
    saveProgress(progress);
  });
}
$("#setup-close").addEventListener("click", async () => {
  if (!locked() || (await completeSetup())) showView("all");
});
$("#redo-setup").addEventListener("click", () => {
  saveProgress({ done: [], ticked: {} });
  showView("setup");
  scrollTo({ top: 0 });
});

function fillSetup() {
  const token = new URLSearchParams({
    name: "autodm dashboard",
    description: "Lets the autodm dashboard save posts",
    contents: "write",
    expires_in: "none",
  });
  $("#token-link").href = `https://github.com/settings/personal-access-tokens/new?${token}`;
  $("#repo-name").textContent = setup.repo;
  $("#privacy-link").textContent = `${location.origin}${HOME}privacy`;
  const folder = setup.repo.split("/")[1];
  // works the first time and when it's run again
  $("#server-command").textContent = `{ git -C ${folder} pull -q 2>/dev/null || git clone -q https://github.com/${setup.repo}.git; } && bash ${folder}/setup.sh ${dashboardLogin()}`;
}

for (const button of document.querySelectorAll("[data-copy]"))
  button.addEventListener("click", async () => {
    const source = document.getElementById(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(source.textContent);
      toast("Copied.");
    } catch {
      getSelection().selectAllChildren(source);
      toast("Selected. Copy it from here.");
    }
  });

function summarize() {
  const live = rules.filter((rule) => !rule.paused);
  const keywords = live.flatMap((rule) => rule.keywords || []).map((keyword) => keyword.toLowerCase());
  $("#stat-on").textContent = live.length;
  $("#stat-paused").textContent = rules.length - live.length;
  $("#stat-drafts").textContent = readDrafts().length;
  $("#stat-keywords").textContent = new Set(keywords).size;
}

function render() {
  summarize();
  $("#posts").replaceChildren(
    ...readDrafts().map((draft) => card(draft, -1, draft.id)),
    ...rules.map((rule, index) => card(rule, index)),
  );
  empty();
}

for (const button of document.querySelectorAll("[data-view]"))
  button.addEventListener("click", () => showView(button.dataset.view));

$("#add").addEventListener("click", () => {
  const list = $("#posts");
  if (!$(".new", list)) {
    const item = card({ message: greetings.length ? "" : GREETING }, -1);
    item.classList.add("new");
    list.prepend(item);
    empty();
  }
  $(".new [name=name]", list).focus();
});

$("#first-post").addEventListener("click", () => {
  if (!setup.hasToken) return say("Finish the first step, so your dashboard can save posts.");
  $("#add").click();
});

$("#login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $("button", form);
  button.disabled = true;
  $(".error", form).textContent = "";
  try {
    await api("login", "POST", { password: $("#password").value });
    $("#password").value = "";
    await load(true);
  } catch (error) {
    $(".error", form).textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$("#logout").addEventListener("click", async () => {
  try {
    await api("login", "DELETE");
    rules = [];
    $("#posts").replaceChildren();
    rememberPage(null);
    show(false);
  } catch (error) {
    problem(error.message);
  }
});

load(Boolean(lastPage));


// the Comments tab. everything goes through this site's server, which keeps the instagram token
let commentPosts = [];
let commentsLoaded = false;

const commentTime = (stamp) => new Date(stamp).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const postLabel = (post) => {
  const caption = (post.caption || "").split("\n")[0].trim();
  const words = caption.length > 60 ? `${caption.slice(0, 57)}…` : caption || "No caption";
  return `${words} (${commentTime(post.timestamp)})`;
};

function commentsError(text) {
  $("#comments-error").textContent = text || "";
}

async function openComments() {
  if (commentsLoaded) return;
  commentsError("");
  try {
    const found = await api("comments");
    commentPosts = found.posts;
    commentsLoaded = true;
    $("#comments-account").textContent = `Signed in to Instagram as @${found.account.username}. Add, hide or delete comments on your recent posts, and the change shows up in Instagram right away.`;
    const picker = $("#comment-post");
    picker.replaceChildren(new Option("Pick a post", ""), ...commentPosts.map((post) => new Option(postLabel(post), post.id)));
  } catch (error) {
    $("#comment-post").replaceChildren(new Option("Couldn't load your posts", ""));
    commentsError(error.message);
  }
}

async function loadComments() {
  const postId = $("#comment-post").value;
  const post = commentPosts.find((item) => item.id === postId);
  $("#comment-add").hidden = !post;
  $("#comment-list").replaceChildren();
  $("#no-comments").hidden = true;
  commentsError("");
  $("#comment-post-detail").replaceChildren();
  if (!post) return;
  const link = Object.assign(document.createElement("a"), { href: post.permalink, target: "_blank", rel: "noopener", textContent: "Open this post in Instagram" });
  $("#comment-post-detail").append(`${post.comments_count} comments · `, link);
  try {
    const { comments } = await api(`comments?post=${encodeURIComponent(postId)}`);
    $("#comment-list").replaceChildren(...comments.map((comment) => commentItem(comment, false)));
    $("#no-comments").hidden = comments.length > 0;
  } catch (error) {
    commentsError(error.message);
  }
}

async function changeComment(button, data) {
  button.disabled = true;
  commentsError("");
  try {
    const { message } = await api("comments", "POST", { post: $("#comment-post").value, ...data });
    toast(message);
    await loadComments();
  } catch (error) {
    commentsError(error.message);
  } finally {
    button.disabled = false;
  }
}

function commentItem(comment, isReply) {
  const item = $("#comment-template").content.firstElementChild.cloneNode(true);
  $(".who", item).textContent = `@${comment.username || "someone"}`;
  $(".when", item).textContent = commentTime(comment.timestamp);
  $(".comment-text", item).textContent = comment.text || "";
  $(".hidden-tag", item).hidden = !comment.hidden;
  item.classList.toggle("is-hidden", Boolean(comment.hidden));
  const hide = $(".hide", item);
  hide.textContent = comment.hidden ? "Unhide" : "Hide";
  hide.addEventListener("click", () => changeComment(hide, { action: comment.hidden ? "unhide" : "hide", comment: comment.id }));
  // instagram only lets you reply to a comment that isn't a reply and isn't hidden
  const reply = $(".reply-open", item);
  reply.hidden = isReply || comment.hidden;
  const form = $(".reply-form", item);
  reply.addEventListener("click", () => {
    form.hidden = false;
    $("textarea", form).focus();
  });
  $(".cancel", form).addEventListener("click", () => (form.hidden = true));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    changeComment($(".primary", form), { action: "reply", comment: comment.id, text: $("textarea", form).value });
  });
  // a second tap deletes, so one slip can't remove a comment
  const remove = $(".delete", item);
  remove.addEventListener("click", () => {
    if (!remove.classList.contains("sure")) {
      remove.classList.add("sure");
      remove.textContent = "Tap again to delete";
      setTimeout(() => {
        remove.classList.remove("sure");
        remove.textContent = "Delete";
      }, 4000);
      return;
    }
    changeComment(remove, { action: "delete", comment: comment.id });
  });
  const replies = comment.replies?.data || [];
  $(".replies", item).replaceChildren(...replies.map((answer) => commentItem(answer, true)));
  return item;
}

$("#comment-post").addEventListener("change", loadComments);
$("#comment-add").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#comment-add .primary");
  await changeComment(button, { action: "add", text: $("#comment-text").value });
  if (!$("#comments-error").textContent) $("#comment-text").value = "";
});

