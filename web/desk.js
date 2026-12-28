import { sendAction, fetchAnalysis, fetchSource } from './agent.js'
import { renderCommercialResult } from './commercial-view.js'

const packStates = {
  unselected: '未选择',
  running: '分析中',
  pending: '报告已生成',
  confirm: '报告已生成',
  done: '已完成',
  failed: '中断',
  blocked: '待处理',
}
const reportLabels = {
  commercial: '商务标分析',
  requirements: '采购要求',
  scoring: '评分标准',
  outline: '技术标目录',
}
const bookIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true" width="14" height="14"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>'

const deskStates = new Map()
let activeDeskId = null

function getDeskState(id) {
  if (!deskStates.has(id)) {
    deskStates.set(id, {
      lot: '',
      tab: '',
      history: '',
      busy: false,
      exporting: false,
      error: '',
      cacheKey: '',
      data: null,
      loading: false,
      outlineNodes: null,
      outlineDirty: false,
      outlineSourceKey: '',
      commercialFilter: 'all',
    })
  }
  return deskStates.get(id)
}

export function isDeskDirty() {
  if (!activeDeskId) return false
  return !!deskStates.get(activeDeskId)?.outlineDirty
}

export function clearDeskDirty() {
  if (!activeDeskId) return
  const st = deskStates.get(activeDeskId)
  if (st) st.outlineDirty = false
}

function activePack(bid, st) {
  const packs = bid?.packs || []
  return packs.find((p) => p.lot === st.lot) || packs.find((p) => p.state !== 'unselected') || packs[0]
}

function cleanFilename(name) {
  return String(name || '招标文件分析').replace(/\.md$/i, '')
}

function pureTechnicalNodes(rawNodes) {
  const nodes = Array.isArray(rawNodes) ? rawNodes : []
  const include = new Set()
  for (const n of nodes) {
    if ((n.scope || (/报价|商务|投标函|资格证明/.test(n.title) ? '其他' : '技术')) === '技术')
      include.add(n.id)
  }
  for (const n of [...nodes].reverse()) if (include.has(n.id) && n.parent) include.add(n.parent)
  const filtered = include.size ? nodes.filter((n) => include.has(n.id)) : nodes
  return renumberOutline(
    filtered.map((n) => ({
      id: n.id,
      title: n.title,
      parent: n.parent && filtered.some((x) => x.id === n.parent) ? n.parent : null,
      scope: '技术',
      number: n.number || '',
    })),
  )
}

function renumberOutline(nodes) {
  const byParent = new Map()
  for (const n of nodes) {
    const key = n.parent || null
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key).push(n)
  }
  const ordered = []
  function walk(parentId, prefix) {
    const list = byParent.get(parentId) || []
    list.forEach((node, idx) => {
      const number = prefix ? `${prefix}.${idx + 1}` : String(idx + 1)
      ordered.push({ ...node, parent: parentId, number })
      walk(node.id, number)
    })
  }
  walk(null, '')
  return ordered
}

function subtreeIds(nodes, rootId) {
  const ids = new Set([rootId])
  let added = true
  while (added) {
    added = false
    for (const n of nodes) {
      if (n.parent && ids.has(n.parent) && !ids.has(n.id)) {
        ids.add(n.id)
        added = true
      }
    }
  }
  return ids
}

function moveOutlineNode(nodes, nodeId, direction) {
  const target = nodes.find((n) => n.id === nodeId)
  if (!target) return nodes
  const parent = target.parent || null
  const siblings = nodes.filter((n) => (n.parent || null) === parent)
  const idx = siblings.findIndex((n) => n.id === nodeId)
  const swapIdx = idx + direction
  if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return nodes
  const aId = siblings[Math.min(idx, swapIdx)].id
  const bId = siblings[Math.max(idx, swapIdx)].id
  const aSet = subtreeIds(nodes, aId)
  const bSet = subtreeIds(nodes, bId)
  const firstPos = nodes.findIndex((n) => aSet.has(n.id))
  const aBlock = nodes.filter((n) => aSet.has(n.id))
  const bBlock = nodes.filter((n) => bSet.has(n.id))
  const result = []
  let inserted = false
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    if (aSet.has(n.id) || bSet.has(n.id)) {
      if (!inserted && i === firstPos) {
        result.push(...bBlock, ...aBlock)
        inserted = true
      }
      continue
    }
    result.push(n)
  }
  return renumberOutline(result)
}

function addOutlineNode(nodes, parentId = null) {
  const id = 'U' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
  const title = parentId ? '新子章节' : '新章节'
  const next = [...nodes, { id, title, parent: parentId, scope: '技术', number: '' }]
  return { id, nodes: renumberOutline(next) }
}

function deleteOutlineNode(nodes, nodeId) {
  const drop = subtreeIds(nodes, nodeId)
  const kept = nodes.filter((n) => !drop.has(n.id))
  return renumberOutline(kept)
}

function renderSourceBtn(refs, esc) {
  if (!refs?.length) return ''
  return `<button type="button" class="rp-source" data-desk="source" data-refs="${esc(JSON.stringify(refs))}" title="查看原文" aria-label="查看原文">${bookIcon}</button>`
}

function renderReportBlocks(blocks, esc) {
  return (
    '<article class="rp-document">' +
    blocks
      .map((block) => {
        if (block.kind === 'heading') {
          return block.level === 1 ? `<h2>${esc(block.text)}</h2>` : `<h3>${esc(block.text)}</h3>`
        }
        if (block.kind === 'table') {
          const cols = block.widths.map((w) => `<col style="width:${w}%">`).join('')
          const head = block.columns.map((c) => `<th>${esc(c)}</th>`).join('')
          const body = block.rows.length
            ? block.rows
                .map(
                  (r) =>
                    '<tr>' +
                    r.cells
                      .map((v, k) => {
                        const text = esc(v).replace(/\r?\n/g, '<br>')
                        const val = !k && block.bold ? `<strong>${text}</strong>` : text
                        const tail = k === r.cells.length - 1 ? renderSourceBtn(r.refs, esc) : ''
                        return `<td>${val}${tail}</td>`
                      })
                      .join('') +
                    '</tr>',
                )
                .join('')
            : `<tr><td colspan="${block.columns.length}">${esc(block.empty || '未明确')}</td></tr>`
          return `<div class="rp-grid"><table class="rp-cols-${block.columns.length}"><colgroup>${cols}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
        }
        const tag = block.style === 'number' ? 'ol' : block.style === 'bullet' ? 'ul' : 'div'
        const itemTag = tag === 'div' ? 'div' : 'li'
        const title = block.label ? `<strong>${esc(block.label)}：</strong>` : ''
        if (!block.items.length) return `<section>${title}<div>未明确</div></section>`
        const itemsHtml = block.items
          .map((r) => {
            const lbl = r.label ? `<strong>${esc(r.label)}：</strong>` : ''
            const txt = r.text ? esc(r.text).replace(/\r?\n/g, '<br>') : ''
            const children = r.children?.length
              ? '<ul>' + r.children.map((c) => `<li>${esc(c)}</li>`).join('') + '</ul>'
              : ''
            return `<${itemTag}>${lbl}${txt}${renderSourceBtn(r.refs, esc)}${children}</${itemTag}>`
          })
          .join('')
        return `<section>${title}<${tag}>${itemsHtml}</${tag}></section>`
      })
      .join('') +
    '</article>'
  )
}

function renderEditableOutline(nodes, { dirty, busy, readOnly }, esc) {
  const roots = nodes.filter((n) => !n.parent)
  const childrenOf = (pid) => nodes.filter((n) => n.parent === pid)

  const renderNodeRow = (n, depth, idx, total) => {
    const canAddChild = depth < 3 && !readOnly
    const controls = readOnly
      ? ''
      : `<div class="ol-actions">
          <button type="button" class="ol-btn" data-desk="olUp" data-val="${esc(n.id)}" title="上移" aria-label="上移" ${idx === 0 || busy ? 'disabled' : ''}>↑</button>
          <button type="button" class="ol-btn" data-desk="olDown" data-val="${esc(n.id)}" title="下移" aria-label="下移" ${idx === total - 1 || busy ? 'disabled' : ''}>↓</button>
          ${canAddChild ? `<button type="button" class="ol-btn" data-desk="olAddChild" data-val="${esc(n.id)}" title="新增子章节" ${busy ? 'disabled' : ''}>+ 子节</button>` : ''}
          <button type="button" class="ol-btn ol-del" data-desk="olDelete" data-val="${esc(n.id)}" title="删除章节" aria-label="删除" ${busy ? 'disabled' : ''}>删除</button>
        </div>`
    const titleEl = readOnly
      ? `<span class="ol-title-static">${esc(n.title)}</span>`
      : `<input type="text" class="ol-input ol-depth-${depth}" data-ol-title="${esc(n.id)}" value="${esc(n.title)}" maxlength="200" aria-label="章节标题">`
    return `<div class="ol-row ol-row-d${depth}"><span class="ol-num">${esc(n.number)}</span>${titleEl}${controls}</div>`
  }

  const cards = roots
    .map((root, rIdx) => {
      const level2 = childrenOf(root.id)
      const subHtml = level2.length
        ? '<div class="ol-children">' +
          level2
            .map((sub, sIdx) => {
              const level3 = childrenOf(sub.id)
              const l3Html = level3.length
                ? '<div class="ol-children-l3">' +
                  level3.map((leaf, lIdx) => renderNodeRow(leaf, 3, lIdx, level3.length)).join('') +
                  '</div>'
                : ''
              return `<div class="ol-sub-block">${renderNodeRow(sub, 2, sIdx, level2.length)}${l3Html}</div>`
            })
            .join('') +
          '</div>'
        : ''
      return `<div class="ol-chapter" data-chapter="${esc(root.id)}">${renderNodeRow(root, 1, rIdx, roots.length)}${subHtml}</div>`
    })
    .join('')

  const editorBar = readOnly
    ? ''
    : `<div class="between wrap ol-bar">
        <div class="row wrap">
          <button type="button" class="outline" data-desk="olAddRoot" ${busy ? 'disabled' : ''}>+ 新增一级章节</button>
          <span class="sub" id="olDirtyHint">${dirty ? '目录已修改，记得保存' : '支持直接修改标题、增删及调整章节顺序'}</span>
        </div>
        <div class="row wrap">
          <button type="button" class="outline" data-desk="olReset" id="olResetBtn" ${!dirty || busy ? 'disabled' : ''}>还原</button>
          <button type="button" class="primary" data-desk="olSave" id="olSaveBtn" ${!dirty || busy ? 'disabled' : ''}>保存目录</button>
        </div>
      </div>`

  return `<section class="td-outline">${editorBar}<div class="ol-list">${cards || '<div class="center sub">暂无目录章节，点击“新增一级章节”开始编制。</div>'}</div></section>`
}

export function mountDesk(container, id, task, { esc, showDialog, toast, onStateChange }) {
  activeDeskId = id
  const st = getDeskState(id)

  function syncOutlineFromData() {
    if (!st.data?.nodes) return
    const key = [st.data.confirmation || '', st.data.revision || '', st.data.nodes.length].join('|')
    if (!st.outlineDirty && st.outlineSourceKey !== key) {
      st.outlineNodes = pureTechnicalNodes(st.data.nodes)
      st.outlineSourceKey = key
    }
  }

  async function ensureAnalysis(bid, pack) {
    if (!pack) return
    const available = (pack.available || []).join(',')
    if (!available) return
    const key = [pack.lot, available, pack.state, pack.revision, pack.confirmation || '', st.history].join('|')
    if (st.cacheKey === key && (st.data || st.loading)) return
    st.cacheKey = key
    st.loading = true
    render()
    try {
      const data = await fetchAnalysis(id, pack.lot, st.history)
      if (st.cacheKey === key) {
        st.data = data
        st.error = ''
        syncOutlineFromData()
        if (pack.state === 'done' && data.nodes && !st.tab) st.tab = 'outline'
      }
    } catch (e) {
      if (st.cacheKey === key) st.error = e.message
    } finally {
      if (st.cacheKey === key) {
        st.loading = false
        render()
      }
    }
  }

  function focusInput(nodeId) {
    requestAnimationFrame(() => {
      const inp = container.querySelector(`[data-ol-title="${CSS.escape(nodeId)}"]`)
      if (inp) {
        inp.focus()
        inp.select()
      }
    })
  }

  function render() {
    const bid = task.state
    if (!bid) {
      container.innerHTML = `<div class="panel center"><p>${esc(task.error || '正在读取任务…')}</p></div>`
      return
    }
    const pack = activePack(bid, st)
    if (pack) ensureAnalysis(bid, pack)
    syncOutlineFromData()

    const canPause = ['queued', 'running'].includes(bid.status)
    const docs = st.data?.reports || {}
    const hasCommercial = !!st.data?.commercial
    const hasTech = !!(docs.requirements || docs.scoring)
    const hasOutline = !!(st.outlineNodes?.length || st.data?.nodes?.length)
    const tabList = [
      ...(hasCommercial ? ['commercial'] : []),
      ...Object.keys(docs),
      ...(hasOutline ? ['outline'] : []),
    ]
    const tab = tabList.includes(st.tab) ? st.tab : tabList[0] || ''
    const failedReports = pack?.failedReports || []
    const ready = pack && ['confirm', 'pending'].includes(pack.state)
    const packIdle = pack && !['running', 'queued'].includes(pack.state) && !bid.paused
    const outlineRunning = pack?.state === 'running' && ['plan', 'audit'].includes(pack.phase)
    const interrupt = pack && ['failed', 'blocked'].includes(pack.state)

    const packSwitch =
      (bid.packs?.length || 0) > 1
        ? '<div class="row wrap td-packs">' +
          bid.packs
            .map(
              (p) =>
                `<button type="button" class="${p.lot === pack?.lot ? 'primary' : 'outline'}" data-desk="lot" data-val="${esc(p.lot)}" ${st.busy ? 'disabled' : ''}>${esc(p.lot)} · ${esc(packStates[p.state] || p.state)}</button>`,
            )
            .join('') +
          '</div>'
        : ''

    const pauseBtn = canPause
      ? `<button type="button" class="outline" data-desk="askPause" ${st.busy ? 'disabled' : ''}>暂停分析</button>`
      : ''

    let bodyHtml = ''
    if (bid.paused) {
      bodyHtml = `<div class="panel center td-status-box"><h3>分析已暂停</h3><p class="sub">可随时继续当前分析。</p><br><button type="button" class="primary" data-desk="resume" ${st.busy ? 'disabled' : ''}>继续分析</button></div>`
    } else if (!pack) {
      bodyHtml = `<div class="panel center td-status-box"><p>${esc(bid.error || '正在读取招标文件，请稍候…')}</p>${bid.error ? `<br><button type="button" class="primary" data-desk="retry" ${st.busy ? 'disabled' : ''}>重试</button>` : ''}</div>`
    } else if (pack.state === 'unselected') {
      bodyHtml = `<div class="panel center td-status-box"><p>点击开始分析该标包。</p><br><button type="button" class="primary" data-desk="selectPack" ${st.busy ? 'disabled' : ''}>开始分析</button></div>`
    } else {
      const alerts =
        failedReports
          .map(
            (type) =>
              `<div class="notice between wrap" role="alert"><span>${esc(reportLabels[type])}生成失败</span><button type="button" class="outline" data-desk="retryType" data-val="${esc(type)}" ${st.busy || pack.state !== 'failed' ? 'disabled' : ''}>重试${esc(reportLabels[type])}</button></div>`,
          )
          .join('') +
        (interrupt && !failedReports.length
          ? `<div class="notice between wrap" role="alert"><span>${esc(bid.error || '分析中断，请重试')}</span><button type="button" class="outline" data-desk="retry" ${st.busy ? 'disabled' : ''}>重试</button></div>`
          : '')

      const canExport = tab === 'outline' ? !!(st.outlineNodes?.length) : tab !== 'commercial' && !!docs[tab]
      const tools = st.data
        ? `<div class="rp-tools between wrap">
            <div class="row wrap">
              ${tabList
                .map(
                  (k) =>
                    `<button type="button" class="${tab === k ? 'primary' : 'outline'}" data-desk="tab" data-val="${esc(k)}">${esc(reportLabels[k])}</button>`,
                )
                .join('')}
            </div>
            <div class="row wrap">
              ${
                st.data.history?.length > 1
                  ? `<select aria-label="历史版本" data-desk="history"><option value="">当前版本</option>${st.data.history
                      .map(
                        (x) =>
                          `<option value="${esc(x.id)}" ${st.history === x.id ? 'selected' : ''}>${esc(new Date(x.updated).toLocaleString())}</option>`,
                      )
                      .join('')}</select>`
                  : ''
              }
              ${
                !st.history && packIdle && !hasCommercial && hasTech
                  ? `<button type="button" class="outline" data-desk="addCommercial" ${st.busy ? 'disabled' : ''}>+ 补充商务标分析</button>`
                  : ''
              }
              ${
                !st.history && packIdle && hasCommercial && !hasTech
                  ? `<button type="button" class="primary" data-desk="addTechnical" ${st.busy ? 'disabled' : ''}>+ 补充技术标分析</button>`
                  : ''
              }
              ${
                canExport
                  ? `<button type="button" class="outline" data-desk="downloadDocx" data-val="${esc(tab)}" ${st.exporting ? 'disabled' : ''}>下载 Word</button>
                     <button type="button" class="outline" data-desk="downloadMd" data-val="${esc(tab)}" ${st.exporting ? 'disabled' : ''}>下载 Markdown</button>`
                  : ''
              }
              ${
                !st.history && ready && docs.requirements && docs.scoring
                  ? `<button type="button" class="primary" data-desk="generateOutline" ${st.busy || st.data.revision !== pack.revision ? 'disabled' : ''}>生成技术标目录</button>`
                  : ''
              }
            </div>
          </div>`
        : ''

      const runningBanner =
        st.data && pack.state === 'running'
          ? `<div class="notice" role="status">${esc(outlineRunning ? '正在生成技术标目录，请稍候…' : !hasCommercial && (pack.modes || []).includes('commercial') ? '正在执行商务标分析（联动业务系统企业信息）…' : !docs.requirements ? '正在生成采购要求…' : !docs.scoring ? '正在生成评分标准…' : '正在整理分析报告…')}</div>`
          : ''

      const mainContent = st.data
        ? tab === 'commercial'
          ? renderCommercialResult(st.data.commercial, {
              filter: st.commercialFilter,
              esc,
              embedded: true,
              busy: st.busy || pack.state === 'running',
            })
          : tab === 'outline'
            ? renderEditableOutline(
                st.outlineNodes || [],
                { dirty: st.outlineDirty, busy: st.busy, readOnly: !!st.history },
                esc,
              )
            : docs[tab]
              ? renderReportBlocks(docs[tab], esc)
              : '<div class="panel center sub">暂无可显示的内容</div>'
        : `<div class="panel center td-status-box"><h3>正在分析招标文件</h3><p class="sub">请稍候，完成后将自动展示结果。</p></div>`

      bodyHtml = alerts + tools + runningBanner + `<div class="panel td-report-wrap">${mainContent}</div>`
    }

    container.innerHTML = `
      <div class="td-shell">
        <div class="between wrap">
          <h2>${esc(cleanFilename(bid.origin?.file || bid.filename))}</h2>
          ${pauseBtn ? `<div class="row">${pauseBtn}</div>` : ''}
        </div>
        ${packSwitch}
        ${st.error || task.error ? `<div class="notice" role="alert">${esc(st.error || task.error)}</div>` : ''}
        ${bodyHtml}
      </div>`
  }

  async function runAction(action, extra = {}) {
    if (st.busy) return
    const bid = task.state
    const pack = activePack(bid, st)
    st.busy = true
    st.error = ''
    render()
    try {
      await sendAction(id, {
        action,
        ...(pack ? { lot: pack.lot, revision: pack.revision } : {}),
        ...extra,
      })
      st.cacheKey = ''
      onStateChange?.()
      return true
    } catch (e) {
      st.error = e.message
      toast(e.message)
      return false
    } finally {
      st.busy = false
      render()
    }
  }

  container.oninput = (e) => {
    const inp = e.target.closest('[data-ol-title]')
    if (!inp || !st.outlineNodes) return
    const node = st.outlineNodes.find((n) => n.id === inp.dataset.olTitle)
    if (!node) return
    node.title = inp.value
    if (!st.outlineDirty) {
      st.outlineDirty = true
      const saveBtn = container.querySelector('#olSaveBtn')
      const resetBtn = container.querySelector('#olResetBtn')
      const hint = container.querySelector('#olDirtyHint')
      if (saveBtn) saveBtn.disabled = false
      if (resetBtn) resetBtn.disabled = false
      if (hint) hint.textContent = '目录已修改，记得保存'
    }
  }

  container.onclick = async (e) => {
    const el = e.target.closest('[data-desk]')
    if (!el) return
    const cmd = el.dataset.desk
    const val = el.dataset.val
    const bid = task.state
    const pack = activePack(bid, st)

    if (cmd === 'lot') {
      if (st.outlineDirty && !confirm('当前有未保存的目录修改，确定切换标包吗？')) return
      st.lot = val
      st.history = ''
      st.cacheKey = ''
      st.data = null
      st.outlineNodes = null
      st.outlineDirty = false
      render()
      return
    }
    if (cmd === 'tab') {
      st.tab = val
      render()
      return
    }
    if (cmd === 'commercialFilter') {
      st.commercialFilter = val || 'all'
      render()
      return
    }
    if (cmd === 'commercialSync') {
      st.tab = 'commercial'
      toast('正在同步业务系统最新企业数据并重新核验…')
      return runAction('runCommercial', { refreshMcp: true })
    }
    if (cmd === 'addCommercial') {
      st.tab = 'commercial'
      return runAction('runCommercial', { refreshMcp: false })
    }
    if (cmd === 'addTechnical') {
      st.tab = 'requirements'
      return runAction('runTechnical')
    }
    if (cmd === 'askPause') {
      showDialog(
        '暂停当前分析？',
        `<p>暂停后可随时继续当前分析。</p><br><div class="between"><button type="button" class="outline" data-act="close">取消</button><button type="button" class="primary" id="confirmPauseBtn">确认暂停</button></div>`,
      )
      const btn = document.querySelector('#confirmPauseBtn')
      if (btn) {
        btn.onclick = async () => {
          document.querySelector('#modal')?.close()
          await runAction('pause')
        }
      }
      return
    }
    if (cmd === 'resume') return runAction('resume')
    if (cmd === 'retry') return runAction('retry')
    if (cmd === 'retryType') return runAction('retry', { type: val })
    if (cmd === 'selectPack' && pack) return runAction('selectPackages', { lots: [pack.lot] })
    if (cmd === 'generateOutline') {
      st.tab = 'outline'
      return runAction('generateOutline')
    }
    if (cmd === 'olUp' && st.outlineNodes) {
      st.outlineNodes = moveOutlineNode(st.outlineNodes, val, -1)
      st.outlineDirty = true
      render()
      return
    }
    if (cmd === 'olDown' && st.outlineNodes) {
      st.outlineNodes = moveOutlineNode(st.outlineNodes, val, 1)
      st.outlineDirty = true
      render()
      return
    }
    if (cmd === 'olAddRoot') {
      const added = addOutlineNode(st.outlineNodes || [], null)
      st.outlineNodes = added.nodes
      st.outlineDirty = true
      render()
      focusInput(added.id)
      return
    }
    if (cmd === 'olAddChild') {
      const added = addOutlineNode(st.outlineNodes || [], val)
      st.outlineNodes = added.nodes
      st.outlineDirty = true
      render()
      focusInput(added.id)
      return
    }
    if (cmd === 'olDelete' && st.outlineNodes) {
      const remaining = deleteOutlineNode(st.outlineNodes, val)
      if (!remaining.length) return toast('目录至少需要保留一个章节')
      st.outlineNodes = remaining
      st.outlineDirty = true
      render()
      return
    }
    if (cmd === 'olReset') {
      st.outlineNodes = pureTechnicalNodes(st.data?.nodes || [])
      st.outlineDirty = false
      render()
      toast('已还原目录')
      return
    }
    if (cmd === 'olSave' && st.outlineNodes) {
      const cleaned = renumberOutline(
        st.outlineNodes.map((n) => ({ ...n, title: String(n.title || '').trim() })),
      )
      const empty = cleaned.find((n) => !n.title)
      if (empty) {
        toast('请填写所有章节标题')
        focusInput(empty.id)
        return
      }
      const ok = await runAction('saveOutline', { nodes: cleaned })
      if (ok) {
        st.outlineNodes = cleaned
        st.outlineDirty = false
        if (st.data) st.data.nodes = cleaned
        st.outlineSourceKey = ''
        render()
        toast('技术标目录已保存')
      }
      return
    }
    if (cmd === 'source' && pack) {
      try {
        const refs = JSON.parse(el.dataset.refs || '[]')
        const rows = await fetchSource(id, pack.lot, refs)
        const html = rows
          .map(
            (r) =>
              `<section class="clause"><strong>${esc([r.path, r.page && '第 ' + r.page + ' 页', r.id].filter(Boolean).join(' · '))}</strong><pre>${esc(r.raw || r.text)}</pre></section>`,
          )
          .join('')
        showDialog('招标文件原文', html || '<p class="sub">未找到对应原文。</p>')
      } catch (err) {
        toast(err.message)
      }
      return
    }
    if (cmd === 'downloadDocx' || cmd === 'downloadMd') {
      st.exporting = true
      render()
      try {
        const mod = await import('./report-word.js')
        const format = cmd === 'downloadDocx' ? 'docx' : 'md'
        let blob
        if (val === 'outline') {
          const nodes = renumberOutline(st.outlineNodes || [])
          blob =
            format === 'docx'
              ? await mod.outlineWordBlob(nodes)
              : new Blob([mod.outlineMarkdown(nodes)], { type: 'text/markdown;charset=utf-8' })
        } else if (st.data?.reports?.[val]) {
          const doc = st.data.reports[val]
          blob =
            format === 'docx'
              ? await mod.wordBlob(doc, val)
              : new Blob([mod.reportMarkdown(doc)], { type: 'text/markdown;charset=utf-8' })
        }
        if (blob) {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download =
            ((bid.packs?.length || 0) > 1 && pack ? pack.lot + '-' : '') + reportLabels[val] + '.' + format
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 2000)
        }
      } catch (err) {
        toast(err.message)
      } finally {
        st.exporting = false
        render()
      }
    }
  }

  container.onchange = (e) => {
    const el = e.target.closest('[data-desk="history"]')
    if (!el) return
    if (st.outlineDirty && !confirm('当前有未保存的目录修改，确定切换版本吗？')) {
      el.value = st.history
      return
    }
    st.history = el.value
    st.cacheKey = ''
    st.data = null
    st.outlineNodes = null
    st.outlineDirty = false
    render()
  }

  render()
  return { render }
}
