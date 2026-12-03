/**
 * GET /api/cron/billing — chaque jour (Vercel Cron, Authorization: Bearer CRON_SECRET).
 * Relances e-mail aux administrateurs à J-7, J-3, J-1, J0 de la fin d'essai ou de période payée,
 * puis le jour du passage en lecture seule. Chaque relance n'est envoyée qu'une fois (clé enregistrée).
 * Rappels des échéances fiscales et sociales (J-7, J-1, J0) aux administrateurs (services/declarations).
 * Aucune suspension n'est écrite : la lecture seule découle de la date (src/lib/subscription.ts).
 */
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { checkCronSecret } from '@/lib/api-auth'
import { sendMail } from '@/lib/mailer'
import { readSubscription, reminderDue, withReminder, reminderText } from '@/lib/subscription'
import { updateSubscription, tenantAdminEmails, tenantMonthly } from '@/services/subscription-service'
import { sendFiscalReminders } from '@/services/declarations'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const denied = checkCronSecret(req)
  if (denied) return denied
  const url = `${(process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '')}/fr/billing`
  const tenants = await prisma.tenant.findMany({ where: { isActive: true }, select: { id: true, name: true, settings: true } })
  const summary: Array<Record<string, unknown>> = []
  const deadline = Date.now() + 50_000
  for (const t of tenants) {
    if (Date.now() > deadline) break
    const sub = readSubscription(t.settings)
    const due = reminderDue(sub)
    if (!due) continue
    try {
      const [to, inv] = await Promise.all([tenantAdminEmails(t.id), tenantMonthly(t.id)])
      if (to.length) {
        const m = reminderText(t.name, sub.status === 'trial', due.daysLeft, inv.totalTTC, url)
        const r = await sendMail({ to, subject: m.subject, html: m.html, text: m.text })
        summary.push({ tenantId: t.id, daysLeft: due.daysLeft, provider: r.provider, ok: r.ok })
      }
      await updateSubscription(t.id, s => withReminder(s, due.key))
    } catch (e) {
      console.error('[cron billing]', t.id, e)
      summary.push({ tenantId: t.id, error: (e as Error)?.message })
    }
  }
  let fiscal: unknown = []
  try {
    fiscal = await sendFiscalReminders(new Date(), (to, subject, html, text) => sendMail({ to, subject, html, text }), Math.max(0, deadline - Date.now() - 5_000))
  } catch (e) { console.error('[cron billing] rappels fiscaux', e) }
  return NextResponse.json({ checked: tenants.length, sent: summary, fiscal })
}
