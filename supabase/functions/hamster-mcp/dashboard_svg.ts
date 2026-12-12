import { SaxesParser } from 'npm:saxes@6.0.0'

// Deliberately small, static SVG vocabulary. Never insert into HTML, even after validation.
const elements = new Set([
  'svg',
  'g',
  'defs',
  'clipPath',
  'path',
  'line',
  'rect',
  'circle',
  'ellipse',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'title',
  'desc',
  'style',
])
const numeric = new Set([
  'x',
  'x1',
  'x2',
  'y',
  'y1',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'stroke-width',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'font-size',
  'dx',
  'dy',
])
const sampleStyle = '.ln{fill:none;stroke-linecap:round;stroke-linejoin:round}text{font:13px Menlo,monospace}'
const attr: Record<string, RegExp> = {
  id: /^[a-zA-Z][\w-]{0,63}$/,
  class: /^ln$/,
  fill: /^(?:none|#[a-fA-F0-9]{3,8}|black|white|currentColor)$/,
  stroke: /^(?:none|#[a-fA-F0-9]{3,8}|black|white|currentColor)$/,
  'stroke-linejoin': /^(round|bevel|miter)$/,
  'stroke-linecap': /^(round|square|butt)$/,
  'stroke-dasharray': /^[\d.,\s-]+$/,
  'clip-path': /^url\(#[a-zA-Z][\w-]{0,63}\)$/,
  'text-anchor': /^(start|middle|end)$/,
  'font-family': /^(?:Menlo,\s*)?monospace$/,
  style: /^font-size:\s*\d+(?:\.\d+)?px;?$/,
  transform: /^(?:(?:translate|rotate|scale|matrix|skewX|skewY)\([0-9eE.,+\s-]+\)\s*)+$/,
  d: /^[mMlLhHvVcCsSqQtTaAzZeE0-9+.,\s-]+$/,
  points: /^[0-9eE+.,\s-]+$/,
}

export function validateArtwork(svg: string) {
  if (new TextEncoder().encode(svg).length > 65536) throw Error('插画超过 64 KiB')
  if (/<[!?]/.test(svg)) throw Error('只接受无声明的自包含 SVG')
  const parser = new SaxesParser()
  const stack: string[] = []
  let style = ''
  let count = 0
  parser.on('opentag', ({ name, attributes }) => {
    if (!elements.has(name) || stack.length >= 24 || ++count > 2000 || stack.at(-1) === 'style') {
      throw Error('不支持的 SVG 元素或层级')
    }
    if (!stack.length) {
      if (
        name !== 'svg' || attributes.xmlns !== 'http://www.w3.org/2000/svg' ||
        attributes.viewBox !== '0 0 400 260'
      ) {
        throw Error('根元素须为 SVG，viewBox="0 0 400 260"')
      }
    } else if (name === 'svg') throw Error('不允许嵌套 SVG')
    for (const [key, value] of Object.entries(attributes)) {
      if (!stack.length && (key === 'xmlns' || key === 'viewBox')) continue
      const rule = numeric.has(key)
        ? /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/
        : Object.hasOwn(attr, key)
        ? attr[key]
        : null
      if (!rule?.test(value)) throw Error('不支持的 SVG 属性或值：' + key)
    }
    stack.push(name)
  })
  parser.on('text', (value) => {
    if (stack.at(-1) === 'style') style += value
    else if (value.trim() && !['text', 'tspan', 'title', 'desc'].includes(stack.at(-1) ?? '')) {
      throw Error('非法 SVG 文本')
    }
  })
  parser.on('closetag', () => {
    if (stack.pop() === 'style') {
      if (style.trim() !== sampleStyle) throw Error('请改用静态绘图属性')
      style = ''
    }
  })
  parser.write(svg).close()
}
