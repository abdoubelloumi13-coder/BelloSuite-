/** Lecture d'un fichier de relevé (CSV en UTF-8 ou Windows-1252, Excel .xlsx/.xls/.ods). */
import * as XLSX from 'xlsx'
import { parseStatementCsv, parseStatementRows, type ParseResult } from '@/lib/bank-statement'

export function decodeText(buf: Buffer): string {
  const utf8 = buf.toString('utf8')
  // Export Windows (CP1252 / Latin-1) : les accents deviennent des caractères de remplacement en UTF-8
  return utf8.includes('\uFFFD') ? buf.toString('latin1') : utf8
}

export function parseStatementFile(name: string, buf: Buffer): ParseResult {
  if (/\.(xlsx|xls|ods)$/i.test(name)) {
    const wb = XLSX.read(buf, { type: 'buffer', cellDates: true })
    const sheet = wb.Sheets[wb.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' })
    return parseStatementRows(rows)
  }
  return parseStatementCsv(decodeText(buf))
}
