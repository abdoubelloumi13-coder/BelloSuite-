'use client'

/** Bandeau affiché quand l'API répond 503 DB_SCHEMA_DRIFT (migration Commercial+ non exécutée). */
import { DatabaseZap } from 'lucide-react'
import { useCommercialPlus } from './useCommercialPlus'

export function SchemaDriftBanner({ migration, detail }: { migration?: string | null; detail?: string | null }) {
  const tp = useCommercialPlus()
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 dark:bg-amber-500/10 dark:border-amber-500/30 px-4 py-3">
      <DatabaseZap className="w-5 h-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
      <div className="text-sm text-amber-900 dark:text-amber-200 space-y-1">
        <p className="font-black">{tp('drift.title')}</p>
        <p>{tp('drift.body')}</p>
        <p className="font-mono text-xs break-all" dir="ltr">{migration || 'supabase/migrations/20261218120000_commercial_triodax_parity.sql'}</p>
        {detail && <p className="text-xs opacity-80">{detail}</p>}
      </div>
    </div>
  )
}
