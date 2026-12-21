const glyphs = {
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  I: ["###", ".#.", ".#.", ".#.", ".#.", ".#.", "###"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  e: [".....", ".....", ".###.", "#...#", "#####", "#....", ".###."],
  n: [".....", ".....", "#.##.", "##..#", "#...#", "#...#", "#...#"],
  o: [".....", ".....", ".###.", "#...#", "#...#", "#...#", ".###."],
  r: [".....", ".....", "#.##.", "##..#", "#....", "#....", "#...."],
  t: [".#..", ".#..", "###.", ".#..", ".#..", ".#..", "..##"],
}

const words = ["Error", "No", "Internet"]
const glyphHeight = 7

export const Ink = { none: 0, plain: 1, accent: 2 }

export function rasterize(scale) {
  const pixels = []
  let x = 0
  for (const word of words) {
    const ink = word === "Error" ? Ink.accent : Ink.plain
    for (const letter of word) {
      const glyph = glyphs[letter]
      glyph.forEach((row, dy) =>
        [...row].forEach((dot, dx) => {
          if (dot === "#") pixels.push([x + dx, dy, ink])
        }),
      )
      x += glyph[0].length + 1
    }
  }

  const width = (x - 1) * scale
  const height = glyphHeight * scale
  const data = new Uint8Array(width * height)
  for (const [x, y, ink] of pixels)
    for (let dy = 0; dy < scale; dy++)
      for (let dx = 0; dx < scale; dx++) data[(y * scale + dy) * width + x * scale + dx] = ink

  const tops = Array.from({ length: width }, (_, x) => {
    for (let y = 0; y < height; y++) if (data[y * width + x] !== Ink.none) return y
    return height
  })

  return { data, height, tops, width }
}
