/** GET ?year= : déclaration de l'employeur (salaires) ; &file=recap|annex1 : fichier au format DGI. */
import { NextRequest, NextResponse } from 'next/server'
import { handleApiError } from '@/lib/errors'
import { getEmployerDeclaration } from '@/services/declarations'
import { declarationsContext, fileResponse } from '../_guard'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const g = await declarationsContext(req, ['hr'], 'RH & Paie')
    if (g instanceof NextResponse) return g
    const sp = new URL(req.url).searchParams
    const year = Number(sp.get('year'))
    if (!(year >= 2000 && year <= 2100)) return NextResponse.json({ error: 'Année invalide' }, { status: 400 })
    const d = await getEmployerDeclaration(g.ctx.tenantId, year)
    const file = sp.get('file')
    if (file === 'recap' || file === 'annex1') {
      const content = file === 'recap' ? d.recap : d.annex1
      if (!content) return NextResponse.json({ error: d.issues.find(i => i.level === 'error')?.message ?? 'Rien à déclarer', issues: d.issues }, { status: 422 })
      return fileResponse(content, file === 'recap' ? d.filenames.recap : d.filenames.annex1)
    }
    const { recap: _r, annex1: _a, ...rest } = d
    return NextResponse.json({ ...rest, ready: !!d.recap })
  } catch (err) { return handleApiError(err, 'GET employer declaration') }
}
