/**
 * GET /api/accounting/fec?startDate=AAAA-MM-JJ&endDate=AAAA-MM-JJ[&periodId=][&journalId=][&includeDrafts=1][&format=json]
 * Fichier des écritures comptables (texte tabulé, 18 colonnes). format=json : contrôles seulement (sans contenu).
 */
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { parseDateParam } from '@/lib/ledger'
import { exportFec } from '@/services/fec-export'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams
    const ctx = await getApiContext(req, sp.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    let start = parseDateParam(sp.get('startDate') || sp.get('from'))
    let end = parseDateParam(sp.get('endDate') || sp.get('to'))
    const periodId = sp.get('periodId')
    if (periodId) {
      const p = await prisma.accountingPeriod.findFirst({ where: { id: periodId, tenantId: ctx.tenantId }, select: { startDate: true, endDate: true } })
      if (!p) return NextResponse.json({ error: 'Exercice introuvable' }, { status: 404 })
      start = start ?? p.startDate
      end = end ?? p.endDate
    }
    if (!start || !end) return NextResponse.json({ error: 'Période requise (date de début et de fin, ou exercice)' }, { status: 400 })
    const fec = await exportFec(ctx.tenantId, {
      start, end,
      journalId: sp.get('journalId') || null,
      includeDrafts: sp.get('includeDrafts') === '1',
    })
    if (sp.get('format') === 'json') {
      const { content: _content, ...summary } = fec
      return NextResponse.json(summary)
    }
    return new NextResponse(fec.content, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="${fec.fileName}"`,
        'Cache-Control': 'no-store',
        'X-Fec-Lines': String(fec.lineCount),
        'X-Fec-Balanced': fec.balanced ? '1' : '0',
      },
    })
  } catch (err) {
    return handleApiError(err, 'GET FEC export')
  }
}
