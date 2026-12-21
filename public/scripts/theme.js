const root = document.documentElement
const papers = { dark: "#17110d", light: "#f4e4d0" }

function applyTheme(theme) {
  root.dataset.theme = theme
  document.querySelector("meta[name=theme-color]").content = papers[theme]
}

function preferredTheme() {
  return localStorage.getItem("theme") ?? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
}

function applyEffects() {
  root.dataset.effects =
    localStorage.getItem("effects") ?? (matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : "on")
}

applyTheme(preferredTheme())
applyEffects()
