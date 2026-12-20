import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { commercialApiError } from '@/lib/commercial/api-helpers'
import { EMPTY_PRICING } from '@/lib/commercial/price-list'
import { resolveClientPricing } from '@/services/price-lists'

// GET /api/commercial/pricing?clientId= — groupe et liste de prix applicables aux lignes d'un document
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const ctx = await requireTenant(req, searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const clientId = searchParams.get('clientId')
    if (!clientId) return NextResponse.json({ error: 'client requis', field: 'clientId' }, { status: 400 })
    try {
      return NextResponse.json(await resolveClientPricing(ctx.tenantId, clientId))
    } catch (err) {
      // Tables des listes de prix absentes (migration non jouée) : pas de tarification, saisie non bloquée
      const code = (err as { code?: string })?.code
      if (code === 'P2021' || code === 'P2022') return NextResponse.json({ ...EMPTY_PRICING, warning: 'DB_SCHEMA_DRIFT' })
      throw err
    }
  } catch (err) {
    return commercialApiError(err, 'GET client pricing')
  }
}
