/**
 * Comptes bancaires de l'entreprise (module Comptabilité).
 * GET : comptes actifs. POST : nouveau compte, rattaché à un compte comptable 53x (532 par défaut).
 */
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { denyDemo } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { getBankAccounts } from '@/services/bank'
import { ensureAccount } from '@/services/accounting'

const schema = z.object({
  label: z.string().trim().min(1, 'Libellé requis').max(100),
  bankName: z.string().trim().min(1, 'Banque requise').max(100),
  accountNumber: z.string().trim().min(1, 'Numéro de compte requis').max(40),
  rib: z.string().trim().max(40).optional().nullable(),
  ledgerAccount: z.string().trim().regex(/^53\d{0,8}$/, 'Compte comptable de banque (53…) attendu').default('532'),
})

export async function GET(req: NextRequest) {
  try {
    const ctx = await getApiContext(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await getBankAccounts(ctx.tenantId))
  } catch (err) {
    return handleApiError(err, 'GET accounting bank accounts')
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}))
    const ctx = await getApiContext(req, body?.tenantId)
    if (ctx instanceof NextResponse) return ctx
    const demo = denyDemo(ctx); if (demo) return demo
    const data = parseBody(schema, body)
    if (data instanceof NextResponse) return data
    const ledger = await ensureAccount(prisma, ctx.tenantId, data.ledgerAccount)
    const dup = await prisma.bankAccount.findFirst({ where: { tenantId: ctx.tenantId, accountNumber: data.accountNumber } })
    if (dup) return NextResponse.json({ error: 'Ce numéro de compte existe déjà', field: 'accountNumber' }, { status: 409 })
    const account = await prisma.bankAccount.create({
      data: { tenantId: ctx.tenantId, label: data.label, bankName: data.bankName, accountNumber: data.accountNumber, rib: data.rib || null, accountingAccountId: ledger.id },
      include: { accountingAccount: { select: { id: true, accountNumber: true, name: true } } },
    })
    return NextResponse.json(account, { status: 201 })
  } catch (err) {
    return handleApiError(err, 'POST accounting bank account')
  }
}
