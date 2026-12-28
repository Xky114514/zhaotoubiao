import {
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  PageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx'

const unknown = '未明确'
const ink = '183253'
const edge = { style: BorderStyle.SINGLE, color: 'D7E1EE', size: 5 }

const runs = (value, bold = false, size = 21, color = '2B405D') =>
  String(value)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .split(/\r?\n/)
    .map(
      (text, i) =>
        new TextRun({
          text,
          bold,
          color,
          size,
          font: 'Microsoft YaHei',
          ...(i ? { break: 1 } : {}),
        }),
    )

const para = (children, extra = {}) =>
  new Paragraph({ children, spacing: { line: 340, after: 80 }, ...extra })

function grid(block, width) {
  const widths = block.widths.map((w) => Math.round((width * w) / 100))
  const rows = block.rows.length
    ? block.rows
    : [{ cells: [block.empty || unknown, ...block.columns.slice(1).map(() => unknown)] }]
  const makeRow = (values, head, i = 0) =>
    new TableRow({
      tableHeader: head,
      cantSplit: head,
      children: values.map(
        (value, j) =>
          new TableCell({
            width: { size: widths[j], type: WidthType.DXA },
            shading: { fill: head ? 'F1F5FA' : i % 2 ? 'F6F8FB' : 'FFFFFF' },
            verticalAlign: VerticalAlign.TOP,
            children: String(value ?? '').split(/\r?\n/).map((line) =>
              para(runs(line, head || (block.bold && j === 0), 20, ink), {
                spacing: { line: 306, after: 0 },
                keepNext: false,
                keepLines: false,
                widowControl: false,
              }),
            ),
          }),
      ),
    })
  return new Table({
    width: { size: width, type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    margins: { top: 92, bottom: 92, left: 96, right: 96 },
    borders: {
      top: edge,
      bottom: edge,
      left: edge,
      right: edge,
      insideVertical: edge,
      insideHorizontal: edge,
    },
    rows: [makeRow(block.columns, true), ...rows.map((r, i) => makeRow(r.cells, false, i))],
  })
}

export function reportDocument(blocks, type) {
  const landscape = type === 'scoring'
  const margin = 900
  const width = (landscape ? 16838 : 11906) - margin * 2
  const children = []
  for (const b of blocks) {
    if (b.kind === 'heading') {
      const major = b.level === 1
      children.push(
        para(runs(b.text, true, major ? 28 : 24, ink), {
          heading: major ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2,
          keepNext: true,
          spacing: { before: children.length ? 300 : 0, after: 200, line: 380 },
          ...(major ? { border: { bottom: { ...edge, space: 5 } } } : {}),
        }),
      )
    } else if (b.kind === 'table') {
      children.push(grid(b, width))
    } else {
      if (b.label) children.push(para(runs(b.label + '：', true), { keepNext: true }))
      if (!b.items.length) children.push(para(runs(unknown)))
      b.items.forEach((item, i) => {
        const prefix = b.style === 'number' ? i + 1 + '.  ' : b.style === 'bullet' ? '•  ' : ''
        children.push(
          para(
            [
              ...runs(prefix),
              ...runs(item.label ? item.label + '：' : '', true),
              ...(item.text ? runs(item.text) : []),
            ],
            prefix ? { indent: { left: 330, hanging: 330 } } : {},
          ),
        )
        for (const text of item.children || [])
          children.push(para(runs('○  ' + text), { indent: { left: 700, hanging: 300 } }))
      })
    }
  }
  return new Document({
    title: landscape ? '评分标准' : '采购要求',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906,
              height: 16838,
              orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: { top: margin, right: margin, bottom: margin, left: margin },
          },
        },
        children,
      },
    ],
  })
}

export const wordBlob = (blocks, type) => Packer.toBlob(reportDocument(blocks, type))

export function outlineDocument(nodes) {
  const depthMap = new Map()
  const children = [
    para(runs('技术标目录', true, 30, ink), {
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 0, after: 240, line: 380 },
      border: { bottom: { ...edge, space: 6 } },
    }),
  ]
  for (const n of nodes) {
    const depth = n.parent ? (depthMap.get(n.parent) || 1) + 1 : 1
    depthMap.set(n.id, depth)
    const label = (n.number ? n.number + ' ' : '') + n.title
    const size = depth === 1 ? 24 : depth === 2 ? 22 : 20
    const indent = depth === 1 ? undefined : { left: (depth - 1) * 420 }
    children.push(
      para(runs(label, depth === 1, size, depth === 1 ? ink : '2B405D'), {
        ...(depth <= 3
          ? { heading: [HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4][depth - 1] }
          : {}),
        spacing: { before: depth === 1 ? 200 : 80, after: 80, line: 340 },
        ...(indent ? { indent } : {}),
      }),
    )
  }
  return new Document({
    title: '技术标目录',
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838, orientation: PageOrientation.PORTRAIT },
            margin: { top: 1000, right: 1000, bottom: 1000, left: 1000 },
          },
        },
        children,
      },
    ],
  })
}

export const outlineWordBlob = (nodes) => Packer.toBlob(outlineDocument(nodes))

export function outlineMarkdown(nodes) {
  const depthMap = new Map()
  const lines = ['# 技术标目录', '']
  for (const n of nodes) {
    const depth = n.parent ? (depthMap.get(n.parent) || 1) + 1 : 1
    depthMap.set(n.id, depth)
    const prefix = '#'.repeat(Math.min(6, depth + 1))
    lines.push(`${prefix} ${n.number ? n.number + ' ' : ''}${n.title}`)
  }
  return lines.join('\n') + '\n'
}

const escapeText = (text) =>
  String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/([\\|*_\x60[\]])/g, '\\$1')
    .replace(/\r?\n/g, '<br>')

export function reportMarkdown(doc) {
  const line = (cells) => '| ' + cells.map(escapeText).join(' | ') + ' |'
  return (
    doc
      .map((block) => {
        if (block.kind === 'heading') return '#'.repeat(block.level) + ' ' + escapeText(block.text)
        if (block.kind === 'table') {
          const body = block.rows.map(({ cells }) => line(cells))
          if (!body.length)
            body.push(line([block.empty || unknown, ...block.columns.slice(1).map(() => unknown)]))
          return [line(block.columns), line(block.columns.map(() => '---')), ...body].join('\n')
        }
        const parts = block.label ? ['**' + escapeText(block.label) + '：**', ''] : []
        if (!block.items.length) parts.push(unknown)
        block.items.forEach((item, i) => {
          const prefix = block.style === 'number' ? i + 1 + '. ' : block.style === 'bullet' ? '- ' : ''
          const body = escapeText(item.text)
          const title = item.label ? '**' + escapeText(item.label) + '：**' + (body ? ' ' : '') : ''
          parts.push(prefix + title + body)
          for (const child of item.children || []) parts.push('    - ' + escapeText(child))
          if (!prefix) parts.push('')
        })
        return parts.join('\n')
      })
      .join('\n\n') + '\n'
  )
}
