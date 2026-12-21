const endpoint = "packets"
const batchDelay = 5000
const output = document.querySelector(".packets")

let totals = JSON.parse(sessionStorage.getItem("packets"))
let unsent = { received: 0, sent: 0 }
let unconfirmed = { received: 0, sent: 0 }
let stream = null
let timer = 0

const combine = (left, right, operation) => ({
  received: operation(left.received, right.received),
  sent: operation(left.sent, right.sent),
})
const add = (left, right) => left + right
const subtract = (left, right) => left - right
const isEmpty = ({ received, sent }) => received + sent === 0

function report() {
  if (!totals && isEmpty(unconfirmed)) return
  const { received, sent } = totals ? combine(totals, unconfirmed, add) : unconfirmed
  output.textContent = `${sent.toLocaleString("en")} sent, ${received.toLocaleString("en")} received`
}

function confirm(latest) {
  totals = totals ? combine(totals, latest, Math.max) : latest
  report()
}

async function flush() {
  clearTimeout(timer)
  timer = 0
  if (isEmpty(unsent)) return
  const batch = unsent
  unsent = { received: 0, sent: 0 }
  try {
    const response = await fetch(endpoint, {
      body: JSON.stringify(batch),
      headers: { "content-type": "application/json" },
      keepalive: true,
      method: "POST",
    })
    if (!response.ok) throw new Error(`failed to count packets: ${response.status}`)
    const latest = await response.json()
    unconfirmed = combine(unconfirmed, batch, subtract)
    confirm(latest)
  } catch (error) {
    unsent = combine(unsent, batch, add)
    console.warn(error)
  }
}

export function count(kind) {
  unsent[kind]++
  unconfirmed[kind]++
  report()
  timer ||= setTimeout(flush, batchDelay)
}

function connect() {
  if (stream) return
  stream = new EventSource(endpoint)
  stream.addEventListener("message", ({ data }) => {
    if (isEmpty(unconfirmed)) confirm(JSON.parse(data))
  })
}

function disconnect() {
  stream?.close()
  stream = null
  if (totals) sessionStorage.setItem("packets", JSON.stringify(combine(totals, unconfirmed, add)))
  flush()
}

export function setUpPackets() {
  report()
  const sync = () => (document.hidden ? disconnect() : connect())
  addEventListener("pagehide", disconnect)
  addEventListener("pageshow", sync)
  document.addEventListener("visibilitychange", sync)
}
