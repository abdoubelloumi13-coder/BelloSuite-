/**
 * Balance âgée clients / fournisseurs à une date — logique pure.
 *
 * Entrée : les documents ouverts à la date (reste dû signé : une facture est positive, un avoir non imputé
 * négatif), chacun avec son tiers et son échéance. Le retard se compte en jours civils entre l'échéance et la
 * date d'arrêté : ≤ 0 → « Non échu », 1–30, 31–60, 61–90, > 90 jours (mêmes tranches que le tableau de bord).
 * Sans échéance, le document est considéré comme exigible à sa date.
 */
import { csvAmount, csvDate, toCsv } from '@/lib/accounting-csv'

export const AGING_BUCKETS = ['notDue', 'd0_30', 'd31_60', 'd61_90', 'd90plus'] as const
export type AgingBucket = (typeof AGING_BUCKETS)[number]
export type AgingBuckets = Record<AgingBucket, number>

export const AGING_BUCKET_LABELS_FR: Record<AgingBucket, string> = {
  notDue: 'Non échu', d0_30: '0-30 j', d31_60: '31-60 j', d61_90: '61-90 j', d90plus: '> 90 j', // pas de « + » initial : csvCell le préfixerait d'une apostrophe (anti-formule)
}

const DAY = 86_400_000
const r3 = (n: number) => { const v = Math.round((Number(n) || 0) * 1000) / 1000; return Object.is(v, -0) ? 0 : v }
const utcDay = (d: Date | string) => { const x = new Date(d); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()) }

export interface AgedDocInput {
  partyId: string
  partyName: string
  documentId?: string
  number: string
  date: Date | string
  dueDate: Date | string | null
  /** Reste dû à la date, signé (avoir / trop-perçu négatif). */
  amount: number
}

export interface AgedDoc extends AgedDocInput {
  dueDateEffective: string
  daysLate: number
  bucket: AgingBucket
}

export interface AgedParty {
  partyId: string
  partyName: string
  total: number
  buckets: AgingBuckets
  documents: AgedDoc[]
}

export interface AgedBalance {
  asOf: string
  parties: AgedParty[]
  totals: { total: number; buckets: AgingBuckets }
  documentCount: number
}

export const emptyBuckets = (): AgingBuckets => ({ notDue: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 })

export function daysLate(dueDate: Date | string, asOf: Date | string): number {
  return Math.round((utcDay(asOf) - utcDay(dueDate)) / DAY)
}

export function bucketFor(late: number): AgingBucket {
  if (late <= 0) return 'notDue'
  if (late <= 30) return 'd0_30'
  if (late <= 60) return 'd31_60'
  if (late <= 90) return 'd61_90'
  return 'd90plus'
}

export function buildAgedBalance(docs: AgedDocInput[], asOf: Date | string): AgedBalance {
  const byParty = new Map<string, AgedParty>()
  const totals = emptyBuckets()
  let count = 0
  for (const d of docs) {
    const amount = r3(d.amount)
    if (Math.abs(amount) < 0.001) continue
    const due = d.dueDate ?? d.date
    const late = daysLate(due, asOf)
    const bucket = bucketFor(late)
    let p = byParty.get(d.partyId)
    if (!p) {
      p = { partyId: d.partyId, partyName: d.partyName, total: 0, buckets: emptyBuckets(), documents: [] }
      byParty.set(d.partyId, p)
    }
    p.documents.push({ ...d, amount, dueDateEffective: new Date(utcDay(due)).toISOString().slice(0, 10), daysLate: Math.max(0, late), bucket })
    p.buckets[bucket] = r3(p.buckets[bucket] + amount)
    p.total = r3(p.total + amount)
    totals[bucket] = r3(totals[bucket] + amount)
    count++
  }
  const parties = [...byParty.values()]
    .map(p => ({ ...p, documents: p.documents.sort((a, b) => a.dueDateEffective.localeCompare(b.dueDateEffective) || a.number.localeCompare(b.number)) }))
    .sort((a, b) => b.total - a.total || a.partyName.localeCompare(b.partyName))
  const total = r3(AGING_BUCKETS.reduce((s, k) => s + totals[k], 0))
  return { asOf: new Date(utcDay(asOf)).toISOString().slice(0, 10), parties, totals: { total, buckets: totals }, documentCount: count }
}

/** Export CSV : une ligne par document (si `detail`), un sous-total par tiers, le total général. */
export function agedBalanceToCsv(b: AgedBalance, opts: { kind: 'clients' | 'suppliers'; detail?: boolean } = { kind: 'clients' }): string {
  const header = [opts.kind === 'clients' ? 'Client' : 'Fournisseur', 'Pièce', 'Date', 'Échéance', 'Jours de retard',
    ...AGING_BUCKETS.map(k => AGING_BUCKET_LABELS_FR[k]), 'Total']
  const rows: unknown[][] = []
  for (const p of b.parties) {
    if (opts.detail !== false) {
      for (const d of p.documents) {
        rows.push([p.partyName, d.number, csvDate(d.date), csvDate(d.dueDateEffective), d.daysLate,
          ...AGING_BUCKETS.map(k => (k === d.bucket ? csvAmount(d.amount) : '')), csvAmount(d.amount)])
      }
    }
    rows.push([`${p.partyName}${opts.detail !== false ? ' — total' : ''}`, '', '', '', '', ...AGING_BUCKETS.map(k => csvAmount(p.buckets[k])), csvAmount(p.total)])
  }
  rows.push([`TOTAL au ${csvDate(b.asOf)}`, '', '', '', '', ...AGING_BUCKETS.map(k => csvAmount(b.totals.buckets[k])), csvAmount(b.totals.total)])
  return toCsv(header, rows)
}

/**
 * Rattache un numéro d'écriture de règlement (« PAY-<n° facture> » ou « PAY-<n° facture>-2 ») à sa facture.
 * Renvoie le numéro de facture trouvé dans `invoiceNumbers`, sinon null.
 */
export function invoiceNumberFromPaymentEntry(entryNumber: string, invoiceNumbers: Set<string>): string | null {
  if (!entryNumber.startsWith('PAY-')) return null
  const rest = entryNumber.slice(4)
  if (invoiceNumbers.has(rest)) return rest
  const m = /^(.*)-\d+$/.exec(rest)
  if (m && invoiceNumbers.has(m[1])) return m[1]
  return null
}
