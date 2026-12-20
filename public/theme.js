// loaded before the page draws, so the colors don't flash. the choice stays in this browser.
const THEMES = {
  lilac: ["Lilac", "#e8e5ef"],
  blackpink: ["Black and pink", "#0d070b"],
  sky: ["Sky", "#e1e9f2"],
  matcha: ["Matcha", "#e6ebe0"],
  midnight: ["Midnight", "#13111d"],
};
const THEME_KEY = "autodm_theme";

function currentTheme() {
  let saved;
  try {
    saved = localStorage.getItem(THEME_KEY);
  } catch {}
  if (Object.hasOwn(THEMES, saved || "")) return saved;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "midnight" : "lilac";
}

function useTheme(name) {
  document.documentElement.dataset.theme = name;
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", THEMES[name][1]);
}

useTheme(currentTheme());
