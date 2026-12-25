/**
 * Display metadata contract: icon, locale resources, detail documents and feature image.
 *
 * The plugin manager falls back to the npm name, the bilingual package description and a
 * generic glyph when these are missing, so they are part of the release rather than docs.
 * These assertions mirror the shared design contract and keep the four resources in sync.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8')

/** Forbidden constructs: the images must stay self-contained and text-free. */
const FORBIDDEN = ['<style', '<script', '<image', '<foreignObject', '<text', '<animate', ' onload', ' onclick']

/** Assert an SVG is self-contained and has the expected canvas. */
function expectSvg(file: string, width: number, height: number): string {
  const svg = read(file)
  expect(svg.trimStart().startsWith('<svg'), `${file} root element`).toBe(true)
  expect(svg).toContain(`width="${String(width)}"`)
  expect(svg).toContain(`height="${String(height)}"`)
  expect(svg).toContain(`viewBox="0 0 ${String(width)} ${String(height)}"`)
  for (const forbidden of FORBIDDEN) expect(svg.toLowerCase(), `${file} contains ${forbidden}`).not.toContain(forbidden)
  return svg
}

/** Axis-aligned box, in viewBox units. */
interface Bounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/**
 * Ink box of one path: every anchor and cubic control point, expanded by half the round
 * stroke (round caps/joins reach exactly `stroke / 2` past the outline).
 *
 * The metadata contract normally asserts strings, which is how a 2px stroke overflowed the
 * 5–31 optical range unnoticed. This walks `d` instead, so the *drawn* extent is checked.
 * Only the `M/L/H/V/C/Z` commands the family icons use are supported.
 * @param d - the path data.
 * @param stroke - rendered stroke width.
 */
function inkBounds(d: string, stroke: number): Bounds {
  const tokens = d.match(/[MLHVCZmlhvcz]|-?(?:\d+\.?\d*|\.\d+)/gu) ?? []
  let x = 0
  let y = 0
  let startX = 0
  let startY = 0
  let command = ''
  let firstMove = false
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  const touch = (px: number, py: number): void => {
    minX = Math.min(minX, px)
    maxX = Math.max(maxX, px)
    minY = Math.min(minY, py)
    maxY = Math.max(maxY, py)
  }
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index] ?? ''
    if (/^[a-z]$/iu.test(token)) {
      command = token
      index += 1
      if (command === 'Z' || command === 'z') {
        x = startX
        y = startY
      }
      firstMove = true
      continue
    }
    const read = (): number => {
      const value = Number(tokens[index] ?? '0')
      index += 1
      return value
    }
    const relative = command === command.toLowerCase()
    const at = (nx: number, ny: number): [number, number] => (relative ? [x + nx, y + ny] : [nx, ny])
    const upper = command.toUpperCase()
    if (upper === 'M' && firstMove) {
      const [nx, ny] = at(read(), read())
      x = nx
      y = ny
      startX = nx
      startY = ny
      firstMove = false
      touch(x, y)
    } else if (upper === 'M') {
      // Extra coordinate pairs after `M` are implicit `L`s sharing the moveto's relativity.
      const [nx, ny] = at(read(), read())
      x = nx
      y = ny
      touch(x, y)
    } else if (upper === 'L') {
      const [nx, ny] = at(read(), read())
      x = nx
      y = ny
      touch(x, y)
    } else if (upper === 'H') {
      x = relative ? x + read() : read()
      touch(x, y)
    } else if (upper === 'V') {
      y = relative ? y + read() : read()
      touch(x, y)
    } else if (upper === 'C') {
      const [c1x, c1y] = at(read(), read())
      const [c2x, c2y] = at(read(), read())
      const [endX, endY] = at(read(), read())
      touch(c1x, c1y)
      touch(c2x, c2y)
      x = endX
      y = endY
      touch(x, y)
    } else {
      throw new Error(`unsupported path command ${command}`)
    }
  }
  const half = stroke / 2
  return { minX: minX - half, maxX: maxX + half, minY: minY - half, maxY: maxY + half }
}

/** Read one locale document. */
function locale(file: string): { meta: { title: string; description: string; detail: string } } {
  return JSON.parse(read(file)) as { meta: { title: string; description: string; detail: string } }
}

describe('package manifest metadata', () => {
  const manifest = JSON.parse(read('package.json')) as {
    version: string
    exports: Record<string, unknown>
    files: string[]
    dependencies?: Record<string, string>
  }

  it('exports the icon and locale resources while keeping the runtime exports', () => {
    expect(manifest.exports['./icon']).toBe('./icon.svg')
    expect(manifest.exports['./locale/*.json']).toBe('./locale/*.json')
    expect(manifest.exports['.']).toBeDefined()
    expect(manifest.exports['./client']).toBeDefined()
    expect(manifest.exports['./package.json']).toBeDefined()
  })

  it('ships the icon, locales and docs in the published file list', () => {
    for (const entry of ['icon.svg', 'locale', 'docs', 'lib', 'assets', 'cordis.patch.yml', 'README.md', 'README.zh.md', 'LICENSE', 'ROADMAP.md']) {
      expect(manifest.files, entry).toContain(entry)
    }
  })

  it('keeps the version in sync with the changelog', () => {
    const heading = /^## \[([^\]]+)\]/mu.exec(read('CHANGELOG.md'))
    expect(heading?.[1]).toBe(manifest.version)
    expect(manifest.version).toBe('0.10.9')
  })

  it('adds no runtime dependency', () => {
    expect(Object.keys(manifest.dependencies ?? {})).toEqual(['@deepseek-ai/schemastery'])
  })
})

describe('locale resources', () => {
  it('declares the display title and detail document in both languages', () => {
    const en = locale('locale/en.json').meta
    const zh = locale('locale/zh.json').meta
    expect(en.title).toBe('Write gate')
    expect(zh.title).toBe('写入闸门')
    expect(en.detail).toBe('docs/DETAIL.md')
    expect(zh.detail).toBe('docs/DETAIL.zh.md')
    expect(read(en.detail).length).toBeGreaterThan(0)
    expect(read(zh.detail).length).toBeGreaterThan(0)
  })

  it('writes a description in the contracted length and keeps both languages equivalent', () => {
    const en = locale('locale/en.json').meta.description
    const zh = locale('locale/zh.json').meta.description
    expect(en.length).toBeGreaterThanOrEqual(120)
    expect(en.length).toBeLessThanOrEqual(260)
    expect([...zh].length).toBeGreaterThanOrEqual(90)
    expect([...zh].length).toBeLessThanOrEqual(200)
    // Both copies must cover the same facts: the gated tools, the export and its diffs,
    // the no-network boundary and the fact that bash writes are outside the gate.
    for (const text of [en, zh]) {
      for (const fact of ['write', 'edit', 'apply_patch', 'JSON', 'diff', 'bash']) {
        expect(text, fact).toContain(fact)
      }
    }
  })

  it('uses full-width punctuation in the Chinese description', () => {
    // Half-width , ; : after CJK text is a visible typography break next to the other cards.
    expect(locale('locale/zh.json').meta.description).not.toMatch(/[\u4E00-\u9FFF][,;:]/u)
  })

  it('keeps each detail document to exactly one feature image line', () => {
    for (const file of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
      const lines = read(file).split('\n').filter((line) => line.trim() !== '')
      expect(lines, file).toHaveLength(1)
      const match = /^!\[([^\]]{8,})\]\(preview\.svg\)$/u.exec(lines[0] ?? '')
      expect(match, `${file} must be one meaningful image line`).not.toBeNull()
    }
  })
})

describe('icon and feature image', () => {
  it('draws a 36px family icon in the shared palette', () => {
    const icon = expectSvg('icon.svg', 36, 36)
    expect(icon).toContain('#7C8698')
    expect(icon).toContain('#247BBF')
    expect(Buffer.byteLength(icon)).toBeLessThanOrEqual(256 * 1024)
  })

  it('keeps the drawn 2px ink inside the 5–31 optical range', () => {
    const icon = read('icon.svg')
    expect(icon.match(/stroke-width="2"/gu)).toHaveLength(2)
    const paths = [...icon.matchAll(/ d="([^"]+)"/gu)].map((match) => match[1] ?? '')
    expect(paths).toHaveLength(2)
    // The family contract: a 36px glyph keeps its optical ink between 5 and 31 on both axes.
    // Checking anchors alone missed the 2px round stroke reaching past the viewBox margin.
    const boxes = paths.map((path) => inkBounds(path, 2))
    for (const box of boxes) {
      expect(box.minX).toBeGreaterThanOrEqual(5)
      expect(box.maxX).toBeLessThanOrEqual(31)
      expect(box.minY).toBeGreaterThanOrEqual(5)
      expect(box.maxY).toBeLessThanOrEqual(31)
    }
    // The shield is the outer silhouette: its rendered height must match the family's ~18–25
    // units rather than fill the canvas, and it must be centred around y=18.
    const [shield] = boxes
    expect(shield.minY).toBeGreaterThanOrEqual(5.2)
    expect(shield.maxY).toBeLessThanOrEqual(30.8)
    expect((shield.minY + shield.maxY) / 2).toBeGreaterThan(17.2)
    expect((shield.minY + shield.maxY) / 2).toBeLessThan(18.8)
  })

  it('draws a 640x300 text-free feature image within the size budget', () => {
    const preview = expectSvg('docs/preview.svg', 640, 300)
    expect(Buffer.byteLength(preview)).toBeLessThanOrEqual(1024 * 1024)
  })
})

describe('README star CTA', () => {
  it('puts a centered Star CTA linking to this repository above the body of both READMEs', () => {
    const cases = [
      ['README.md', '⭐ If you find this useful, give it a Star — it makes the author\'s day', '★ Give a Star', 'A pre-write approval gate'],
      ['README.zh.md', '⭐ 顺手留颗 Star，作者能高兴一整天', '行，给你一颗 Star', '**DeepSeek Harness** 的写入前审批闸门'],
    ] as const
    for (const [file, ask, cta, body] of cases) {
      const readme = read(file)
      const block = /<p align="center">\n\s+⭐[^\n]*\n<\/p>/u.exec(readme)?.[0] ?? ''
      expect(block, file).toContain(ask)
      expect(block, file).toContain('href="https://github.com/Jiyr0119/dsh-write-gate"')
      expect(block, file).toContain(`>${cta}</a>`)
      expect(block, file).not.toContain('dsh-workspace-explorer')
      // The prompt sits after the badges block and before the body copy.
      expect(readme.indexOf(block), file).toBeGreaterThan(readme.indexOf('<!-- badges:end -->'))
      expect(readme.indexOf(block), file).toBeLessThan(readme.indexOf(body))
    }
  })
})
