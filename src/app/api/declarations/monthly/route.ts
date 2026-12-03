/** GET ?month=&year= : montants de la déclaration mensuelle, rubrique par rubrique. */
import { NextRequest, NextResponse } from 'next/server'
import { handleApiError } from '@/lib/errors'
import { getMonthlyDeclaration } from '@/services/declarations'
import { declarationsContext } from '../_guard'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const g = await declarationsContext(req, ['accounting', 'commercial', 'hr'], 'Comptabilité, Commercial ou RH')
    if (g instanceof NextResponse) return g
    const sp = new URL(req.url).searchParams
    const month = Number(sp.get('month')), year = Number(sp.get('year'))
    if (!(month >= 1 && month <= 12) || !(year >= 2000 && year <= 2100)) return NextResponse.json({ error: 'Mois ou année invalide' }, { status: 400 })
    return NextResponse.json(await getMonthlyDeclaration(g.ctx.tenantId, month, year, g.enabled))
  } catch (err) { return handleApiError(err, 'GET monthly declaration') }
}
