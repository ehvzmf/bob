import JSZip from 'jszip'
import type { Entry } from '../lib'

export type ExportMeta = { month: string; submitterName: string; accountTitle: string }

export async function buildExportWorkbook(entries: Entry[], file: File, meta: ExportMeta, filename = 'corp-card-export.xlsx') {
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const sheet = zip.file('xl/worksheets/sheet1.xml')
  if (!sheet) throw new Error('템플릿 시트를 찾을 수 없어요.')

  let xml = await sheet.async('string')
  const [year, month] = meta.month.split('-').map(Number)
  const monthName = `${month}월 법인카드 사용내역서`
  const period = `기     간   :    ${year} / ${String(month).padStart(2, '0')} / 01  ~  ${year} / ${String(month).padStart(2, '0')} / ${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`

  xml = replaceInlineCell(xml, 'B2', monthName, '25')
  xml = replaceInlineCell(xml, 'B3', meta.submitterName, '28')
  xml = replaceInlineCell(xml, 'E3', period, '30')

  const sorted = entries.slice().sort((a, b) => a.date.localeCompare(b.date))
  const neededRows = Math.max(30, sorted.length)
  if (neededRows > 30) xml = extendTemplateRows(xml, 35, 35 + (neededRows - 30), 34)

  const dataEndRow = 4 + neededRows
  for (let rowNo = 5; rowNo <= dataEndRow; rowNo++) {
    const entry = sorted[rowNo - 5]
    xml = replaceNumericCell(xml, rowNo, 'B', entry ? String(rowNo - 4) : '')
    xml = replaceNumericCell(xml, rowNo, 'C', entry ? toExcelDateNumber(entry.date).toString() : '')
    xml = replaceInlineCell(xml, `D${rowNo}`, entry?.merchant || '', getStyle(xml, `D${rowNo}`) || '8')
    xml = replaceNumericCell(xml, rowNo, 'E', entry ? String(entry.amount) : '')
    xml = replaceInlineCell(xml, `F${rowNo}`, entry?.item || '', getStyle(xml, `F${rowNo}`) || '10')
    xml = replaceInlineCell(xml, `G${rowNo}`, entry ? meta.accountTitle : '', getStyle(xml, `G${rowNo}`) || '10')
    xml = replaceInlineCell(xml, `H${rowNo}`, '', getStyle(xml, `H${rowNo}`) || '11')
    xml = replaceInlineCell(xml, `I${rowNo}`, entry?.memo || '', getStyle(xml, `I${rowNo}`) || '22')
  }

  const totalRow = dataEndRow + 1
  if (neededRows === 30) xml = moveTotalRow(xml, 35, totalRow)
  xml = xml.replace(/SUM\(E5:E34\)/g, `SUM(E5:E${dataEndRow})`)
  xml = xml.replace(/<x:autoFilter ref="B4:I35"/, `<x:autoFilter ref="B4:I${totalRow}"`)
  xml = xml.replace(/<x:definedName name="_xlnm\._FilterDatabase"[^>]*>'202501'!\$B\$4:\$I\$35<\/x:definedName>/, (m) => m.replace(/\$I\$35/g, `$I$${totalRow}`))
  xml = xml.replace(/<x:mergeCell ref="G35:I35"/, `<x:mergeCell ref="G${totalRow}:I${totalRow}"`)
  xml = xml.replace(/<x:mergeCell ref="B35:F35"/, `<x:mergeCell ref="B${totalRow}:F${totalRow}"`)
  xml = xml.replace(/ref="B2:I35"/, `ref="B2:I${totalRow}"`)

  zip.file('xl/worksheets/sheet1.xml', xml)

  const workbook = zip.file('xl/workbook.xml')
  if (workbook) {
    let workbookXml = await workbook.async('string')
    workbookXml = workbookXml.replace(/<x:sheet name="[^"]*"/, `<x:sheet name="${meta.month.replace('-', '')}"`)
    if (/fullCalcOnLoad="/.test(workbookXml)) workbookXml = workbookXml.replace(/fullCalcOnLoad="[^"]*"/, 'fullCalcOnLoad="1"')
    else workbookXml = workbookXml.replace(/<x:calcPr/, '<x:calcPr fullCalcOnLoad="1"')
    workbookXml = workbookXml.replace(/\$A\$1:\$J\$39/g, `$A$1:$J$${totalRow + 4}`)
    zip.file('xl/workbook.xml', workbookXml)
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  downloadBlob(blob, filename)
}

function extendTemplateRows(xml: string, originalTotalRow: number, finalTotalRow: number, originalDataEndRow: number) {
  const row34 = extractRow(xml, originalDataEndRow)
  if (!row34) return xml
  const cloneCount = finalTotalRow - originalTotalRow
  const clones: string[] = []
  for (let i = 0; i < cloneCount; i++) {
    const sourceRow = 34
    const targetRow = 35 + i
    clones.push(cloneRow(row34, sourceRow, targetRow))
  }
  return xml.replace(/<x:row r="35"/, `${clones.join('')}<x:row r="${finalTotalRow}"`)
}

function extractRow(xml: string, rowNo: number) {
  const match = xml.match(new RegExp(`<x:row r="${rowNo}"[\\s\\S]*?<\/x:row>`, 'm'))
  return match?.[0]
}

function cloneRow(rowXml: string, sourceRow: number, targetRow: number) {
  let clone = rowXml.replace(/<x:row r="34"/, `<x:row r="${targetRow}"`).replace(/spans="[^"]*"/, `spans="2:9"`)
  clone = clone.replace(/r="([A-Z]+)34"/g, `r="$1${targetRow}"`)
  return clone
}

function moveTotalRow(xml: string, oldRow: number, newRow: number) {
  if (oldRow === newRow) return xml
  const oldXml = extractRow(xml, oldRow)
  if (!oldXml) return xml
  const moved = oldXml.replace(/<x:row r="35"/, `<x:row r="${newRow}"`).replace(/r="([A-Z]+)35"/g, `r="$1${newRow}"`)
  return xml.replace(oldXml, '').replace(/<\/x:sheetData>/, `${moved}</x:sheetData>`)
}

function replaceInlineCell(xml: string, ref: string, text: string, style = '10') {
  const pattern = new RegExp(`<x:c r="${ref}"[^>]*(?:/>|>.*?</x:c>)`, 's')
  const currentStyle = getStyle(xml, ref) || style
  const replacement = text
    ? `<x:c r="${ref}" s="${currentStyle}" t="inlineStr"><is><t>${escapeXml(text)}</t></is></x:c>`
    : `<x:c r="${ref}" s="${currentStyle}"/>`
  return xml.replace(pattern, replacement)
}

function replaceNumericCell(xml: string, row: number, col: string, value: string) {
  const ref = `${col}${row}`
  const pattern = new RegExp(`<x:c r="${ref}"[^>]*(?:/>|>.*?</x:c>)`, 's')
  const style = getStyle(xml, ref) || '10'
  const replacement = value ? `<x:c r="${ref}" s="${style}"><x:v>${value}</x:v></x:c>` : `<x:c r="${ref}" s="${style}"/>`
  return xml.replace(pattern, replacement)
}

function getStyle(xml: string, ref: string) {
  const match = xml.match(new RegExp(`<x:c r="${ref}"[^>]*s="(\d+)"`, 'm'))
  return match?.[1] ?? ''
}

function toExcelDateNumber(date: string) {
  const [y, m, d] = date.split('-').map(Number)
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000
}

function escapeXml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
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
