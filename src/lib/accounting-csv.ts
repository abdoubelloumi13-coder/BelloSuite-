/**
 * CSV pour Excel français (séparateur « ; », virgule décimale, BOM UTF-8, CRLF) —
 * mêmes conventions que les exports du cabinet (lib/firm-logic).
 */
const BOM = '\uFEFF'

export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  // Neutralise les formules (=, +, -, @) quand le champ est du texte libre
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function csvAmount(v: unknown): string {
  const n = Number(v)
  const r = Math.round((Number.isFinite(n) ? n : 0) * 1000) / 1000
  return (Object.is(r, -0) ? 0 : r).toFixed(3).replace('.', ',')
}

export function csvPercent(v: number | null | undefined): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '' : v.toFixed(1).replace('.', ',')
}

export function csvDate(d: Date | string | null | undefined): string {
  if (!d) return ''
  const x = new Date(d)
  if (Number.isNaN(x.getTime())) return ''
  return `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}/${x.getUTCFullYear()}`
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return BOM + [header, ...rows].map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n'
}
