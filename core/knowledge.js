import { unzipSync, strFromU8 } from 'fflate'
import { check, hash } from './source.js'
import { find, put, related } from './store.js'

const limit = 1000000
const maxBytes = 10 * 1024 * 1024

function wordText(bytes) {
  try {
    const path = 'word/document.xml'
    const files = unzipSync(bytes, {
      filter: (entry) => entry.name === path && entry.originalSize <= 24 * 1024 * 1024,
    })
    const xml = strFromU8(files[path])
    return xml
      .replace(/<\/w:p>|<\/w:tr>|<w:br\b[^>]*>/g, '\n')
      .replace(/<\/w:tc>|<w:tab\b[^>]*>/g, '\t')
      .replace(/<[^>]*>/g, '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&apos;', "'")
      .replaceAll('&amp;', '&')
  } catch {
    throw Error('无法读取 Word 正文，请使用未加密的 DOCX 文件')
  }
}
async function pdfText(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({
    data: Uint8Array.from(bytes),
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  })
  try {
    const pdf = await task.promise
    check(pdf.numPages <= 500, 'PDF 超过 500 页')
    let text = ''
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n)
      const content = await page.getTextContent()
      text += content.items.map((t) => (t.str || '') + (t.hasEOL ? '\n' : '')).join('') + '\n'
      page.cleanup()
      if (text.length > limit) break
    }
    return text
  } catch (e) {
    if (e.message === 'PDF 超过 500 页') throw e
    throw Error('无法读取 PDF，请检查文件是否损坏或加密')
  } finally {
    await task.destroy()
  }
}

export function companyFields(text) {
  const fields = {}
  const take = (name, re, convert = String) => {
    const found = text.match(re)?.[1]?.trim()
    if (found) fields[name] = convert(found)
  }
  const array = (s) =>
    s
      .split(/[、，,；\s]+/)
      .filter(Boolean)
      .slice(0, 40)
  const bool = (s) => /^(是|有|可以|可|支持|具备)/.test(s)
  take('regions', /(?:配送区域|服务区域|覆盖城市)[：:\t ]+([^\n。；|]{1,120})/, array)
  take('categories', /(?:配送品类|供应品类|经营品类)[：:\t ]+([^\n。；|]{1,120})/, array)
  take('arrival', /(?:最早到达|最早送达)(?:时间)?[：:\t ]+((?:[01]?\d|2[0-3])[:：][0-5]\d)/, (s) =>
    s.replace('：', ':').padStart(5, '0'),
  )
  take('refrigeratedVehicles', /冷藏车(?:数量)?[：:\t ]+(\d+)\s*辆?/, Number)
  take('warehouseAreaSqm', /仓库面积[：:\t ]+([\d.]+)\s*(?:㎡|平方米)/, Number)
  take('registeredCapitalWan', /注册资本[：:\t ]+([\d.]+)\s*万/, Number)
  take('chilled', /冷藏配送[：:\t ]+(不支持|支持|无|有|是|否|具备|不具备)/, bool)
  take('temperatureLog', /随车温度记录[：:\t ]+(不支持|支持|无|有|是|否|无法提供|可提供|可以提供)/, bool)
  take('contact', /联系人[：:\t ]+([^\n，。；|]{1,40})/)
  take('preference', /联系偏好[：:\t ]+([^\n。；|]{1,60})/)
  take('licenseExpiry', /食品经营许可证.{0,26}?(?:有效期至|有效期|到期日)[：:\t ]*(\d{4}-\d{2}-\d{2})/)
  return fields
}

// Keep raw bytes off the list endpoint. Binding the digest to the company and kind prevents cross-tenant reuse.
export async function prepareFile(owner, kind, { filename, content, markdown }) {
  check(
    typeof filename === 'string' && filename.length <= 160 && !/[\\/\u0000-\u001f]/.test(filename),
    '文件名无效',
  )
  const ext = filename.toLowerCase().split('.').at(-1)
  const image = kind === 'company' && ['jpg', 'jpeg', 'png'].includes(ext)
  check(image || ['md', 'txt', 'docx', 'pdf'].includes(ext), '支持 Markdown、TXT、DOCX 和文字版 PDF')
  const bytes =
    typeof content === 'string'
      ? Buffer.from(content, 'base64')
      : Buffer.from(typeof markdown === 'string' ? markdown : '')
  check(bytes.length && bytes.length <= maxBytes, '文件为空或超过 10 MB')
  const original = bytes.toString('base64')
  const id = hash([owner, kind, original])
  let text = ''
  if (image) {
    check(
      ext === 'png' ? bytes.readUInt32BE(0) === 0x89504e47 : bytes[0] === 255 && bytes[1] === 216,
      '图片格式与扩展名不一致',
    )
  } else if (ext === 'docx') text = wordText(bytes)
  else if (ext === 'pdf') text = await pdfText(bytes)
  else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw Error('请使用 UTF-8 编码的文本文件')
    }
  }
  text = text.trim()
  check(text.length <= limit && !/[\u0000\ufffd]/.test(text), '请提供 100 万字以内的有效正文')
  check(text || (kind === 'company' && (image || ext === 'pdf')), '未提取到正文，请用文字版文件或先完成 OCR')
  return {
    id,
    project: owner,
    kind,
    filename,
    size: bytes.length,
    original,
    text,
    fields: kind === 'company' ? companyFields(text) : {},
  }
}

export function saveFile(file, notice) {
  const { original, text, ...meta } = file
  put('knowledgeBody', { id: file.id, original, text })
  return put('knowledge', { ...meta, notice: notice?.id, ref: notice?.ref, readable: !!text })
}
export function library(owner) {
  return related('knowledge', 'project', owner).map(
    ({ id, kind, filename, size, notice, ref, readable, updated }) => ({
      id,
      kind,
      filename,
      size,
      notice,
      ref,
      readable,
      updated,
    }),
  )
}
export function readFileEntry(owner, id, download = false) {
  const meta = typeof id === 'string' && find('knowledge', id)
  check(meta && meta.project === owner, '文档不存在')
  const body = find('knowledgeBody', id)
  return download
    ? { filename: meta.filename, content: body.original }
    : { filename: meta.filename, text: body.text, fields: meta.fields, kind: meta.kind }
}
