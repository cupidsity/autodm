const $ = (selector, root = document) => root.querySelector(selector);
let rules = [];
let sha = null;
let busy = false;
let view = "all";
let setup = { repo: "", hasToken: true };

const VIEWS = {
  all: ["All posts", "No posts yet. Add one, and people who comment your keyword will get your DM."],
  on: ["On", "Nothing is on right now."],
  paused: ["Paused", "Nothing is paused."],
  draft: ["Drafts", "No drafts in this browser."],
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
    response = await fetch(`/api/${path}`, {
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
  $("#sidebar").hidden = !loggedIn;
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

async function load() {
  problem("");
  try {
    setup = await api("setup");
    show(true);
    fillSetup();
    if (!setup.hasToken) return showView("setup");
    ({ rules, sha } = await api("posts"));
    render();
  } catch (error) {
    if (error.status === 401) show(false);
    else problem(error.message);
  }
}

async function save(next, done, draftId) {
  if (busy) return;
  busy = true;
  try {
    ({ rules, sha } = await api("posts", "PUT", { rules: next, sha }));
    if (draftId) removeDraft(draftId);
    render();
    toast(`${done} Your server picks it up within 5 minutes.`);
  } catch (error) {
    if (error.status === 401) show(false);
    throw error;
  } finally {
    busy = false;
  }
}

const GREETING = "Here you go!\n\n";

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

function preview(form) {
  const draft = read(form);
  $(".p-keyword", form).textContent = draft.keywords[0] || "link";
  $(".p-message", form).textContent = draft.message || "Your DM shows up here.";
  const left = 1000 - new TextEncoder().encode(draft.message).length;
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
      await save(next, done, publishedDraft);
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
    if (isNew && form.elements.message.value.trim() === GREETING.trim()) {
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

function empty() {
  const items = [...$("#posts").children];
  for (const item of items) item.hidden = ![view, "new"].includes(item.dataset.state) && view !== "all";
  $("#empty").hidden = view === "setup" || items.some((item) => !item.hidden);
  $("#empty").textContent = VIEWS[view][1];
}

function showView(name) {
  view = name;
  $("#view-title").textContent = VIEWS[name][0];
  $("#setup").hidden = name !== "setup";
  $("#posts").hidden = $("#stats").hidden = name === "setup";
  $("#add").hidden = !setup.hasToken;
  for (const button of document.querySelectorAll("[data-view]")) {
    if (button.dataset.view === name) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  empty();
}

function fillSetup() {
  const token = new URLSearchParams({
    name: "autodm dashboard",
    description: "Lets the autodm dashboard save posts",
    contents: "write",
    expires_in: "none",
  });
  $("#token-link").href = `https://github.com/settings/personal-access-tokens/new?${token}`;
  $("#repo-name").textContent = setup.repo;
  $("#token-done").hidden = !setup.hasToken;
  $("#token-steps").hidden = setup.hasToken;
  $("#privacy-link").textContent = `${location.origin}/privacy`;
  $("#server-command").textContent = `git clone https://github.com/${setup.repo}.git && bash ${setup.repo.split("/")[1]}/setup.sh`;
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
  if (view === "setup") showView("all");
  const list = $("#posts");
  if (!$(".new", list)) {
    const item = card({ keywords: ["link"], message: GREETING }, -1);
    item.classList.add("new");
    list.prepend(item);
    empty();
  }
  $(".new [name=name]", list).focus();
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
    await load();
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
    show(false);
  } catch (error) {
    problem(error.message);
  }
});

load();
