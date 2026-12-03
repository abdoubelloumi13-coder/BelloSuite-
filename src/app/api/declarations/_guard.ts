/** Accès aux déclarations : un des modules requis doit être souscrit. */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { loadTenantModuleState } from '@/lib/module-guard'
import type { ModuleKey } from '@/lib/module-access'

export async function declarationsContext(req: NextRequest, need: ModuleKey[], label: string) {
  const ctx = await getApiContext(req, new URL(req.url).searchParams.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const { enabled } = await loadTenantModuleState(ctx.tenantId)
  if (!need.some(m => enabled.includes(m))) return NextResponse.json({ error: `Module ${label} requis` }, { status: 403 })
  return { ctx, enabled }
}

export function fileResponse(content: string, filename: string) {
  return new NextResponse(content, {
    headers: {
      'Content-Type': 'text/plain; charset=us-ascii',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
