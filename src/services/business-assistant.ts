/**
 * Assistant de gestion : construit l'instantané de l'entreprise (selon les modules souscrits), puis
 * interroge les fournisseurs LLM configurés (plateforme + entreprise, voir services/ai-settings).
 * Sans fournisseur joignable, chaque fonction renvoie un repli déterministe (provider = null).
 */
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { chatWithFallback } from '@/lib/llm/client'
import { resolveAiProviders } from '@/services/ai-settings'
import { UNPAID_SALES_STATUSES } from '@/lib/anomalies'
import { PURCHASE_INVOICE_TYPES } from '@/lib/firm-dashboard'
import { EXCLUDED_SALE_STATUSES } from '@/lib/vat-declaration'
import { vatDeadline, stockAlerts } from '@/lib/executive'
import { excludeOpeningEntries } from '@/lib/opening-entries'
import { getVATDeclaration } from '@/services/accounting'
import type { ModuleKey } from '@/lib/module-access'
import {
  askSystemPrompt, askUserPrompt, computeMargin, debtors, detectLang, fallbackAnswer, fallbackReminder,
  imputeSystemPrompt, imputeUserPrompt, parseImputation, reminderPrompt, splitSubject,
  type ReminderInput, type ReminderInvoice, type Snapshot,
} from '@/lib/business-assistant'
import type { z } from 'zod'
import type { imputeSchema } from '@/lib/business-assistant'

const r3 = (x: number) => Math.round(x * 1000) / 1000
const n = (v: unknown) => Number(v) || 0
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const isoDay = (d: Date) => d.toISOString().slice(0, 10)

export async function buildSnapshot(tenantId: string, enabled: ModuleKey[], now = new Date()): Promise<Snapshot> {
  const has = (m: ModuleKey) => enabled.includes(m)
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1)
  const startPrev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const startYear = new Date(now.getFullYear(), 0, 1)
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } })
  const snap: Snapshot = { date: isoDay(now), company: tenant?.name ?? '', modules: enabled }

  if (has('commercial')) {
    const saleWhere = { tenantId, type: { in: ['INVOICE', 'CREDIT_NOTE'] }, status: { notIn: [...EXCLUDED_SALE_STATUSES] } }
    const [year, open, monthItems] = await Promise.all([
      prisma.invoice.findMany({ where: { ...saleWhere, date: { gte: startPrev < startYear ? startPrev : startYear } }, select: { type: true, subtotalHT: true, date: true, client: { select: { name: true } } } }),
      prisma.invoice.findMany({ where: { tenantId, type: 'INVOICE', status: { in: UNPAID_SALES_STATUSES as never } }, select: { totalTTC: true, amountSettled: true, dueDate: true, client: { select: { name: true } } } }),
      prisma.invoiceItem.findMany({ where: { invoice: { ...saleWhere, date: { gte: startMonth } } }, select: { productId: true, description: true, quantity: true, totalHT: true, invoice: { select: { type: true } } } }),
    ])
    const sgn = (t: string) => (t === 'CREDIT_NOTE' ? -1 : 1)
    const sum = (from: Date, to: Date) => r3(year.filter(i => i.date >= from && i.date < to).reduce((s, i) => s + sgn(i.type) * n(i.subtotalHT), 0))
    snap.revenue = { monthHT: sum(startMonth, new Date(8.64e15)), previousMonthHT: sum(startPrev, startMonth), yearHT: sum(startYear, new Date(8.64e15)), monthLabel: `${MONTHS[now.getMonth()]} ${now.getFullYear()}` }
    const byClient = new Map<string, number>()
    for (const i of year.filter(x => x.date >= startYear)) byClient.set(i.client?.name ?? '—', (byClient.get(i.client?.name ?? '—') ?? 0) + sgn(i.type) * n(i.subtotalHT))
    snap.topClientsYear = [...byClient].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([client, v]) => ({ client, revenueHT: r3(v) }))
    snap.receivables = debtors(open.map(i => ({ client: i.client?.name ?? '—', totalTTC: i.totalTTC, settled: i.amountSettled, dueDate: i.dueDate })), now)

    const ids = [...new Set(monthItems.map(i => i.productId).filter((x): x is string => !!x))]
    const products = ids.length ? await prisma.product.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, name: true, purchasePrice: true } }) : []
    const pm = new Map(products.map(p => [p.id, p]))
    snap.margin = computeMargin(monthItems.map(i => ({ quantity: i.quantity, totalHT: i.totalHT, purchasePrice: i.productId ? pm.get(i.productId)?.purchasePrice : null, sign: sgn(i.invoice.type) as 1 | -1 })))
    const byProduct = new Map<string, { quantity: number; revenueHT: number }>()
    for (const i of monthItems) {
      const k = (i.productId && pm.get(i.productId)?.name) || i.description.slice(0, 60)
      const cur = byProduct.get(k) ?? { quantity: 0, revenueHT: 0 }
      cur.quantity += sgn(i.invoice.type) * n(i.quantity); cur.revenueHT += sgn(i.invoice.type) * n(i.totalHT)
      byProduct.set(k, cur)
    }
    snap.topProductsMonth = [...byProduct].sort((a, b) => b[1].revenueHT - a[1].revenueHT).slice(0, 10).map(([product, v]) => ({ product, quantity: r3(v.quantity), revenueHT: r3(v.revenueHT) }))
  }

  if (has('commercial') || has('stock') || has('accounting')) {
    const unpaid = await prisma.purchaseOrder.findMany({ where: { tenantId, type: { in: PURCHASE_INVOICE_TYPES }, status: { notIn: ['DRAFT', 'PAID', 'CANCELLED'] } }, select: { total: true, supplier: { select: { name: true } } } })
    const by = new Map<string, number>()
    for (const p of unpaid) by.set(p.supplier?.name ?? '—', (by.get(p.supplier?.name ?? '—') ?? 0) + n(p.total))
    snap.payables = { total: r3(unpaid.reduce((s, p) => s + n(p.total), 0)), count: unpaid.length, topSuppliers: [...by].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([supplier, v]) => ({ supplier, amount: r3(v) })) }
  }

  if (has('accounting')) {
    const lines = await prisma.journalEntryLine.findMany({
      where: { journalEntry: { tenantId, isPosted: true, AND: [excludeOpeningEntries()] }, account: { OR: ['53', '54', '55', '56', '57', '58'].map(p => ({ accountNumber: { startsWith: p } })) } },
      select: { debit: true, credit: true },
    })
    snap.cash = { balance: r3(lines.reduce((s, l) => s + n(l.debit) - n(l.credit), 0)) }
  }

  if (has('commercial') || has('accounting')) {
    const d = vatDeadline(now)
    try {
      const decl = await getVATDeclaration(d.month, d.year, tenantId)
      snap.vat = { period: `${MONTHS[d.month - 1]} ${d.year}`, toPay: r3(decl.totalToPay), credit: r3(decl.vatCredit) }
    } catch { /* TVA non calculable : rubrique absente */ }
  }

  if (has('hr')) {
    const last = await prisma.paySlip.findFirst({ where: { tenantId, statut: { not: 'CANCELLED' } }, orderBy: [{ annee: 'desc' }, { mois: 'desc' }], select: { mois: true, annee: true } })
    if (last) {
      const slips = await prisma.paySlip.findMany({ where: { tenantId, annee: last.annee, mois: last.mois, statut: { not: 'CANCELLED' } }, select: { brutGlobal: true } })
      snap.payroll = { period: `${MONTHS[last.mois - 1]} ${last.annee}`, gross: r3(slips.reduce((s, x) => s + n(x.brutGlobal), 0)), employees: slips.length }
    }
  }

  if (has('stock')) {
    const products = await prisma.product.findMany({ where: { tenantId }, select: { name: true, currentStock: true, minStock: true } })
    const a = stockAlerts(products)
    snap.stockAlerts = a.items.slice(0, 15).map(i => ({ product: i.name, stock: i.stock, min: i.min }))
  }
  return snap
}

export async function askBusiness(tenantId: string, enabled: ModuleKey[], question: string, history: Array<{ role: 'user' | 'assistant'; content: string }> = []) {
  const lang = detectLang(question)
  const snapshot = await buildSnapshot(tenantId, enabled)
  const providers = await resolveAiProviders(tenantId)
  const past = history.length ? `Échanges précédents :\n${history.map(h => `${h.role === 'user' ? 'Q' : 'R'} : ${h.content}`).join('\n')}\n\n` : ''
  const r = await chatWithFallback(providers, { system: askSystemPrompt(lang), user: past + askUserPrompt(question, snapshot), temperature: 0.1, maxTokens: 700, timeoutMs: 30_000 }, t => (t.trim().length > 1 ? t.trim() : null))
  if (r) return { answer: r.value, provider: r.provider, lang, asOf: snapshot.date }
  return { answer: fallbackAnswer(question, snapshot) || 'Aucun fournisseur IA disponible et aucune donnée correspondante.', provider: null, lang, asOf: snapshot.date }
}

export async function suggestImputation(tenantId: string, input: z.infer<typeof imputeSchema>) {
  const rows = await prisma.accountingAccount.findMany({ where: { tenantId, isActive: true }, select: { accountNumber: true, name: true }, orderBy: { accountNumber: 'asc' }, take: 1500 })
  if (!rows.length) throw new BusinessError('Plan de comptes vide : importez ou créez le plan comptable d\u2019abord.', 400)
  const accounts = rows.map(a => ({ number: a.accountNumber, name: a.name }))
  const providers = await resolveAiProviders(tenantId)
  if (!providers.length) throw new BusinessError('Aucun fournisseur IA configuré (Paramètres › Intelligence artificielle).', 400)
  const r = await chatWithFallback(providers, { system: imputeSystemPrompt(), user: imputeUserPrompt(input, accounts), json: true, temperature: 0, maxTokens: 800, timeoutMs: 30_000 }, t => parseImputation(t, accounts))
  if (!r) throw new BusinessError('Aucune proposition exploitable : reformulez l\u2019opération ou réessayez plus tard.', 502)
  return { ...r.value, provider: r.provider }
}

export async function draftReminder(tenantId: string, input: ReminderInput, now = new Date()) {
  const [tenant, client] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    prisma.client.findFirst({ where: { id: input.clientId, tenantId }, select: { name: true, email: true, phone: true } }),
  ])
  if (!client) throw new BusinessError('Client introuvable', 404)
  const open = await prisma.invoice.findMany({
    where: { tenantId, clientId: input.clientId, type: 'INVOICE', status: { in: UNPAID_SALES_STATUSES as never } },
    select: { number: true, date: true, dueDate: true, totalTTC: true, amountSettled: true }, orderBy: { date: 'asc' },
  })
  const invoices: ReminderInvoice[] = open.map(i => ({
    number: i.number, date: isoDay(i.date), dueDate: i.dueDate ? isoDay(i.dueDate) : null,
    rest: r3(n(i.totalTTC) - n(i.amountSettled)),
    daysLate: i.dueDate && i.dueDate < now ? Math.floor((now.getTime() - i.dueDate.getTime()) / 86_400_000) : 0,
  })).filter(i => i.rest > 0.0005)
  if (!invoices.length) throw new BusinessError('Ce client n\u2019a aucune facture impayée.', 400)
  const company = tenant?.name ?? ''
  const providers = await resolveAiProviders(tenantId)
  const p = reminderPrompt(input, company, client.name, invoices)
  const r = await chatWithFallback(providers, { system: p.system, user: p.user, temperature: 0.4, maxTokens: 600, timeoutMs: 30_000 }, t => (t.trim().length > 20 ? t.trim() : null))
  const draft = r ? (input.channel === 'email' ? splitSubject(r.value) : { subject: null, body: r.value }) : fallbackReminder(input, company, client.name, invoices)
  return { ...draft, provider: r?.provider ?? null, client: { name: client.name, email: client.email, phone: client.phone }, invoices, total: r3(invoices.reduce((s, i) => s + i.rest, 0)) }
}
