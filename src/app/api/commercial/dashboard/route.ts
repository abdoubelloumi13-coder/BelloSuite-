import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { commercialApiError } from '@/lib/commercial/api-helpers'
import { getBillingDashboard } from '@/services/commercial-dashboard'

const int = (v: string | null, min: number, max: number) => {
  const n = v ? Number(v) : NaN
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

// GET /api/commercial/dashboard?year=&month= — bloc « À faire » + Top 5 clients (période optionnelle)
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const ctx = await requireTenant(req, searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const year = int(searchParams.get('year'), 2000, 2100)
    const month = year ? int(searchParams.get('month'), 1, 12) : null
    return NextResponse.json(await getBillingDashboard(ctx.tenantId, { year, month }))
  } catch (err) {
    return commercialApiError(err, 'GET commercial dashboard')
  }
}
