import {
  Document,
  Paragraph,
  Packer,
  TextRun,
  HeadingLevel,
  Footer,
  PageNumber,
  AlignmentType,
  Table,
  TableCell,
  TableRow,
  WidthType,
  TableLayoutType,
} from 'docx'
import { unzipSync, strFromU8 } from 'fflate'
import { check, hash } from './source.js'

const specs = [
  ['文件接收'],
  ['文件归组', /附件|补遗|附录|清单/],
  ['是否参投', /资格|资金|许可|业绩|证书/],
  ['采购方式', /招标|磋商|比选|谈判|询价/],
  ['分包决策', /分包|包组|兼投|标段|[一二三\d]+包/],
  ['否决与偏离', /无效|否决|偏离|废标|实质性/],
  ['评分建表', /得分|评分|\d+\s*分(?!钟)/],
  ['报价及成本', /预算|限价|报价|单价|税率|成本/],
  ['组织方案', /方案|服务|技术|配送|运维/],
  ['履约验证', /人员|车辆|仓储|时效|到场|响应|配送/],
  ['合同与澄清', /合同|违约|期限|支付|付款|冲突|澄清/],
  ['文件组装'],
  ['最终复核'],
]
export function coverage(p) {
  const { analyze, outline, write, assess } = p.results
  return specs.map(([name, re], i) => {
    const rows = (analyze?.requirements || [])
      .filter((r) => re?.test(r.text + r.kind))
      .map((r) => ({
        ...r,
        nodes: outline?.nodes.filter((n) => n.requirements.includes(r.id)).map((n) => n.id) || [],
      }))
    let result = rows.length ? '已提取，待核实' : '未找到明确依据'
    if (!i) result = p.sections.length + ' 个章节，UTF-8'
    if (i === 11) result = write ? write.chapters.length + ' 章，待校验交付文件' : '等待正文'
    if (i === 12)
      result = assess ? (assess.passed ? '初稿复核通过，递交前需人工复核' : '存在阻断问题') : '等待复核'
    return {
      name,
      result,
      rows,
      applicable: i === 0 || i >= 11 || rows.length ? true : null,
      unresolved:
        i === 0
          ? []
          : i === 12
            ? assess?.issues || []
            : i === 11
              ? []
              : rows.length
                ? rows.map((r) => r.evidence || r.condition).filter(Boolean)
                : ['原文未提供明确依据，需人工核对'],
    }
  })
}
export function pending(x) {
  const items = x.chapters.flatMap((c) =>
    [...c.body.matchAll(/【待(?:补充|确认|核实)[：:]?([^】]*)】/g)].map(
      (m) => c.title + ' · ' + (m[1] || '核对缺失资料'),
    ),
  )
  for (const i of x.manual || [])
    items.push((x.chapters.find((c) => c.node === i.node)?.title || '全文') + ' · ' + i.suggestion)
  for (const c of x.chapters)
    if (/待补充|待核实/.test(c.body) && !items.some((t) => t.startsWith(c.title + ' · ')))
      items.push(c.title + ' · 核实待补事项')
  if (x.sections?.some((s) => /指定模板|格式见附件|按附件格式/.test(s.raw)))
    items.push('全文 · 请按采购方指定的原始模板复核格式')
  return [...new Set(items)]
}
function para(text, opts = {}, run = {}) {
  const parts = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').split(/(【待[^】]+】)/)
  return new Paragraph({
    ...opts,
    children: parts.map(
      (t) =>
        new TextRun({
          text: t,
          ...run,
          ...(t.startsWith('【待') ? { color: '924514', bold: true, shading: { fill: 'FFF1CE' } } : {}),
        }),
    ),
  })
}
function table(rows) {
  const n = Math.max(...rows.map((r) => r.length))
  const compact = rows[0][0].trim() === '序号'
  const weights = Array.from({ length: n }, (_, i) =>
    compact && !i
      ? 0.48
      : Math.max(1, Math.min(2.9, Math.sqrt(Math.max(...rows.map((row) => row[i]?.length || 0)) / 12))),
  )
  const widths = weights.map((w) => Math.round((8906 * w) / weights.reduce((a, b) => a + b, 0)))
  return new Table({
    layout: TableLayoutType.FIXED,
    columnWidths: widths,
    width: { size: 100, type: WidthType.PERCENTAGE },
    margins: { top: 80, bottom: 80, left: 80, right: 80 },
    rows: rows.map(
      (row, r) =>
        new TableRow({
          tableHeader: !r,
          cantSplit: row.every((cell) => cell.length < 270),
          children: Array.from(
            { length: n },
            (_, i) =>
              new TableCell({
                width: { size: widths[i], type: WidthType.DXA },
                shading: { fill: !r ? '284A5E' : r % 2 ? 'F0F5F6' : 'FFFFFF' },
                children: [
                  para(
                    row[i]?.trim() || '',
                    { spacing: { line: 285, after: 30 } },
                    { size: 20, bold: !r, color: !r ? 'FFFFFF' : '172E39' },
                  ),
                ],
              }),
          ),
        }),
    ),
  })
}
function bodyBlocks(body) {
  const out = []
  const cleaned = body
    .replace(/｜/g, '|')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/[(（【\[]?\b[RSN]\d{2,}(?:-L\d+)?(?:[、,，]\s*[RSN]\d+(?:-L\d+)?)*[】）)\]]?/g, '')
    .replace(/^\s*```(?:markdown)?\s*$/gm, '')
    .replace(/[（(](?:响应\s*)?[RSN]\d+(?:[、，,]\s*[RSN]\d+)*(?:\s*条款(?:，[^）)]*)?)?[）)]/g, '')
  const lines = cleaned
    .split(/\r?\n/)
    .map((s) => s.trim().replace(/\*\*/g, ''))
    .filter(Boolean)
  for (let i = 0; i < lines.length;) {
    const line = lines[i++]
    if (/^#{2,5}\s/.test(line)) {
      out.push(para(line.replace(/^#+\s+/, ''), { heading: HeadingLevel.HEADING_2, keepNext: true }))
      continue
    }
    if (/^序号\s*\//.test(line) && line.split('/').length >= 3) {
      const rows = [line.split('/')]
      while (lines[i]?.split('/').length >= 3) {
        const row = lines[i++].split('/')
        if (row[0].trim() === '合计' && row.length === rows[0].length - 1) row.splice(3, 0, '')
        rows.push(row)
      }
      out.push(table(rows))
      continue
    }
    if (!line.startsWith('|') && line.split('|').length >= 3 && lines[i]?.includes('|')) {
      const rows = [line]
      while (lines[i]?.includes('|')) rows.push(lines[i++])
      out.push(table(rows.map((r) => r.split('|'))))
      continue
    }
    if (/^\|.*\|$/.test(line) && /^\|[\s:|-]+\|$/.test(lines[i] || '')) {
      let rows = [line]
      i++
      while (/^\|.*\|$/.test(lines[i] || '')) rows.push(lines[i++])
      out.push(table(rows.map((r) => r.slice(1, -1).split('|'))))
    } else if (/^[-*•] /.test(line)) out.push(para(line.slice(2), { bullet: { level: 0 } }))
    else
      out.push(
        para(line.replace(/^#{1,6}\s+/, ''), {
          keepNext: line.length < 36 && /^[一二三四五六七八九十]+、/.test(line),
        }),
      )
  }
  return out
}
export async function assemble(name, x) {
  check(
    x.approval?.passed &&
      x.passed &&
      x.nodes.length === x.chapters.length &&
      x.nodes.every(
        (n, i) => x.chapters[i].node === n.id && x.chapters[i].title === n.title && x.chapters[i].body.trim(),
      ),
    '交付前检查未通过',
  )
  const title =
    x.sections
      .map((s) => s.raw)
      .join('\n')
      .match(/项目名称\s*[：:]\s*([^\n|]+)/)?.[1] || name
  const number = x.sections
    .map((s) => s.raw)
    .join('\n')
    .match(/项目编号\s*[：:]\s*([^\n|]+)/)?.[1]
  const indexed = x.sections[0].ruleVersion === 'structured-v2'
  const children = [
    para(title, {
      heading: HeadingLevel.TITLE,
      ...(indexed ? { spacing: { before: 3400, after: 420 } } : {}),
    }),
    para('投标文件初稿', {}, indexed ? { color: '245267', size: 36, bold: true } : {}),
    ...(x.index?.lot ? [para('包号　' + x.index.lot)] : []),
    ...(number ? [para('项目编号　' + number)] : []),
    para('投标人　【待补充：投标人全称】'),
    para('本稿供核对与编辑，未经签章，不可直接递交。'),
    para('目录', { pageBreakBefore: indexed, heading: HeadingLevel.HEADING_1 }),
  ]
  const outline = x.nodes.map((n, i) => ({ text: i + 1 + '　' + n.title, sub: !!n.parent }))
  outline.forEach((n) =>
    children.push(para(n.text, { spacing: { line: 288, after: 60 }, indent: { left: n.sub ? 420 : 0 } })),
  )
  let shortForms = 0
  x.chapters.forEach((c, i) => {
    const short = indexed && !c.units?.length && c.body.length <= 360
    shortForms = short ? shortForms + 1 : 0
    children.push(
      para(outline[i].text, {
        pageBreakBefore: !i || (indexed && (!short || shortForms % 3 === 1)),
        keepNext: true,
        heading: outline[i].sub ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_1,
      }),
      ...bodyBlocks(c.body),
    )
  })
  const font = { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: '宋体' }
  const heading = (size) => ({
    run: { font, bold: true, size, color: '111111' },
    paragraph: { spacing: { before: 280, after: 200 }, keepNext: true },
  })
  const doc = new Document({
    creator: '标研工坊',
    title,
    styles: {
      default: {
        document: {
          run: { font, size: 24 },
          paragraph: { spacing: { line: indexed ? 305 : 380, after: indexed ? 82 : 110 } },
        },
        title: heading(36),
        heading1: heading(30),
        heading2: { ...heading(27), run: { ...heading(27).run, color: '245267' } },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1400, left: 1500, right: 1500, bottom: 1400 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ children: [PageNumber.CURRENT] })],
              }),
            ],
          }),
        },
        children,
      },
    ],
  })
  const bytes = await Packer.toBuffer(doc)
  const xml = strFromU8(unzipSync(bytes)['word/document.xml'])
  check(
    xml.includes('</w:document>') && xml.split('w:val="Heading').length > x.nodes.length,
    'Word 文件结构异常',
  )
  return {
    bytes,
    checksum: hash(bytes.toString('base64')),
    pending: [...new Set(['封面 · 投标人全称', ...pending(x)])],
  }
}
