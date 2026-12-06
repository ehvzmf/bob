import JSZip from 'jszip'
import type { Entry } from '../lib'

export type ExportMeta = { month: string; submitterName: string; accountTitle: string }

export async function buildExportWorkbook(entries: Entry[], file: File, meta: ExportMeta, filename = 'corp-card-export.xlsx') {
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const sheet = zip.file('xl/worksheets/sheet1.xml')
  if (!sheet) throw new Error('템플릿 시트를 찾을 수 없어요.')

  const parser = new DOMParser()
  const xml = await sheet.async('string')
  const doc = parser.parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('템플릿 XML을 읽지 못했어요.')

  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const sheetData = doc.getElementsByTagNameNS(ns, 'sheetData')[0]
  if (!sheetData) throw new Error('템플릿의 sheetData를 찾지 못했어요.')

  const [year, month] = meta.month.split('-').map(Number)
  const monthName = `${month}월 법인카드 사용내역서`
  const period = `기     간   :    ${year} / ${String(month).padStart(2, '0')} / 01  ~  ${year} / ${String(month).padStart(2, '0')} / ${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`

  setInline(doc, ns, 'B2', monthName)
  setInline(doc, ns, 'B3', meta.submitterName)
  setInline(doc, ns, 'E3', period)

  const sorted = entries.slice().sort((a, b) => a.date.localeCompare(b.date))
  const neededRows = Math.max(30, sorted.length)
  const extraRows = neededRows - 30
  const totalRow = 35 + extraRows

  if (extraRows > 0) {
    const oldTotal = findRow(doc, ns, 35)
    if (!oldTotal) throw new Error('템플릿의 기본 합계 행 구조를 찾지 못했어요.')

    for (let rowNo = 35; rowNo < 35 + extraRows; rowNo++) {
      const source = findRow(doc, ns, 33)
      if (!source) continue
      const clone = source.cloneNode(true) as Element
      clone.setAttribute('r', String(rowNo))
      clone.querySelectorAll('*').forEach((node) => {
        if (node.hasAttribute('r')) {
          const ref = node.getAttribute('r')?.replace(/\d+$/, String(rowNo))
          if (ref) node.setAttribute('r', ref)
        }
      })
      sheetData.insertBefore(clone, oldTotal)
    }

    const totalClone = oldTotal.cloneNode(true) as Element
    totalClone.setAttribute('r', String(totalRow))
    totalClone.querySelectorAll('*').forEach((node) => {
      if (node.hasAttribute('r')) {
        const ref = node.getAttribute('r')?.replace(/\d+$/, String(totalRow))
        if (ref) node.setAttribute('r', ref)
      }
    })
    sheetData.replaceChild(totalClone, oldTotal)
  }

  const koreanStyles = await ensureKoreanStyles(zip)

  for (let rowNo = 5; rowNo <= 4 + neededRows; rowNo++) {
    const entry = sorted[rowNo - 5]
    setNumber(doc, ns, `B${rowNo}`, entry ? String(rowNo - 4) : '')
    setNumber(doc, ns, `C${rowNo}`, entry ? String(toExcelDateNumber(entry.date)) : '', koreanStyles.dateStyle)
    setInline(doc, ns, `D${rowNo}`, '')
    setNumber(doc, ns, `E${rowNo}`, entry ? String(entry.amount) : '', koreanStyles.amountStyle)
    setInline(doc, ns, `F${rowNo}`, entry?.merchant || '')
    setInline(doc, ns, `G${rowNo}`, entry ? meta.accountTitle : '')
    setInline(doc, ns, `H${rowNo}`, entry ? '법인카드' : '')
    setInline(doc, ns, `I${rowNo}`, entry?.item || '')
  }

  const total = findRow(doc, ns, totalRow)
  if (total) {
    const formulaCell = findCell(doc, ns, `G${totalRow}`)
    if (formulaCell) {
      formulaCell.setAttribute('s', String(koreanStyles.totalStyle))
      let formula = formulaCell.getElementsByTagNameNS(ns, 'f')[0]
      if (!formula) formula = doc.createElementNS(ns, 'f')
      formula.textContent = `SUM(E5:E${4 + neededRows})`
      if (!formula.parentElement) formulaCell.insertBefore(formula, formulaCell.getElementsByTagNameNS(ns, 'v')[0] ?? null)
      let cache = formulaCell.getElementsByTagNameNS(ns, 'v')[0]
      if (!cache) {
        cache = doc.createElementNS(ns, 'v')
        formulaCell.appendChild(cache)
      }
      cache.textContent = String(sorted.reduce((sum, entry) => sum + entry.amount, 0))
    }
  }

  updateWorksheetRef(doc, ns, 'dimension', 'ref', `B2:I${totalRow}`)
  updateWorksheetRef(doc, ns, 'autoFilter', 'ref', `B4:I${totalRow}`)

  doc.querySelectorAll('mergeCell').forEach((node) => {
    const ref = node.getAttribute('ref')
    if (ref === 'B35:F35') node.setAttribute('ref', `B${totalRow}:F${totalRow}`)
    if (ref === 'G35:I35') node.setAttribute('ref', `G${totalRow}:I${totalRow}`)
  })

  doc.querySelectorAll('definedName').forEach((node) => {
    const text = node.textContent ?? ''
    if (node.getAttribute('name') === '_xlnm._FilterDatabase') {
      node.textContent = `'${meta.month.replace('-', '')}'!$B$4:$I$${totalRow}`
    } else if (text.includes('$A$1:$J$39')) {
      node.textContent = text.replace('$A$1:$J$39', `$A$1:$J$${totalRow + 4}`)
    }
  })

  const serializer = new XMLSerializer()
  zip.file('xl/worksheets/sheet1.xml', serializer.serializeToString(doc))

  const workbookFile = zip.file('xl/workbook.xml')
  if (workbookFile) {
    const workbookDoc = parser.parseFromString(await workbookFile.async('string'), 'application/xml')
    const calc = workbookDoc.getElementsByTagNameNS(ns, 'calcPr')[0]
    if (calc) {
      calc.setAttribute('fullCalcOnLoad', '1')
      calc.setAttribute('forceFullCalc', '1')
    }
    const sheetNode = workbookDoc.getElementsByTagNameNS(ns, 'sheet')[0]
    sheetNode?.setAttribute('name', meta.month.replace('-', ''))
    zip.file('xl/workbook.xml', serializer.serializeToString(workbookDoc))
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  downloadBlob(blob, filename)
}

function findRow(doc: Document, ns: string, rowNo: number) {
  return Array.from(doc.getElementsByTagNameNS(ns, 'row')).find((row) => row.getAttribute('r') === String(rowNo)) ?? null
}

function findCell(doc: Document, ns: string, ref: string) {
  return Array.from(doc.getElementsByTagNameNS(ns, 'c')).find((cell) => cell.getAttribute('r') === ref) ?? null
}

function setInline(doc: Document, ns: string, ref: string, text: string) {
  const cell = findCell(doc, ns, ref)
  if (!cell) return
  cell.setAttribute('t', 'inlineStr')
  cell.removeAttribute('v')
  cell.querySelectorAll('f, v, is').forEach((node) => node.remove())
  const is = doc.createElementNS(ns, 'is')
  const t = doc.createElementNS(ns, 't')
  t.textContent = text
  is.appendChild(t)
  cell.appendChild(is)
}

function setNumber(doc: Document, ns: string, ref: string, value: string, styleIndex?: number) {
  const cell = findCell(doc, ns, ref)
  if (!cell) return
  cell.removeAttribute('t')
  if (styleIndex !== undefined) cell.setAttribute('s', String(styleIndex))
  cell.querySelectorAll('is, f').forEach((node) => node.remove())
  let v = cell.getElementsByTagNameNS(ns, 'v')[0]
  if (!v) {
    v = doc.createElementNS(ns, 'v')
    cell.appendChild(v)
  }
  v.textContent = value
}

function updateWorksheetRef(doc: Document, ns: string, tag: string, attr: string, value: string) {
  const node = doc.getElementsByTagNameNS(ns, tag)[0]
  if (node) node.setAttribute(attr, value)
}

function toExcelDateNumber(date: string) {
  const [y, m, d] = date.split('-').map(Number)
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

async function ensureKoreanStyles(zip: JSZip) {
  const file = zip.file('xl/styles.xml')
  if (!file) return { dateStyle: 7, amountStyle: 9, totalStyle: 36 }
  const parser = new DOMParser()
  const doc = parser.parseFromString(await file.async('string'), 'application/xml')
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  let numFmts = doc.getElementsByTagNameNS(ns, 'numFmts')[0]
  if (!numFmts) {
    numFmts = doc.createElementNS(ns, 'numFmts')
    doc.documentElement.insertBefore(numFmts, doc.getElementsByTagNameNS(ns, 'fonts')[0])
  }

  const ensureFmt = (id: number, code: string) => {
    const existing = Array.from(numFmts!.getElementsByTagNameNS(ns, 'numFmt')).find((node) => node.getAttribute('formatCode') === code)
    if (existing) return Number(existing.getAttribute('numFmtId'))
    const fmt = doc.createElementNS(ns, 'numFmt')
    fmt.setAttribute('numFmtId', String(id))
    fmt.setAttribute('formatCode', code)
    numFmts!.appendChild(fmt)
    numFmts!.setAttribute('count', String(numFmts!.getElementsByTagNameNS(ns, 'numFmt').length))
    return id
  }

  const dateFmt = ensureFmt(164, 'yyyy-mm-dd')
  const amountFmt = ensureFmt(165, '[$₩-ko-KR]#,##0')
  const cellXfs = doc.getElementsByTagNameNS(ns, 'cellXfs')[0]
  if (!cellXfs) {
    zip.file('xl/styles.xml', new XMLSerializer().serializeToString(doc))
    return { dateStyle: 7, amountStyle: 9, totalStyle: 36 }
  }

  const addStyle = (sourceIndex: number, numFmtId: number) => {
    const source = cellXfs.getElementsByTagNameNS(ns, 'xf')[sourceIndex]
    const xf = (source?.cloneNode(true) as Element | undefined) ?? doc.createElementNS(ns, 'xf')
    xf.setAttribute('numFmtId', String(numFmtId))
    xf.setAttribute('applyNumberFormat', '1')
    const result = cellXfs.getElementsByTagNameNS(ns, 'xf').length
    cellXfs.appendChild(xf)
    cellXfs.setAttribute('count', String(cellXfs.getElementsByTagNameNS(ns, 'xf').length))
    return result
  }

  const dateStyle = addStyle(7, dateFmt)
  const amountStyle = addStyle(9, amountFmt)
  const totalStyle = addStyle(36, amountFmt)
  zip.file('xl/styles.xml', new XMLSerializer().serializeToString(doc))
  return { dateStyle, amountStyle, totalStyle }
}
