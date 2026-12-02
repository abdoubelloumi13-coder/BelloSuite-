/**
 * POST /api/accounting/bank/statements — import d'un relevé (multipart : bankAccountId, file CSV ou Excel).
 * Avec preview=1 : lecture seule, renvoie les opérations lues sans rien enregistrer.
 * Après import, rapprochement automatique des opérations sans ambiguïté.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { denyDemo } from '@/lib/rbac'
import { parseStatementFile } from '@/lib/bank-statement-file'
import { importStatement } from '@/services/bank-reconciliation'

export const runtime = 'nodejs'
const MAX_BYTES = 5 * 1024 * 1024

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData()
    const ctx = await getApiContext(req, (form.get('tenantId') as string) || null)
    if (ctx instanceof NextResponse) return ctx
    const preview = form.get('preview') === '1'
    if (!preview) { const demo = denyDemo(ctx); if (demo) return demo }
    const bankAccountId = String(form.get('bankAccountId') ?? '')
    const file = form.get('file')
    if (!(file instanceof File)) return NextResponse.json({ error: 'Fichier requis', field: 'file' }, { status: 400 })
    if (file.size > MAX_BYTES) return NextResponse.json({ error: 'Fichier trop volumineux (5 Mo au plus)', field: 'file' }, { status: 400 })
    if (/\.pdf$/i.test(file.name)) {
      return NextResponse.json({ error: 'Le PDF n\u2019est pas encore pris en charge : exportez le relevé en CSV ou Excel depuis votre banque en ligne.', field: 'file' }, { status: 400 })
    }
    const parsed = parseStatementFile(file.name, Buffer.from(await file.arrayBuffer()))
    if (!parsed.lines.length) return NextResponse.json({ error: parsed.errors[0] ?? 'Aucune opération lue', field: 'file' }, { status: 400 })
    const totals = {
      count: parsed.lines.length,
      debit: Math.round(parsed.lines.reduce((s, l) => s + l.debit, 0) * 1000) / 1000,
      credit: Math.round(parsed.lines.reduce((s, l) => s + l.credit, 0) * 1000) / 1000,
      from: parsed.lines.reduce((m, l) => (l.date < m ? l.date : m), parsed.lines[0].date),
      to: parsed.lines.reduce((m, l) => (l.date > m ? l.date : m), parsed.lines[0].date),
      skipped: parsed.skipped,
    }
    if (preview) return NextResponse.json({ ...totals, sample: parsed.lines.slice(0, 10) })
    if (!bankAccountId) return NextResponse.json({ error: 'Compte bancaire requis', field: 'bankAccountId' }, { status: 400 })
    const result = await importStatement(ctx.tenantId, bankAccountId, parsed.lines, file.name.slice(0, 200), ctx.user.id)
    return NextResponse.json({ ...totals, ...result }, { status: 201 })
  } catch (err) {
    return handleApiError(err, 'POST bank statement import')
  }
}
