/**
 * Rapprochement bancaire (module Comptabilité).
 * GET ?bankAccountId= : opérations à rapprocher avec propositions (écritures, factures, compte de frais),
 *   opérations ignorées, derniers rapprochements, solde du relevé et solde comptable.
 * POST { bankAccountId?, lineId?, action } :
 *   auto | match (journalLineId) | unmatch | ignore | restore | settle (invoiceId, rsAmount?) | post (accountNumber)
 */
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { denyDemo } from '@/lib/rbac'
import {
  getReconciliationWorkspace, runAutoMatch, matchLine, unmatchLine, setIgnored, settleInvoiceFromLine, postEntryFromLine,
} from '@/services/bank-reconciliation'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams
    const ctx = await getApiContext(req, sp.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const bankAccountId = sp.get('bankAccountId')
    if (!bankAccountId) return NextResponse.json({ error: 'Compte bancaire requis' }, { status: 400 })
    return NextResponse.json(await getReconciliationWorkspace(ctx.tenantId, bankAccountId))
  } catch (err) {
    return handleApiError(err, 'GET bank reconciliation')
  }
}

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('auto'), bankAccountId: z.string().min(1) }),
  z.object({ action: z.literal('match'), lineId: z.string().min(1), journalLineId: z.string().min(1) }),
  z.object({ action: z.literal('unmatch'), lineId: z.string().min(1) }),
  z.object({ action: z.literal('ignore'), lineId: z.string().min(1) }),
  z.object({ action: z.literal('restore'), lineId: z.string().min(1) }),
  z.object({ action: z.literal('settle'), lineId: z.string().min(1), invoiceId: z.string().min(1), rsAmount: z.coerce.number().min(0).optional() }),
  z.object({ action: z.literal('post'), lineId: z.string().min(1), accountNumber: z.string().trim().min(2).max(10) }),
])

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}))
    const ctx = await getApiContext(req, body?.tenantId)
    if (ctx instanceof NextResponse) return ctx
    const demo = denyDemo(ctx); if (demo) return demo
    const data = parseBody(schema, body)
    if (data instanceof NextResponse) return data
    const t = ctx.tenantId, u = ctx.user.id
    switch (data.action) {
      case 'auto': return NextResponse.json(await runAutoMatch(t, data.bankAccountId, u))
      case 'match': return NextResponse.json(await matchLine(t, data.lineId, data.journalLineId, u))
      case 'unmatch': return NextResponse.json(await unmatchLine(t, data.lineId))
      case 'ignore': return NextResponse.json(await setIgnored(t, data.lineId, true))
      case 'restore': return NextResponse.json(await setIgnored(t, data.lineId, false))
      case 'settle': return NextResponse.json(await settleInvoiceFromLine(t, data.lineId, data.invoiceId, data.rsAmount ?? 0, u))
      case 'post': return NextResponse.json(await postEntryFromLine(t, data.lineId, data.accountNumber, u))
    }
  } catch (err) {
    return handleApiError(err, 'POST bank reconciliation')
  }
}
