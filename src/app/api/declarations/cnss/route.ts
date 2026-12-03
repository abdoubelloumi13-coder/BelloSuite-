/** GET ?quarter=&year= : déclaration trimestrielle CNSS ; &download=1 : fichier de télédéclaration. */
import { NextRequest, NextResponse } from 'next/server'
import { handleApiError } from '@/lib/errors'
import { getCnssDeclaration } from '@/services/declarations'
import { declarationsContext, fileResponse } from '../_guard'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const g = await declarationsContext(req, ['hr'], 'RH & Paie')
    if (g instanceof NextResponse) return g
    const sp = new URL(req.url).searchParams
    const quarter = Number(sp.get('quarter')), year = Number(sp.get('year'))
    if (![1, 2, 3, 4].includes(quarter) || !(year >= 2000 && year <= 2100)) return NextResponse.json({ error: 'Trimestre ou année invalide' }, { status: 400 })
    const d = await getCnssDeclaration(g.ctx.tenantId, quarter as 1 | 2 | 3 | 4, year)
    if (sp.get('download') === '1') {
      if (!d.content) return NextResponse.json({ error: d.issues.find(i => i.level === 'error')?.message ?? 'Rien à déclarer', issues: d.issues }, { status: 422 })
      return fileResponse(d.content, d.filename)
    }
    const { content: _c, ...rest } = d
    return NextResponse.json({ ...rest, ready: !!d.content })
  } catch (err) { return handleApiError(err, 'GET CNSS declaration') }
}
