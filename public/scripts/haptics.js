const patterns = {
  copy: [10, 40, 18],
  hop: 12,
  land: 24,
  ping: 14,
  reply: 7,
  surge: [20, 30, 45],
  thump: [120, 40, 60],
  tick: 8,
}

export function haptic(name) {
  navigator.vibrate?.(patterns[name])
}
