import { Ferris } from "./ferris.js"
import { haptic } from "./haptics.js"
import { count, setUpPackets } from "./packets.js"
import { patches } from "./patches.js"
import { Tank } from "./tank.js"

const interactive = "a, button, label"
const labelDuration = 4000
const container = document.querySelector(".tank")
const hostLayer = document.querySelector(".hosts")
const canHover = matchMedia("(hover: hover)")
const pageTide = document.documentElement.dataset.tide

let wash = null

const ferris = new Ferris(Number(sessionStorage.getItem("ferris") ?? 70))
const shuffled = patches
  .map((patch) => ({ order: Math.random(), patch }))
  .sort((left, right) => left.order - right.order)
  .map(({ patch }) => patch)

const tank = new Tank(container, {
  ferris,
  onHosts(hosts, cell) {
    hostLayer.style.setProperty("--cell", `${cell}px`)
    hostLayer.replaceChildren(...hosts.map((host) => createHost(host, cell)))
  },
  onLand(impact) {
    haptic(impact > 0.4 ? "thump" : "land")
  },
  onReply(host) {
    count("received")
    haptic("reply")
    reveal(host)
  },
  patches: shuffled,
})

function createHost(host, cell) {
  const link = document.createElement("a")
  link.className = host.flipped ? "host flipped" : "host"
  link.href = `https://github.com/${host.patch.replace("#", "/pull/")}`
  link.tabIndex = -1
  link.style.left = `${host.start * cell}px`
  link.style.top = `${(host.y - 3) * cell}px`
  link.style.width = `${host.span * cell}px`

  const label = document.createElement("span")
  label.textContent = host.name
  const plus = document.createElement("i")
  link.append(plus, label)

  link.addEventListener("mouseenter", () => tank.light(host))
  link.addEventListener("click", (event) => {
    if (canHover.matches || tank.still || event.target !== plus) return haptic("tick")
    event.preventDefault()
    ping(event.pageX, event.pageY)
  })
  host.element = link
  return link
}

function reveal(host) {
  clearTimeout(host.timer)
  host.element.classList.add("lit")
  host.timer = setTimeout(() => host.element.classList.remove("lit"), labelDuration)
}

function ping(x, y, charge = 0) {
  count("sent")
  haptic(charge > 0.5 ? "surge" : "ping")
  tank.sendPing(x, y, charge)
}

function splash(element) {
  const bounds = element.getBoundingClientRect()
  tank.splash(bounds.left + scrollX + bounds.width / 2, bounds.top + scrollY - 6)
}

function setUpWater() {
  let previous = null
  let poked = false
  let charge = 0
  addEventListener(
    "pointermove",
    ({ pageX, pageY, target }) => {
      const overFerris = !target.closest(interactive) && ferris.contains(pageX / tank.cell, pageY / tank.cell)
      document.documentElement.classList.toggle("over-ferris", overFerris)
      if (previous && !tank.still) {
        const distance = Math.hypot(pageX - previous.x, pageY - previous.y)
        const stamps = Math.min(24, Math.ceil(distance / 6))
        for (let stamp = 1; stamp <= stamps; stamp++)
          tank.disturb(
            previous.x + ((pageX - previous.x) * stamp) / stamps,
            previous.y + ((pageY - previous.y) * stamp) / stamps,
            Math.min(0.16, 0.035 + distance / 270),
            2,
          )
      }
      previous = { x: pageX, y: pageY }
      tank.drag(pageX, pageY)
    },
    { passive: true },
  )
  document.documentElement.addEventListener("pointerleave", () => (previous = null))
  addEventListener("pointerup", ({ pointerType }) => {
    if (pointerType !== "mouse") previous = null
  })

  addEventListener("pointerdown", ({ button, clientX, clientY, isPrimary, pageX, pageY, target }) => {
    poked = false
    const pressed = target.closest(".host") ? document.elementFromPoint(clientX, clientY) : target
    if (button !== 0 || !isPrimary || tank.still || pressed.closest(interactive)) return
    if (!ferris.contains(pageX / tank.cell, pageY / tank.cell)) {
      poked = true
      return tank.hold(pageX, pageY)
    }
    if (tank.hop()) haptic("hop")
  })
  addEventListener("pointerup", ({ isPrimary, pageX, pageY }) => {
    if (!isPrimary || !tank.held) return
    charge = tank.release()
    if (getSelection().isCollapsed) ping(pageX, pageY, charge)
  })
  addEventListener(
    "click",
    (event) => {
      if (!poked || !(charge > 0 || event.target.closest(".host"))) return
      event.preventDefault()
      event.stopPropagation()
    },
    { capture: true },
  )
  addEventListener("pointercancel", () => tank.release())
  addEventListener("blur", () => tank.release())
  addEventListener("contextmenu", (event) => {
    if (tank.held) event.preventDefault()
  })

  setInterval(() => {
    if (!document.hidden && !tank.still) tank.drip()
  }, 9000)
  setInterval(() => {
    if (!document.hidden) tank.blink()
  }, 3700)
}

function setUpNavigation() {
  addEventListener("pagehide", () => sessionStorage.setItem("ferris", ferris.x))
  addEventListener("pagereveal", ({ viewTransition }) => {
    if (tank.still) viewTransition?.skipTransition()
    else if (viewTransition) splash(document.querySelector("nav [aria-current]"))
  })
  addEventListener("pageshow", ({ persisted }) => {
    if (!persisted) return
    syncTheme()
    syncEffects()
  })
}

function setUpLayout() {
  let size = ""
  let timer = 0
  const rebuild = () => {
    size = `${container.clientWidth}x${container.clientHeight}`
    tank.rebuild()
  }
  new ResizeObserver(() => {
    if (size === `${container.clientWidth}x${container.clientHeight}`) return
    clearTimeout(timer)
    timer = setTimeout(rebuild, 80)
  }).observe(container)
  document.fonts.ready.then(rebuild)
}

function syncTheme() {
  const theme = preferredTheme()
  applyTheme(theme)
  document.querySelector(".theme input").checked = theme === "light"
  tank.recolor()
}

async function washTheme() {
  const { dataset } = document.documentElement
  const rising = preferredTheme() === "light"
  dataset.axis = "y"
  dataset.tide = rising ? "in" : "out"
  const transition = document.startViewTransition(syncTheme)
  wash = transition
  await (rising ? transition.updateCallbackDone : transition.finished)
  if (wash === transition) splash(document.querySelector(".theme"))
  await transition.finished
  if (wash !== transition) return
  delete dataset.axis
  dataset.tide = pageTide
}

function setUpTheme() {
  const input = document.querySelector(".theme input")
  input.checked = document.documentElement.dataset.theme === "light"
  input.addEventListener("change", () => {
    localStorage.setItem("theme", input.checked ? "light" : "dark")
    haptic("tick")
    if (document.startViewTransition && !tank.still) washTheme()
    else syncTheme()
  })
}

function syncEffects() {
  applyEffects()
  document.querySelector(".effects input").checked = !tank.still
  tank.release()
  tank.refresh()
}

function setUpEffects() {
  const input = document.querySelector(".effects input")
  input.checked = !tank.still
  input.addEventListener("change", () => {
    localStorage.setItem("effects", input.checked ? "on" : "off")
    haptic("tick")
    syncEffects()
  })
}

function setUpEmail() {
  const email = document.querySelector(".email")
  if (!email) return
  const link = document.createElement("a")
  link.textContent = `${email.dataset.user}@${email.dataset.host}`
  link.href = `mailto:${link.textContent}`
  email.replaceWith(link)
}

function setUpCopying() {
  for (const button of document.querySelectorAll("[data-copy]")) {
    let timer = 0
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy)
        button.dataset.status = "copied"
        haptic("copy")
        splash(button)
      } catch {
        button.dataset.status = "copy failed"
      }
      button.ariaLabel = button.dataset.status
      button.classList.add("flooded")
      clearTimeout(timer)
      timer = setTimeout(() => {
        button.classList.remove("flooded")
        button.ariaLabel = null
      }, 1600)
    })
  }
}

function setUpLinks() {
  for (const link of document.querySelectorAll("nav a, main a")) link.addEventListener("click", () => haptic("tick"))
}

setUpEmail()
setUpTheme()
setUpEffects()
setUpCopying()
setUpLinks()
setUpNavigation()
setUpPackets()
setUpLayout()
setUpWater()
