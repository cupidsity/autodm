const $ = (selector, root = document) => root.querySelector(selector);
let rules = [];
let sha = null;
let busy = false;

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
  if (!loggedIn) {
    $("#summary").textContent = "your auto replies";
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

async function save(next, done) {
  if (busy) return;
  busy = true;
  try {
    ({ rules, sha } = await api("posts", "PUT", { rules: next, sha }));
    render();
    toast(`${done} Your server picks it up in about 2 minutes.`);
  } catch (error) {
    if (error.status === 401) show(false);
    throw error;
  } finally {
    busy = false;
  }
}

const words = (text, by) => text.split(by).map((word) => word.trim()).filter(Boolean);

function read(form) {
  const { name, post, keywords, message, public_replies } = form.elements;
  return {
    name: name.value.trim(),
    post: post.value.trim(),
    keywords: words(keywords.value, ","),
    message: message.value.trim(),
    public_replies: words(public_replies.value, "\n"),
  };
}

function preview(form) {
  const draft = read(form);
  $(".p-keyword", form).textContent = draft.keywords[0] || "link";
  $(".reply", form).hidden = !draft.public_replies.length;
  $(".p-reply", form).textContent = draft.public_replies[0] || "";
  $(".p-message", form).textContent = draft.message || "Your DM shows up here.";
  const left = 1000 - new TextEncoder().encode(draft.message).length;
  $(".count", form).textContent = left < 0 ? `${-left} too long` : left < 200 ? `${left} left` : "";
}

function card(rule, index) {
  const item = $("#post-template").content.cloneNode(true).firstElementChild;
  const form = $("form", item);
  const open = $(".open", item);
  const pause = $(".pause", item);
  const remove = $(".delete", item);
  const isNew = index === -1;
  const error = $(".error", form);

  const place = rule.post ? rule.post.replace(/^https:\/\/(www\.)?instagram\.com/, "").replace(/\/$/, "") : "all recent posts";
  $(".name", item).textContent = isNew ? "new post" : rule.name || place;
  $(".detail", item).textContent = isNew ? "" : `${rule.paused ? "paused" : "on"}, replies to “${(rule.keywords || []).join("”, “")}”${rule.name ? ` on ${place}` : ""}`;
  item.classList.toggle("paused", Boolean(rule.paused));
  pause.textContent = rule.paused ? "turn on" : "pause";
  pause.hidden = remove.hidden = isNew;

  const fill = () => {
    form.elements.name.value = rule.name || "";
    form.elements.post.value = rule.post || "";
    form.elements.keywords.value = (rule.keywords || []).join(", ");
    form.elements.message.value = rule.message || "";
    form.elements.public_replies.value = (rule.public_replies || []).join("\n");
    error.textContent = "";
    preview(form);
  };
  const toggle = (opened) => {
    form.hidden = !opened;
    open.setAttribute("aria-expanded", opened);
  };
  const run = async (button, next, done) => {
    button.disabled = true;
    error.textContent = "";
    try {
      await save(next, done);
    } catch (failure) {
      toggle(true);
      error.textContent = failure.message;
    } finally {
      button.disabled = false;
    }
  };

  fill();
  toggle(isNew);
  open.addEventListener("click", () => !isNew && toggle(form.hidden));
  form.addEventListener("input", () => preview(form));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const edited = { ...read(form), paused: Boolean(rule.paused) };
    const next = isNew ? [edited, ...rules] : rules.map((old, i) => (i === index ? edited : old));
    run($(".save", form), next, "Saved.");
  });
  $(".cancel", form).addEventListener("click", () => {
    if (isNew) return item.remove(), empty();
    fill();
    toggle(false);
  });
  pause.addEventListener("click", () => run(pause,
    rules.map((old, i) => (i === index ? { ...old, paused: !old.paused } : old)),
    rule.paused ? "Turned on." : "Paused."));
  remove.addEventListener("click", () => {
    if (!remove.classList.contains("sure")) {
      remove.classList.add("sure");
      remove.textContent = "delete for good?";
      return;
    }
    run(remove, rules.filter((_, i) => i !== index), "Deleted.");
  });
  return item;
}

function empty() {
  $("#empty").hidden = $("#posts").children.length > 0;
}

function render() {
  const on = rules.filter((rule) => !rule.paused).length;
  $("#summary").textContent = `${on} on, ${rules.length - on} paused`;
  $("#posts").replaceChildren(...rules.map(card));
  empty();
}

$("#add").addEventListener("click", () => {
  const list = $("#posts");
  if (!$(".new", list)) {
    const last = rules[0] || {};
    const item = card({ keywords: ["link"], public_replies: last.public_replies || ["sent! ♡"] }, -1);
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
