import React, { useState, useEffect } from 'react'
import {
  Eye,
  SquarePen,
  Search,
  Maximize2,
  Minimize2,
  X,
  FileSearch,
  Download,
  ClipboardList,
  ListChecks,
  AlertCircle,
} from 'lucide-react'

import { modules as sections } from '../core/requirement-kinds.js'
export { sections }

const factorName = (r) => r.details.评审因素 || r.details.因素名称 || r.kind
const field = (r, key) => String((key === 'factor' ? factorName(r) : r[key]) ?? '')
export function patchRow(patches, r, key, value) {
  const next = { ...patches }
  const row = { ...next[r.id], [key]: value }
  if (value === field(r, key)) delete row[key]
  if (Object.keys(row).length) next[r.id] = row
  else delete next[r.id]
  return next
}
export function prepareEdits(patches, records) {
  return Object.entries(patches).map(([item, patch]) => {
    const entry = records.find((x) => x.id === item)
    const changes = {}
    for (const [key, input] of Object.entries(patch)) {
      const value = input.trim()
      if (key === 'points' || key === 'weight') {
        if (value && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) throw Error('请检查分值和权重')
        changes[key] = value === '' ? null : Number(value)
      } else {
        if (!value) throw Error('请填写完整的条款和评审因素')
        if (key === 'factor') {
          const k =
            Object.hasOwn(entry.details, '因素名称') && !Object.hasOwn(entry.details, '评审因素')
              ? '因素名称'
              : '评审因素'
          changes.details = {
            ...Object.fromEntries(Object.entries(entry.details).map(([k, v]) => [k, String(v ?? '')])),
            [k]: value,
          }
        } else changes[key] = value
      }
    }
    return { item, changes }
  })
}

export function TenderTable({
  rating = false,
  items,
  patches,
  change,
  editing,
  edit,
  expanded,
  expand,
  locked,
  inspect,
  download,
  issues,
  empty,
}) {
  const [query, search] = useState(''),
    [finding, find] = useState(false)
  const name = rating ? '评分标准' : '采购要求'
  const Icon = rating ? ListChecks : ClipboardList
  const get = (r, k) => patches[r.id]?.[k] ?? field(r, k)
  const key = query.trim().toLowerCase()
  const hits = items
    .map((r, i) => ({ r, i }))
    .filter(
      ({ r }) =>
        !key ||
        [r.kind, r.text, r.quote, r.id, ...r.refs, ...Object.values(r.details), ...r.units]
          .join(' ')
          .toLowerCase()
          .includes(key),
    )
  const warnings = new Set(issues.filter((x) => x.level !== '提示' && !x.retained).flatMap((i) => i.refs))
  useEffect(() => {
    if (!expanded) return
    const close = (e) => {
      if (e.key === 'Escape' && !document.querySelector('.td .back')) expand()
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [expanded, expand])
  function cell(r, k, i, label) {
    const value = get(r, k),
      number = k === 'points' || k === 'weight'
    if (!editing || locked || r.superseded) {
      if (k === 'weight' && !value && r.details.权重) return r.details.权重
      return value ? value + (k === 'weight' ? '%' : '') : <span className="td-blank">—</span>
    }
    const props = {
      'aria-label': name + '第' + (i + 1) + '项' + label,
      value,
      onChange: (e) => change(r, k, e.target.value),
    }
    if (k === 'kind')
      return (
        <select {...props}>
          {sections.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      )
    if (number) return <input {...props} inputMode="decimal" maxLength={15} placeholder="—" />
    return <textarea {...props} rows={2} maxLength={k === 'factor' ? 4000 : 5000} />
  }
  return (
    <section
      aria-label={name}
      className={'td-panel ' + (rating ? 'td-scoring' : 'td-requirements') + (expanded ? ' td-expanded' : '')}
    >
      <div className="td-heading">
        <h2>
          <Icon size={20} />
          {name}
          <span>{items.length} 项</span>
        </h2>
        {download && (
          <button
            className="td-icon"
            onClick={download}
            aria-label={'下载' + name + '.md'}
            title={'下载' + name + '.md'}
          >
            <Download />
          </button>
        )}
      </div>
      <div className="td-sheet">
        <div className="td-toolbar">
          {finding ? (
            <div className="td-find">
              <Search size={15} />
              <input
                autoFocus
                aria-label={'搜索' + name}
                placeholder={'搜索' + name}
                value={query}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    search('')
                    find(false)
                  }
                }}
              />
              <span>{hits.length} 项</span>
              <button
                className="td-icon"
                aria-label="关闭搜索"
                onClick={() => {
                  search('')
                  find(false)
                }}
              >
                <X />
              </button>
            </div>
          ) : (
            <>
              <div className="td-modes">
                <button aria-label={'预览' + name} aria-pressed={!editing} onClick={() => edit(false)}>
                  <Eye />
                  内容预览
                </button>
                {!locked && (
                  <button
                    aria-label={'编辑' + name}
                    aria-pressed={editing}
                    disabled={!items.length}
                    onClick={() => edit(true)}
                  >
                    <SquarePen />
                    编辑内容
                  </button>
                )}
              </div>
              <button
                className="td-icon"
                title={'搜索' + name}
                aria-label={'搜索' + name}
                onClick={() => find(true)}
              >
                <Search />
              </button>
            </>
          )}
          <button className="td-expand" aria-label={(expanded ? '还原' : '放大') + name} onClick={expand}>
            {expanded ? <Minimize2 /> : <Maximize2 />}
            {expanded ? '还原' : '放大'}
          </button>
        </div>
        <div className="td-scroll">
          {hits.length ? (
            <table className={editing ? 'td-editable' : ''}>
              <colgroup>
                <col className="td-col-id" />
                <col className="td-col-kind" />
                <col />
                {rating && (
                  <>
                    <col className="td-col-score" />
                    <col className="td-col-weight" />
                  </>
                )}
                <col className="td-col-source" />
              </colgroup>
              <thead>
                <tr>
                  <th>序号</th>
                  <th>{rating ? '评审因素' : '类别'}</th>
                  <th>{rating ? '评分标准' : '要求内容'}</th>
                  {rating && (
                    <>
                      <th>分值</th>
                      <th>{editing ? '权重%' : '权重'}</th>
                    </>
                  )}
                  <th>原文</th>
                </tr>
              </thead>
              <tbody>
                {hits.map(({ r, i }) => {
                  const alert = r.refs.some((id) => warnings.has(id))
                  return (
                    <tr key={r.id} className={r.superseded ? 'is-old' : patches[r.id] ? 'is-edited' : ''}>
                      <td>{i + 1}</td>
                      <td>{cell(r, rating ? 'factor' : 'kind', i, rating ? '因素' : '类别')}</td>
                      <td>
                        {cell(r, 'text', i, '内容')}
                        {r.superseded && <small>已更正</small>}
                      </td>
                      {rating && (
                        <>
                          <td>{cell(r, 'points', i, '分值')}</td>
                          <td>{cell(r, 'weight', i, '权重')}</td>
                        </>
                      )}
                      <td>
                        <button
                          className={'td-icon ' + (alert ? 'td-attention' : '')}
                          title={alert ? '查看原文与待核问题' : '查看原文和明细'}
                          aria-label={name + '第' + (i + 1) + '项原文'}
                          onClick={() => inspect(r)}
                        >
                          {alert ? <AlertCircle /> : <FileSearch />}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <div className="td-empty">{key ? '没有匹配的内容' : empty || '暂无记录'}</div>
          )}
        </div>
      </div>
    </section>
  )
}
