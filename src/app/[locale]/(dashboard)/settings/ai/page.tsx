'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/routing'
import { Bot, Plus, Trash2, ArrowUp, ArrowDown, PlugZap, CheckCircle2, AlertTriangle, ArrowLeft, ExternalLink } from 'lucide-react'
import { apiErrorMessage } from '@/lib/zod-helpers'
import { useSession } from '@/hooks/useSession'
import type { LlmPreset } from '@/lib/llm/presets'

interface Row { id?: string; preset: string; label: string; baseUrl: string; model: string; key: string; hasKey?: boolean; vision: boolean; enabled: boolean }
interface View { usePlatform: boolean; priority: 'platform' | 'tenant'; providers: Row[]; platform: Array<{ name: string; kind: string; model: string }>; presets: LlmPreset[] }
type TestResult = { ok: boolean; ms?: number; error?: string; models?: string[] | null }

const box = 'p-5 rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40'
const input = 'w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm text-stone-900 dark:text-white focus:outline-none focus:border-teal-500 disabled:opacity-60'
const btn = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-bold disabled:opacity-50'

export default function AiSettingsPage() {
  const t = useTranslations('AiSettings')
  const { session } = useSession()
  const isAdmin = session?.role === 'ADMIN' || session?.role === 'SUPER_ADMIN'
  const [view, setView] = useState<View | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [usePlatform, setUsePlatform] = useState(true)
  const [priority, setPriority] = useState<'platform' | 'tenant'>('platform')
  const [tests, setTests] = useState<Record<number, TestResult | 'pending'>>({})
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  const apply = (v: View) => { setView(v); setRows(v.providers.map(p => ({ ...p }))); setUsePlatform(v.usePlatform); setPriority(v.priority); setTests({}) }

  const load = useCallback(async () => {
    const res = await fetch('/api/settings/ai')
    const json = await res.json().catch(() => null)
    if (res.ok) apply(json); else setMsg({ kind: 'err', text: apiErrorMessage(json, t('load_error')) })
  }, [t])
  useEffect(() => { const id = setTimeout(() => { void load() }, 0); return () => clearTimeout(id) }, [load])

  const preset = (id: string) => view?.presets.find(p => p.id === id)
  const update = (i: number, patch: Partial<Row>) => setRows(rs => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const add = (id: string) => {
    const p = preset(id); if (!p) return
    setRows(rs => [...rs, { preset: p.id, label: p.label, baseUrl: p.baseUrl, model: p.model, key: '', vision: p.vision, enabled: true }])
  }
  const move = (i: number, d: -1 | 1) => setRows(rs => { const n = [...rs]; const j = i + d; if (j < 0 || j >= n.length) return rs; [n[i], n[j]] = [n[j], n[i]]; return n })

  const test = async (i: number) => {
    setTests(s => ({ ...s, [i]: 'pending' }))
    const r = rows[i]
    const res = await fetch('/api/settings/ai/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) })
    const json = await res.json().catch(() => null)
    setTests(s => ({ ...s, [i]: res.ok ? json : { ok: false, error: apiErrorMessage(json, t('test_error')) } }))
  }

  const save = async () => {
    setSaving(true); setMsg(null)
    try {
      const res = await fetch('/api/settings/ai', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usePlatform, priority, providers: rows }) })
      const json = await res.json().catch(() => null)
      if (res.ok) { apply(json); setMsg({ kind: 'ok', text: t('saved') }) } else setMsg({ kind: 'err', text: apiErrorMessage(json, t('save_error')) })
    } finally { setSaving(false) }
  }

  return (
    <div className="p-4 sm:p-8 space-y-6 max-w-4xl mx-auto">
      <Link href="/settings" className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-teal-600"><ArrowLeft className="w-4 h-4 rtl:rotate-180" /> {t('back')}</Link>
      <div className="flex items-center gap-3">
        <div className="p-3 bg-teal-500/10 rounded-2xl"><Bot className="w-6 h-6 text-teal-500" /></div>
        <div>
          <h1 className="text-3xl font-black text-stone-900 dark:text-white">{t('title')}</h1>
          <p className="text-stone-500 text-sm font-medium">{t('subtitle')}</p>
        </div>
      </div>

      {msg && <div role="alert" className={`px-4 py-3 rounded-2xl text-sm font-bold border ${msg.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' : 'bg-red-500/10 text-red-500 border-red-500/20'}`}>{msg.text}</div>}

      {view && (
        <>
          <section className={`${box} space-y-3`}>
            <h2 className="font-black text-stone-900 dark:text-white">{t('platform_title')}</h2>
            <p className="text-sm text-stone-500">{view.platform.length ? t('platform_list', { list: view.platform.map(p => `${p.name} (${p.model})`).join(', ') }) : t('platform_none')}</p>
            <label className="flex items-center gap-2 text-sm text-stone-700 dark:text-zinc-300"><input type="checkbox" checked={usePlatform} onChange={e => setUsePlatform(e.target.checked)} disabled={!isAdmin} /> {t('use_platform')}</label>
            <div className="flex flex-wrap gap-4 text-sm text-stone-700 dark:text-zinc-300">
              <label className="flex items-center gap-2"><input type="radio" name="prio" checked={priority === 'platform'} onChange={() => setPriority('platform')} disabled={!isAdmin || !usePlatform} /> {t('priority_platform')}</label>
              <label className="flex items-center gap-2"><input type="radio" name="prio" checked={priority === 'tenant'} onChange={() => setPriority('tenant')} disabled={!isAdmin || !usePlatform} /> {t('priority_tenant')}</label>
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="font-black text-stone-900 dark:text-white">{t('yours_title')}</h2>
            {!rows.length && <p className="text-sm text-stone-500">{t('yours_none')}</p>}
            {rows.map((r, i) => {
              const p = preset(r.preset)
              const res = tests[i]
              return (
                <div key={r.id ?? `new-${i}`} className={`${box} space-y-3`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black text-stone-400">#{i + 1}</span>
                      <input className={`${input} w-56`} value={r.label} onChange={e => update(i, { label: e.target.value })} disabled={!isAdmin} aria-label={t('label')} />
                      <span className="text-xs text-stone-500">{p?.label}</span>
                    </div>
                    {isAdmin && (
                      <div className="flex items-center gap-1">
                        <button className={`${btn} text-stone-500 hover:text-teal-600`} onClick={() => move(i, -1)} aria-label={t('up')}><ArrowUp className="w-4 h-4" /></button>
                        <button className={`${btn} text-stone-500 hover:text-teal-600`} onClick={() => move(i, 1)} aria-label={t('down')}><ArrowDown className="w-4 h-4" /></button>
                        <button className={`${btn} text-red-500 hover:bg-red-500/10`} onClick={() => setRows(rs => rs.filter((_, k) => k !== i))} aria-label={t('remove')}><Trash2 className="w-4 h-4" /></button>
                      </div>
                    )}
                  </div>
                  {p?.note && <p className="text-xs text-stone-500">{p.note} {p.keyUrl && <a href={p.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-teal-600 hover:underline">{t('get_key')} <ExternalLink className="w-3 h-3" /></a>}</p>}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1 text-xs font-bold text-stone-500 sm:col-span-2">{t('base_url')}
                      <input className={input} value={r.baseUrl} onChange={e => update(i, { baseUrl: e.target.value })} disabled={!isAdmin} dir="ltr" />
                    </label>
                    <label className="space-y-1 text-xs font-bold text-stone-500">{t('api_key')}{p?.needsKey ? '' : ` (${t('optional')})`}
                      <input type="password" autoComplete="off" className={input} value={r.key} placeholder={r.hasKey ? t('key_saved') : ''} onChange={e => update(i, { key: e.target.value })} disabled={!isAdmin} dir="ltr" />
                    </label>
                    <label className="space-y-1 text-xs font-bold text-stone-500">{t('model')}
                      <input className={input} list={`models-${i}`} value={r.model} onChange={e => update(i, { model: e.target.value })} disabled={!isAdmin} dir="ltr" />
                      {res && res !== 'pending' && res.models && <datalist id={`models-${i}`}>{res.models.slice(0, 300).map(m => <option key={m} value={m} />)}</datalist>}
                    </label>
                    <label className="flex items-center gap-2 text-sm text-stone-700 dark:text-zinc-300"><input type="checkbox" checked={r.enabled} onChange={e => update(i, { enabled: e.target.checked })} disabled={!isAdmin} /> {t('enabled')}</label>
                    <label className="flex items-center gap-2 text-sm text-stone-700 dark:text-zinc-300"><input type="checkbox" checked={r.vision} onChange={e => update(i, { vision: e.target.checked })} disabled={!isAdmin} /> {t('vision')}</label>
                  </div>
                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-3">
                      <button className={`${btn} bg-stone-100 dark:bg-zinc-800 hover:bg-stone-200 dark:hover:bg-zinc-700 text-stone-800 dark:text-white`} onClick={() => test(i)} disabled={res === 'pending'}><PlugZap className="w-4 h-4" /> {res === 'pending' ? t('testing') : t('test')}</button>
                      {res && res !== 'pending' && (res.ok
                        ? <span className="flex items-center gap-1 text-sm font-bold text-emerald-600"><CheckCircle2 className="w-4 h-4" /> {t('test_ok', { ms: res.ms ?? 0 })}{res.models?.length ? ` · ${t('models_found', { count: res.models.length })}` : ''}</span>
                        : <span className="flex items-center gap-1 text-sm font-bold text-red-500"><AlertTriangle className="w-4 h-4" /> {res.error}</span>)}
                    </div>
                  )}
                </div>
              )
            })}
          </section>

          {isAdmin && (
            <div className={`${box} space-y-3`}>
              <p className="text-sm font-bold text-stone-700 dark:text-zinc-300">{t('add')}</p>
              <div className="flex flex-wrap gap-2">
                {view.presets.map(p => (
                  <button key={p.id} onClick={() => add(p.id)} disabled={rows.length >= 8} className={`${btn} border border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-200 hover:border-teal-400`}><Plus className="w-4 h-4" /> {p.label}</button>
                ))}
              </div>
              <p className="text-xs text-stone-500">{t('local_note')}</p>
            </div>
          )}

          {isAdmin && <button onClick={save} disabled={saving} className={`${btn} bg-teal-600 hover:bg-teal-500 text-white`}><CheckCircle2 className="w-4 h-4" /> {saving ? t('saving') : t('save')}</button>}
          <p className="text-xs text-stone-500">{t('privacy_note')}</p>
        </>
      )}
    </div>
  )
}
