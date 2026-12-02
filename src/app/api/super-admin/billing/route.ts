/**
 * GET /api/super-admin/billing — vue détaillée par entreprise : utilisateurs, modules facturés,
 * facture mensuelle HT/TTC, activité 30 jours (factures, tickets POS, écritures, bulletins) et dernière activité.
 */
import { NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/lib/api-auth'
import { prisma } from '@/lib/db'
import { tenantInvoice, activityScore, withUserPricing, billingSettings } from '@/lib/super-admin/billing'
import { readSubscription, accessState } from '@/lib/subscription'
import { tenantModules, readModuleAccess, readSeatLimit, moduleUsage, type SeatUser } from '@/lib/module-access'

type Group = { tenantId: string; _count: { _all: number }; _max: { createdAt: Date | null } }

async function grouped(fn: () => Promise<unknown>): Promise<Map<string, Group>> {
  try {
    const rows = (await fn()) as Group[]
    return new Map(rows.map(r => [r.tenantId, r]))
  } catch (e) {
    console.warn('[super-admin billing] agrégat ignoré', e)
    return new Map()
  }
}

export async function GET(req: Request) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  try {
    const since = new Date(Date.now() - 30 * 86_400_000)
    const agg = { by: ['tenantId'] as const, where: { createdAt: { gte: since } }, _count: { _all: true }, _max: { createdAt: true } }
    const [tenants, modules, users, invoices, pos, entries, payslips] = await Promise.all([
      prisma.tenant.findMany({ select: { id: true, name: true, subdomain: true, isActive: true, createdAt: true, email: true, phone: true, city: true, settings: true, modules: { include: { module: { select: { name: true } } } } }, orderBy: { createdAt: 'desc' } }),
      prisma.module.findMany({ orderBy: { name: 'asc' } }).then(ms => ms.map(withUserPricing)),
      prisma.user.findMany({ where: { tenantId: { not: null }, role: { not: 'SUPER_ADMIN' } }, select: { tenantId: true, email: true, role: true, isActive: true } }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      grouped(() => (prisma.invoice.groupBy as any)(agg)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      grouped(() => (prisma.pOSOrder.groupBy as any)(agg)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      grouped(() => (prisma.journalEntry.groupBy as any)(agg)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      grouped(() => (prisma.paySlip.groupBy as any)(agg)),
    ])
    const usersBy = new Map<string, SeatUser[]>()
    for (const u of users) {
      const list = usersBy.get(u.tenantId as string) ?? []
      list.push({ email: u.email, role: String(u.role), isActive: u.isActive })
      usersBy.set(u.tenantId as string, list)
    }
    const now = new Date()

    const rows = tenants.map(t => {
      const tenantUsers = usersBy.get(t.id) ?? []
      const activeUsers = tenantUsers.filter(u => u.isActive).length
      const tms = t.modules.map(m => ({ moduleId: m.moduleId, isEnabled: m.isEnabled, ...billingSettings(m.settings) }))
      const enabled = tenantModules(t.modules.filter(m => m.isEnabled).map(m => m.module.name))
      const usersByModule = moduleUsage(tenantUsers, enabled, readModuleAccess(t.settings))
      const seatLimit = readSeatLimit(t.settings)
      const invoice = tenantInvoice(modules, tms, activeUsers, 0.19, usersByModule)
      const counts = {
        invoices: invoices.get(t.id)?._count._all ?? 0,
        posOrders: pos.get(t.id)?._count._all ?? 0,
        entries: entries.get(t.id)?._count._all ?? 0,
        payslips: payslips.get(t.id)?._count._all ?? 0,
      }
      const dates = [invoices, pos, entries, payslips].map(m => m.get(t.id)?._max.createdAt).filter(Boolean) as Date[]
      const lastActivity = dates.length ? new Date(Math.max(...dates.map(d => d.getTime()))) : null
      const docs30d = counts.invoices + counts.posOrders + counts.entries + counts.payslips
      return {
        id: t.id, name: t.name, subdomain: t.subdomain, isActive: t.isActive, createdAt: t.createdAt,
        email: t.email, phone: t.phone, city: t.city, activeUsers, seatLimit, usersByModule,
        subscription: (() => { const sub = readSubscription(t.settings); const a = accessState(sub, now); return { status: sub.status, trialEndsAt: sub.trialEndsAt ?? null, paidUntil: sub.paidUntil ?? null, access: a.state, daysLeft: a.daysLeft, lastPayment: sub.payments.find(p => p.status === 'paid') ?? null } })(),
        modules: tms,
        invoice, activity: { ...counts, docs30d, lastActivity, ...activityScore(docs30d, lastActivity, now) },
      }
    })
    const active = rows.filter(r => r.isActive)
    const summary = {
      tenants: rows.length,
      activeTenants: active.length,
      mrrHT: Math.round(active.reduce((s, r) => s + r.invoice.totalHT, 0) * 1000) / 1000,
      dormant: active.filter(r => r.activity.status === 'dormant' || r.activity.status === 'never').length,
      users: active.reduce((s, r) => s + r.activeUsers, 0),
      byModule: modules.map(m => {
        const lines = active.flatMap(r => r.invoice.lines.filter(l => l.moduleId === m.id))
        return { moduleId: m.id, name: m.displayName, tenants: lines.length, users: lines.reduce((s, l) => s + l.users, 0), revenueHT: Math.round(lines.reduce((s, l) => s + l.total, 0) * 1000) / 1000 }
      }),
    }
    const catalog = modules.map(m => ({ id: m.id, name: m.name, displayName: m.displayName, icon: m.icon, isActive: m.isActive, monthlyPrice: Number(m.monthlyPrice), pricePerUser: Number(m.pricePerUser), includedUsers: m.includedUsers }))
    return NextResponse.json({ summary, tenants: rows, modules: catalog })
  } catch (err) {
    console.error('[super-admin] GET billing', err)
    return NextResponse.json({ error: 'Chargement de la facturation impossible ' }, { status: 500 })
  }
}
