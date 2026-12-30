import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const css = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')

function luminance(hex) {
  const rgb = hex
    .match(/[a-f\d]{2}/gi)
    .map((value) => parseInt(value, 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
}

const ratio = (a, b) => {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (values[0] + 0.05) / (values[1] + 0.05)
}

function extractBlock(theme) {
  const marker = `html[data-theme='${theme}']`
  const index = css.indexOf(marker)
  assert.ok(index >= 0, `missing theme block for ${theme}`)
  const start = css.indexOf('{', index)
  const end = css.indexOf('}', start)
  return css.slice(start + 1, end)
}

let count = 0
for (const theme of ['light', 'dark']) {
  const block = extractBlock(theme)
  const tokens = Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[a-f\d]{6})(?=;)/gi)].map((match) => [match[1], match[2]]),
  )
  for (const foreground of ['ink', 'ink-soft', 'ink-faint', 'accent', 'gold']) {
    for (const background of ['paper', 'surface', 'surface-solid', 'surface-muted']) {
      assert.ok(tokens[foreground], `${theme}: missing --${foreground}`)
      assert.ok(tokens[background], `${theme}: missing --${background}`)
      const value = ratio(tokens[foreground], tokens[background])
      assert.ok(value >= 4.5, `${theme}: --${foreground} (${tokens[foreground]}) on --${background} (${tokens[background]}): ${value.toFixed(2)} < 4.5`)
      console.log(`${theme}: --${foreground} / --${background}: ${value.toFixed(2)}:1`)
      count += 1
    }
  }
}

console.log(`${count} active token contrast checks passed (WCAG AA >= 4.5:1).`)
