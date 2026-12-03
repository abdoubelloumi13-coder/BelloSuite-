/** Calendrier fiscal : GET JSON (échéances à 120 jours et de l'année), ?format=ics pour un agenda. */
import { NextRequest, NextResponse } from 'next/server'
import { handleApiError } from '@/lib/errors'
import { deadlinesIcs } from '@/lib/declarations/calendar'
import { getFiscalCalendar } from '@/services/declarations'
import { declarationsContext } from '../_guard'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const g = await declarationsContext(req, ['accounting', 'commercial', 'hr'], 'Comptabilité, Commercial ou RH')
    if (g instanceof NextResponse) return g
    const cal = await getFiscalCalendar(g.ctx.tenantId, g.enabled)
    if (new URL(req.url).searchParams.get('format') === 'ics') {
      return new NextResponse(deadlinesIcs(cal.year, cal.company), { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="echeances-fiscales.ics"' } })
    }
    return NextResponse.json(cal)
  } catch (err) { return handleApiError(err, 'GET fiscal calendar') }
}
