const $ = (selector, root = document) => root.querySelector(selector);
let rules = [];
let sha = null;
let busy = false;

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
  $("#add").hidden = !loggedIn;
  if (!loggedIn) {
    $("#summary").textContent = "Your auto replies";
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
    ({ rules, sha } = await api("posts"));
    show(true);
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
  $("#empty").hidden = $("#posts").children.length > 0;
}

function summarize() {
  const on = rules.filter((rule) => !rule.paused).length;
  const draftCount = readDrafts().length;
  const draftText = draftCount ? `, ${draftCount} draft${draftCount === 1 ? "" : "s"}` : "";
  $("#summary").textContent = `${on} on, ${rules.length - on} paused${draftText}`;
}

function render() {
  summarize();
  $("#posts").replaceChildren(
    ...readDrafts().map((draft) => card(draft, -1, draft.id)),
    ...rules.map((rule, index) => card(rule, index)),
  );
  empty();
}

$("#add").addEventListener("click", () => {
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
