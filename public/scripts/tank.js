import { Ink, rasterize } from "./wordmark.js"

const margin = 6
const stepsPerSecond = 120
const maxStepsPerFrame = 3
const minFrameGap = 12
const compactWordmarkWidth = 85
const compactBelow = 512
const tileBits = 3
const tileSize = 1 << tileBits
const intensity = 0.7
const waveSpeed = 0.45
const calm = 0.01
const refraction = 14
const areaPerHost = 18000
const placementAttempts = 240
const labelAdvance = 7
const labelPadding = 6
const labelReach = 3
const clearance = 4
const compactClearance = 1
const walkway = 34
const replyRange = 260
const replyThreshold = 0.012 * intensity
const replyTimeout = 4000
const holdDelay = 200
const chargeDuration = 1200
const suction = 0.05

const bayer = buildBayer()

function buildBayer() {
  let matrix = [[0]]
  while (matrix.length < 8) {
    const size = matrix.length
    matrix = Array.from({ length: size * 2 }, (_, y) =>
      Array.from(
        { length: size * 2 },
        (_, x) => 4 * matrix[y % size][x % size] + [0, 2, 3, 1][(y < size ? 0 : 2) + (x < size ? 0 : 1)],
      ),
    )
  }
  return Float32Array.from(matrix.flat(), (value) => (value + 0.5) / 64)
}

function hash(x, y) {
  let value = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1)
  value = Math.imul(value ^ (value >>> 15), 0x85ebca6b)
  return ((value ^ (value >>> 13)) >>> 0) / 2 ** 32
}

function buildLattice(length, scale, offset) {
  return Array.from({ length }, (_, position) => {
    const point = position / scale + offset
    const index = Math.floor(point)
    const fraction = point - index
    return { index, weight: fraction * fraction * (3 - 2 * fraction) }
  })
}

function addNoise(field, width, height, { offset, scaleX, scaleY, strength }) {
  const columns = buildLattice(width, scaleX, offset)
  const rows = buildLattice(height, scaleY, 0)
  const first = columns[0].index
  const corners = new Float32Array(columns[width - 1].index - first + 2)
  for (let y = 0; y < height; y++) {
    const { index: top, weight: down } = rows[y]
    for (let corner = 0; corner < corners.length; corner++) {
      const above = hash(first + corner, top)
      corners[corner] = above + (hash(first + corner, top + 1) - above) * down
    }
    for (let x = 0; x < width; x++) {
      const { index, weight } = columns[x]
      const left = corners[index - first]
      field[y * width + x] += (left + (corners[index - first + 1] - left) * weight) * strength
    }
  }
}

function readColor(styles, name) {
  const value = parseInt(styles.getPropertyValue(name).trim().slice(1), 16)
  return (0xff000000 | ((value & 0xff) << 16) | (value & 0xff00) | (value >> 16)) >>> 0
}

export class Tank {
  constructor(container, { ferris, onHosts, onLand, onReply, patches }) {
    this.container = container
    this.canvas = container.querySelector("canvas")
    this.context = this.canvas.getContext("2d")
    this.wordmarkElement = document.querySelector(".wordmark")
    this.ferris = ferris
    this.onHosts = onHosts
    this.onLand = onLand
    this.onReply = onReply
    this.patches = patches
    this.frame = 0
    this.held = null
    this.recolor()
    this.rebuild()
  }

  get still() {
    return document.documentElement.dataset.effects === "off"
  }

  recolor() {
    const styles = getComputedStyle(document.documentElement)
    this.colors = {
      accent: readColor(styles, "--accent"),
      ink: readColor(styles, "--ink"),
      quiet: readColor(styles, "--quiet"),
      rule: readColor(styles, "--rule"),
      swell: readColor(styles, "--swell"),
    }
    this.refresh()
  }

  refresh() {
    this.awake?.fill(1)
    this.wake()
  }

  rebuild() {
    const bounds = this.container.getBoundingClientRect()
    const cell = this.chooseCell()
    const width = Math.ceil(bounds.width / cell)
    const height = Math.ceil(bounds.height / cell)

    this.cell = cell
    this.width = width
    this.height = height
    this.canvas.width = width
    this.canvas.height = height
    this.canvas.style.width = `${width * cell}px`
    this.canvas.style.height = `${height * cell}px`
    this.image = this.context.createImageData(width, height)
    this.pixels = new Uint32Array(this.image.data.buffer)

    this.now = new Float32Array(width * height)
    this.before = new Float32Array(width * height)
    this.tilesAcross = Math.ceil(width / tileSize)
    this.tilesDown = Math.ceil(height / tileSize)
    this.awake = new Uint8Array(this.tilesAcross * this.tilesDown).fill(1)
    this.moving = new Uint8Array(this.tilesAcross * this.tilesDown)
    this.ping = null
    this.buildRetention(bounds)
    this.buildThresholds()
    this.buildWordmark(bounds)
    this.ferris.place(this.wordmark, width)
    this.buildHosts()
    this.paint(performance.now())
    this.wake()
  }

  chooseCell() {
    const available = this.wordmarkElement.clientWidth
    this.compact = available < compactBelow
    if (!this.compact) return 3
    return Math.min(4, Math.floor((available / compactWordmarkWidth) * devicePixelRatio) / devicePixelRatio)
  }

  buildThresholds() {
    const { height, retention, width } = this
    const depth = new Float32Array(width * height)
    addNoise(depth, width, height, { offset: 0, scaleX: 70, scaleY: 45, strength: 0.7 })
    addNoise(depth, width, height, { offset: 90, scaleX: 24, scaleY: 16, strength: 0.3 })
    this.thresholds = new Float32Array(width * height).fill(Infinity)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const index = y * width + x
        if (retention[index] === 0) continue
        this.thresholds[index] = bayer[(y & 7) * 8 + (x & 7)] - Math.max(0, depth[index] - 0.42) * 0.55
      }
  }

  buildRetention(bounds) {
    const { height, width } = this
    this.retention = new Float32Array(width * height)
    for (let y = 1; y < height - 1; y++)
      for (let x = 1; x < width - 1; x++) {
        const edge = Math.min(x, y, width - 1 - x, height - 1 - y)
        this.retention[y * width + x] = edge < 5 ? 0.9 + edge * 0.0176 : 0.988
      }

    this.obstacles = [this.toCells(document.querySelector("footer").getBoundingClientRect(), bounds)]
    const range = document.createRange()
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      if (!node.data.trim() || node.parentElement.closest(".wordmark, .hosts")) continue
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) this.carve(rect, bounds)
    }
    for (const label of document.querySelectorAll(".toggle span")) this.carve(label.getBoundingClientRect(), bounds)
  }

  toCells(rect, bounds) {
    const { cell } = this
    return {
      bottom: Math.min(this.height, Math.ceil((rect.bottom - bounds.top) / cell)),
      left: Math.max(0, Math.floor((rect.left - bounds.left - margin) / cell)),
      right: Math.min(this.width, Math.ceil((rect.right - bounds.left + margin) / cell)),
      top: Math.max(0, Math.floor((rect.top - bounds.top) / cell)),
    }
  }

  carve(rect, bounds) {
    const area = this.toCells(rect, bounds)
    for (let y = area.top; y < area.bottom; y++)
      this.retention.fill(0, y * this.width + area.left, y * this.width + area.right)
    this.obstacles.push(area)
  }

  buildWordmark(bounds) {
    const { cell } = this
    const rect = this.wordmarkElement.getBoundingClientRect()
    this.wordmark = {
      ...rasterize(this.compact ? 1 : 2),
      left: Math.round((rect.left - bounds.left) / cell),
      top: Math.round((rect.top - bounds.top) / cell),
    }
    document.documentElement.classList.add("painted")
  }

  buildHosts() {
    const { cell } = this
    const { height, left, top, width } = this.wordmark
    const taken = new Uint8Array(this.retention.length)
    const take = (from, to, start, end) => {
      for (let y = Math.max(0, start); y < Math.min(this.height, end); y++)
        taken.fill(1, y * this.width + Math.max(0, from), y * this.width + Math.min(this.width, to))
    }
    take(left - 2, left + width + 2, top - walkway, top + height + 3)
    const gap = this.compact ? compactClearance : clearance
    for (const area of this.obstacles) take(area.left - gap, area.right + gap, area.top - gap, area.bottom + gap)

    const count = Math.round((this.width * this.height * cell ** 2) / areaPerHost)
    this.hosts = this.patches.slice(0, count).flatMap((patch, index) => {
      const name = patch.split("/")[1]
      const span = 5 + Math.ceil((name.length * labelAdvance + labelPadding) / cell)
      for (let attempt = 0; attempt < placementAttempts; attempt++) {
        const seed = index * placementAttempts + attempt
        const start = Math.floor(2 + hash(seed, 1) * (this.width - span - 4))
        const y = Math.floor(5 + hash(seed, 2) * (this.height - 10))
        if (!this.isFree(taken, start, start + span, y)) continue
        take(start - 2, start + span + 2, y - labelReach - 2, y + labelReach + 3)
        const flipped = hash(seed, 3) > 0.5
        return [
          { flipped, lit: 0, name, patch, replied: null, span, start, x: flipped ? start + span - 2 : start + 1, y },
        ]
      }
      return []
    })
    this.onHosts(this.hosts, cell)
  }

  isFree(taken, from, to, y) {
    for (let row = y - labelReach; row <= y + labelReach; row++)
      for (let column = from; column < to; column++) if (taken[row * this.width + column]) return false
    return true
  }

  light(host) {
    host.lit = performance.now() + 1200
    this.wake()
  }

  disturb(x, y, strength, radius) {
    const centerX = Math.round(x / this.cell)
    const centerY = Math.round(y / this.cell)
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        const column = centerX + dx
        const row = centerY + dy
        if (column < 1 || row < 1 || column >= this.width - 1 || row >= this.height - 1) continue
        const falloff = Math.max(0, 1 - Math.hypot(dx, dy) / (radius + 1))
        this.now[row * this.width + column] += intensity * strength * falloff * falloff
      }
    this.include(centerX, centerY, radius + maxStepsPerFrame + 1)
    this.wake()
  }

  include(x, y, reach) {
    const { awake, tilesAcross, tilesDown } = this
    const left = Math.max(0, (x - reach) >> tileBits)
    const right = Math.min(tilesAcross - 1, (x + reach) >> tileBits)
    const top = Math.max(0, (y - reach) >> tileBits)
    const bottom = Math.min(tilesDown - 1, (y + reach) >> tileBits)
    for (let row = top; row <= bottom; row++) awake.fill(1, row * tilesAcross + left, row * tilesAcross + right + 1)
  }

  forEachRun(visit) {
    const { awake, height, tilesAcross, tilesDown, width } = this
    for (let row = 0; row < tilesDown; row++) {
      const tiles = row * tilesAcross
      const top = Math.max(1, row * tileSize)
      const bottom = Math.min(height - 1, (row + 1) * tileSize)
      for (let column = 0; column < tilesAcross; column++) {
        if (!awake[tiles + column]) continue
        const start = column
        while (column < tilesAcross && awake[tiles + column]) column++
        visit(Math.max(1, start * tileSize), Math.min(width - 1, column * tileSize), top, bottom)
      }
    }
  }

  settle() {
    const { awake, before, height, moving, now, tilesAcross, tilesDown, width } = this
    let isMoving = false
    for (let row = 0; row < tilesDown; row++)
      for (let column = 0; column < tilesAcross; column++) {
        const tile = row * tilesAcross + column
        const wasAwake = awake[tile]
        awake[tile] = this.isNearMotion(column, row) ? 1 : 0
        if (awake[tile]) isMoving = true
        else if (wasAwake)
          for (let y = row * tileSize; y < Math.min(height, (row + 1) * tileSize); y++) {
            const from = y * width + column * tileSize
            const to = Math.min(from + tileSize, (y + 1) * width)
            now.fill(0, from, to)
            before.fill(0, from, to)
          }
      }
    moving.fill(0)
    return isMoving
  }

  isNearMotion(column, row) {
    const { moving, tilesAcross, tilesDown } = this
    for (let y = Math.max(0, row - 1); y <= Math.min(tilesDown - 1, row + 1); y++)
      for (let x = Math.max(0, column - 1); x <= Math.min(tilesAcross - 1, column + 1); x++)
        if (moving[y * tilesAcross + x]) return true
    return false
  }

  hold(x, y) {
    this.held = { since: performance.now(), x, y }
    this.wake()
  }

  drag(x, y) {
    if (this.held) Object.assign(this.held, { x, y })
  }

  release() {
    const charge = this.chargeAt(performance.now())
    this.held = null
    return charge
  }

  chargeAt(time) {
    if (!this.held) return 0
    return Math.max(0, Math.min(1, (time - this.held.since - holdDelay) / chargeDuration))
  }

  sendPing(x, y, charge) {
    if (this.still) return
    this.ping = {
      expires: performance.now() + replyTimeout,
      reach: replyRange * (1 + charge * 1.5),
      x: x / this.cell,
      y: y / this.cell,
    }
    this.ferris.walkTo(x / this.cell)
    this.disturb(x, y, 1.4 + charge * 3.6, 4 + Math.round(charge * 5))
  }

  splash(x, y) {
    if (!this.still) this.disturb(x, y, 1.1, 4)
  }

  drip() {
    const host = this.hosts[Math.floor(Math.random() * this.hosts.length)]
    if (!host) return
    this.disturb(host.x * this.cell, host.y * this.cell, 0.8, 3)
    this.ferris.walkTo(host.x)
  }

  hop() {
    if (this.still || !this.ferris.hop()) return false
    this.wake()
    return true
  }

  blink() {
    if (this.still) return
    this.ferris.blink(performance.now())
    this.wake()
  }

  land(impact) {
    const { x, y } = this.ferris.feet
    const strength = 0.2 + impact * 4
    const radius = 2 + Math.round(impact * 7)
    this.disturb((x - 8) * this.cell, y * this.cell, strength, radius)
    this.disturb((x + 8) * this.cell, y * this.cell, strength, radius)
    this.onLand(impact)
  }

  wake() {
    if (this.frame) return
    this.last = performance.now()
    this.owed = 0
    this.frame = requestAnimationFrame((time) => this.tick(time))
  }

  tick(time) {
    if (time - this.last < minFrameGap) {
      this.frame = requestAnimationFrame((next) => this.tick(next))
      return
    }
    if (this.still) {
      this.now.fill(0)
      this.before.fill(0)
      this.ferris.rest()
    } else {
      this.owed += (Math.max(0, time - this.last) / 1000) * stepsPerSecond
      const steps = Math.min(maxStepsPerFrame, Math.floor(this.owed))
      this.owed = Math.min(1, this.owed - steps)
      for (let step = 0; step < steps; step++) {
        this.step()
        const impact = this.ferris.step()
        if (impact > 0) this.land(impact)
        const charge = this.chargeAt(time)
        if (charge > 0) this.disturb(this.held.x, this.held.y, -suction * charge, 3 + Math.round(charge * 3))
      }
    }
    this.last = time
    this.answer(time)
    for (const host of this.hosts) {
      const glowing = host.lit > time
      if (host.glowing === glowing) continue
      host.glowing = glowing
      this.include(host.x, host.y, 2)
    }
    if (this.ferris.isBusy(time)) {
      const { x, y } = this.ferris.center
      this.include(x, y, 24)
    }
    const isMoving = this.paint(time)
    const isAwake =
      this.held !== null ||
      isMoving ||
      this.ferris.isBusy(time) ||
      time < this.ferris.closedUntil ||
      this.hosts.some(({ glowing }) => glowing)
    this.frame = isAwake ? requestAnimationFrame((next) => this.tick(next)) : 0
  }

  step() {
    const { before, now, retention, width } = this
    this.forEachRun((left, right, top, bottom) => {
      for (let y = top; y < bottom; y++) {
        const end = y * width + right
        let index = y * width + left
        let west = now[index - 1]
        let here = now[index]
        for (; index < end; index++) {
          const east = now[index + 1]
          const pull = west + east + now[index - width] + now[index + width] - 4 * here
          before[index] = (2 * here - before[index] + waveSpeed * pull) * retention[index]
          west = here
          here = east
        }
      }
    })
    this.now = before
    this.before = now
  }

  answer(time) {
    const { ping } = this
    if (!ping || time > ping.expires) return
    for (const host of this.hosts) {
      if (host.replied === ping || Math.hypot(host.x - ping.x, host.y - ping.y) * this.cell > ping.reach) continue
      if (Math.abs(this.now[host.y * this.width + host.x]) < replyThreshold) continue
      host.replied = ping
      host.lit = time + 1200
      this.disturb(host.x * this.cell, host.y * this.cell, 0.5, 2)
      this.onReply(host)
    }
  }

  paint(time) {
    const { colors, moving, now, pixels, thresholds, tilesAcross, width } = this
    const { ink, quiet, rule, swell } = colors
    const dirty = { bottom: 0, left: width, right: 0, top: this.height }
    this.forEachRun((left, right, top, bottom) => {
      dirty.left = Math.min(dirty.left, left)
      dirty.right = Math.max(dirty.right, right)
      dirty.top = Math.min(dirty.top, top)
      dirty.bottom = bottom
      for (let y = top; y < bottom; y++) {
        const row = y * width
        const tiles = (y >> tileBits) * tilesAcross
        for (let x = left; x < right; x++) {
          const index = row + x
          const level = now[index]
          const motion = Math.abs(level - now[index - width - 1]) * 2 + Math.abs(level) * 0.8
          if (motion <= calm) {
            pixels[index] = thresholds[index] < 0 ? quiet : 0
            continue
          }
          moving[tiles + (x >> tileBits)] = 1
          const light = motion > 0.775 ? 0.62 : motion * 0.8
          pixels[index] =
            light <= thresholds[index] ? 0 : motion > 0.5 ? ink : motion > 0.2 ? swell : motion > 0.05 ? rule : quiet
        }
      }
    })

    if (dirty.right > dirty.left) {
      this.paintHosts()
      this.paintWordmark(dirty)
      this.ferris.paint(pixels, width, time)
      this.context.putImageData(
        this.image,
        0,
        0,
        dirty.left,
        dirty.top,
        dirty.right - dirty.left,
        dirty.bottom - dirty.top,
      )
    }
    return this.settle()
  }

  paintHosts() {
    for (const { glowing, x, y } of this.hosts) {
      const color = glowing ? this.colors.accent : this.colors.rule
      const index = y * this.width + x
      for (const offset of [0, -1, 1, -this.width, this.width]) this.pixels[index + offset] = color
    }
  }

  paintWordmark(dirty) {
    const { colors, now, pixels, width, wordmark } = this
    const spill = 8
    if (dirty.top >= wordmark.top + wordmark.height + spill || dirty.bottom <= wordmark.top - spill) return
    for (let y = -spill; y < wordmark.height + spill; y++)
      for (let x = -spill; x < wordmark.width + spill; x++) {
        const column = wordmark.left + x
        const row = wordmark.top + y
        if (column < 1 || row < 1 || column >= width - 1 || row >= this.height - 1) continue
        const index = row * width + column
        const sourceX = x + Math.round((now[index + 1] - now[index - 1]) * refraction)
        const sourceY = y + Math.round((now[index + width] - now[index - width]) * refraction)
        if (sourceX < 0 || sourceY < 0 || sourceX >= wordmark.width || sourceY >= wordmark.height) continue
        const ink = wordmark.data[sourceY * wordmark.width + sourceX]
        if (ink !== Ink.none) pixels[index] = ink === Ink.accent ? colors.accent : colors.ink
      }
  }
}
