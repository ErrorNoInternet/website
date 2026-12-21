const sprite = [
  ".............sssssssss..........",
  "...........ssssssoosssss........",
  ".........ssssooooooooossss......",
  "........ssoooooooooooooosss.....",
  ".......ssoooooooooooooooooss....",
  ".......ssoooooooopppooooooos....",
  "......ssoooooooppppppppooooss...",
  "......ssoooooppppppppppoooooss..",
  ".....ssooooooppppppppppoooooss..",
  ".....ssookkkopppppppkkkpooooss..",
  "..ssssookwwkkppppppkwwkkpoooos..",
  ".ooooosokwkkkppppppkwkkkpoopoos.",
  ".oooooookkkkkpppkppkkkkkpooppos.",
  ".soooooookkkpppkkpppkkkpoooopps.",
  ".sooooooooooppppkppppppoooooopp.",
  "ooooooooooooooppppppppooosoooos.",
  ".oossssooooooooooooooooooossss..",
  "...ossooooooooooooooooooooosss..",
  "..ooosoooooooooooooooooooooss...",
  ".sooooooossooooooooooosssooos...",
  ".sooooooossssssssssssssssooooo..",
  "..sooooos..ssssssssssssssooopoo.",
  "...oooos...............sssoopos.",
  "........................sosooo..",
  ".........................ss.....",
]
const palette = { k: "#000000", o: "#ff6600", p: "#ff6666", s: "#878500", w: "#ffffff" }
const eyes = { bottom: 13, lashes: 12, top: 9 }
const isMouth = (x) => x > 13 && x < 18

const height = sprite.length
const width = sprite[0].length
const soles = Array.from({ length: width }, (_, x) => sprite.findLastIndex((row) => row[x] !== ".") + 1)
const lookahead = 5
const stride = 0.24
const jump = 0.63
const topSpeed = 2.4
const gravity = 0.027
const plungeGravity = 0.054
const hardestImpact = topSpeed * Math.sqrt(plungeGravity / gravity)
const blinkDuration = 140

function packColor(hex) {
  const value = parseInt(hex.slice(1), 16)
  return (0xff000000 | ((value & 0xff) << 16) | (value & 0xff00) | (value >> 16)) >>> 0
}

const colors = Object.fromEntries(Object.entries(palette).map(([key, hex]) => [key, packColor(hex)]))

export class Ferris {
  constructor(x) {
    this.x = x
    this.target = x
    this.lift = 0
    this.velocity = 0
    this.plunging = false
    this.closedUntil = 0
    this.pose = ""
  }

  place({ left, top, tops, width: wordmarkWidth }, tankWidth) {
    this.left = left
    this.top = top
    this.tops = tops
    this.end = Math.min(wordmarkWidth - width / 2, tankWidth - left * 2 - width)
    this.x = this.clamp(this.x)
    this.target = this.clamp(this.target)
    this.ground = this.findGround()
  }

  clamp(x) {
    return Math.max(0, Math.min(this.end, x))
  }

  findGround() {
    const x = Math.round(this.x)
    const ahead = Math.max(-lookahead, Math.min(lookahead, Math.round(this.target) - x))
    const from = Math.max(0, x + Math.min(0, ahead))
    const to = x + Math.max(0, ahead)
    let ground = Infinity
    for (let start = from; start <= to; start++)
      soles.forEach((sole, column) => {
        const top = this.tops[start + column]
        if (top !== undefined) ground = Math.min(ground, top + height - sole)
      })
    return ground
  }

  get column() {
    return this.left + Math.round(this.x)
  }

  get row() {
    const bob = this.x !== this.target && this.lift === 0 && Math.floor(this.x / 3) % 2 ? 1 : 0
    return this.top + Math.round(this.ground - this.lift) - height - bob
  }

  get center() {
    return { x: this.column + width / 2, y: this.row + Math.floor(height / 2) }
  }

  get feet() {
    return { x: this.column + width / 2, y: this.top + Math.round(this.ground) }
  }

  get isVisible() {
    return this.row + height > 0
  }

  contains(x, y) {
    return x >= this.column && x < this.column + width && y >= this.row && y < this.feet.y
  }

  walkTo(x) {
    this.target = this.clamp(x - this.left - width / 2)
  }

  hop() {
    if (this.plunging) return false
    this.velocity = Math.min(topSpeed, Math.max(0, this.velocity) + jump)
    return true
  }

  blink(time) {
    this.closedUntil = time + blinkDuration
  }

  rest() {
    this.x = this.target
    this.ground = this.findGround()
    this.lift = 0
    this.velocity = 0
    this.plunging = false
  }

  step() {
    const distance = this.target - this.x
    this.x = Math.abs(distance) <= stride ? this.target : this.x + Math.sign(distance) * stride
    const climb = this.findGround() - this.ground
    this.ground += Math.sign(climb) * Math.min(Math.abs(climb), stride)

    if (this.lift === 0 && this.velocity === 0) return 0
    this.lift += this.velocity
    if (!this.isVisible) this.plunging = true
    this.velocity -= this.plunging && this.velocity < 0 ? plungeGravity : gravity
    if (this.lift > 0) return 0
    const impact = Math.min(1, -this.velocity / hardestImpact)
    this.lift = 0
    this.velocity = 0
    this.plunging = false
    return impact
  }

  isBusy(time) {
    return (
      this.x !== this.target ||
      this.velocity !== 0 ||
      this.ground !== this.findGround() ||
      this.pose !== this.describe(time)
    )
  }

  describe(time) {
    return `${this.column},${this.row},${time < this.closedUntil}`
  }

  paint(pixels, stridePixels, time) {
    this.pose = this.describe(time)
    const closed = time < this.closedUntil
    const { column, row } = this
    for (let y = Math.max(0, -row); y < height; y++)
      for (let x = 0; x < width; x++) {
        let key = sprite[y][x]
        if (key === ".") continue
        if (closed && !isMouth(x) && y >= eyes.top && y <= eyes.bottom && (key === "k" || key === "w"))
          key = y === eyes.lashes ? "k" : "o"
        pixels[(row + y) * stridePixels + column + x] = colors[key]
      }
  }
}
