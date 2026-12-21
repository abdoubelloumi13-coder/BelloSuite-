'use client'

import { useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/routing'
import { CalendarClock, Download, FileText, AlertTriangle, CheckCircle2, Settings2, RefreshCw } from 'lucide-react'
import { apiErrorMessage } from '@/lib/zod-helpers'
import { useSession } from '@/hooks/useSession'

type Tab = 'calendar' | 'monthly' | 'cnss' | 'employer' | 'settings'
interface Issue { level: 'error' | 'warning'; message: string; who?: string }
interface Deadline { key: string; kind: string; date: string; legalDate: string; title: string; period: string; href: string; daysLeft?: number }
interface Profile { legalForm: 'PM' | 'PP'; teledeclaration: boolean; cnssEmployer: string; cnssCode: string; activity: string; tfpRate: number; foprolosRate: number; tclRate: number; payrollTaxes: boolean; reminders: boolean }

const card = 'bg-zinc-900/40 border border-zinc-800/50 rounded-2xl'
const input = 'bg-zinc-800 border border-zinc-700 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500'
const btn = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-bold disabled:opacity-50'

function Issues({ issues }: { issues: Issue[] }) {
  if (!issues?.length) return null
  return (
    <ul className="space-y-1">
      {issues.map((i, k) => (
        <li key={k} className={`flex items-start gap-2 text-sm font-medium ${i.level === 'error' ? 'text-red-400' : 'text-amber-400'}`}>
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {i.who ? `${i.who} : ` : ''}{i.message}
        </li>
      ))}
    </ul>
  )
}

export default function DeclarationsPage() {
  const t = useTranslations('Declarations')
  const locale = useLocale()
  const { session } = useSession()
  const isAdmin = session?.role === 'ADMIN' || session?.role === 'SUPER_ADMIN'
  const [tab, setTab] = useState<Tab>('calendar')
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('tab') as Tab | null
    if (q && ['monthly', 'cnss', 'employer', 'settings'].includes(q)) { const id = setTimeout(() => setTab(q), 0); return () => clearTimeout(id) }
  }, [])
  const now = new Date()
  const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const [month, setMonth] = useState(prevMonth.getMonth() + 1)
  const [mYear, setMYear] = useState(prevMonth.getFullYear())
  const lastQ = Math.floor(now.getMonth() / 3) || 4
  const [quarter, setQuarter] = useState(lastQ)
  const [qYear, setQYear] = useState(lastQ === 4 && now.getMonth() < 3 ? now.getFullYear() - 1 : now.getFullYear())
  const [eYear, setEYear] = useState(now.getFullYear() - 1)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [data, setData] = useState<any>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [fiscalOk, setFiscalOk] = useState(true)
  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const fmt = (v: number) => new Intl.NumberFormat(`${locale}-TN`, { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(v || 0)
  const fmtDate = (d: string | null) => (d ? new Date(d + 'T12:00:00').toLocaleDateString(`${locale}-TN`, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : '—')

  const url = useCallback((): string | null => {
    switch (tab) {
      case 'calendar': return '/api/declarations/calendar'
      case 'monthly': return `/api/declarations/monthly?month=${month}&year=${mYear}`
      case 'cnss': return `/api/declarations/cnss?quarter=${quarter}&year=${qYear}`
      case 'employer': return `/api/declarations/employer?year=${eYear}`
      default: return null
    }
  }, [tab, month, mYear, quarter, qYear, eYear])

  const load = useCallback(async () => {
    setMsg(null)
    const u = url()
    if (!u) {
      const res = await fetch('/api/declarations/profile')
      const json = await res.json().catch(() => null)
      if (res.ok) { setProfile(json.profile); setFiscalOk(json.fiscalIdValid) } else setMsg({ kind: 'err', text: apiErrorMessage(json, t('load_error')) })
      return
    }
    setLoading(true); setData(null)
    try {
      const res = await fetch(u)
      const json = await res.json().catch(() => null)
      if (res.ok) setData(json); else setMsg({ kind: 'err', text: apiErrorMessage(json, t('load_error')) })
    } finally { setLoading(false) }
  }, [url, t])

  useEffect(() => { const id = setTimeout(() => { void load() }, 0); return () => clearTimeout(id) }, [load])

  const saveProfile = async () => {
    if (!profile) return
    setLoading(true); setMsg(null)
    try {
      const res = await fetch('/api/declarations/profile', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile) })
      const json = await res.json().catch(() => null)
      if (res.ok) { setProfile(json.profile); setMsg({ kind: 'ok', text: t('saved') }) } else setMsg({ kind: 'err', text: apiErrorMessage(json, t('save_error')) })
    } finally { setLoading(false) }
  }

  const tabs: Array<[Tab, string]> = [['calendar', t('tabs.calendar')], ['monthly', t('tabs.monthly')], ['cnss', t('tabs.cnss')], ['employer', t('tabs.employer')], ['settings', t('tabs.settings')]]
  const kind = (k: string) => (t.has(`kind.${k}`) ? t(`kind.${k}`) : k)
  const years = [now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()]

  return (
    <div className="p-4 sm:p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex items-center gap-3">
        <div className="p-3 bg-teal-500/10 rounded-2xl"><CalendarClock className="w-6 h-6 text-teal-400" /></div>
        <div>
          <h1 className="text-3xl font-black text-white">{t('title')}</h1>
          <p className="text-zinc-500 text-sm font-medium">{t('subtitle')}</p>
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto no-scrollbar">
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-4 py-2 text-sm font-medium rounded-xl whitespace-nowrap border ${tab === k ? 'bg-teal-500/10 text-teal-400 border-teal-500/20' : 'text-zinc-400 hover:text-white border-transparent'}`}>{label}</button>
        ))}
      </div>

      {msg && <div role="alert" className={`px-4 py-3 rounded-2xl text-sm font-bold border ${msg.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-red-500/10 text-red-400 border-red-500/20'}`}>{msg.text}</div>}
      {loading && <RefreshCw className="w-5 h-5 text-zinc-500 animate-spin" />}

      {tab === 'calendar' && data?.upcoming && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-zinc-400">{t('calendar_help')}</p>
            <a href="/api/declarations/calendar?format=ics" className={`${btn} bg-zinc-800 hover:bg-zinc-700 text-white`}><Download className="w-4 h-4" /> {t('add_to_agenda')}</a>
          </div>
          <div className={`${card} divide-y divide-zinc-800/50`}>
            {(data.upcoming as Deadline[]).map(d => {
              const inner = (
                <>
                  <div>
                    <p className="text-sm font-bold text-white">{kind(d.kind)} · <span className="text-zinc-400 font-medium">{d.period}</span></p>
                    <p className="text-xs text-zinc-500">{fmtDate(d.date)}{d.date !== d.legalDate ? ` (${t('postponed')})` : ''}</p>
                  </div>
                  <span className={`px-3 py-1 rounded-xl text-xs font-bold ${(d.daysLeft ?? 99) <= 3 ? 'bg-red-500/10 text-red-400' : (d.daysLeft ?? 99) <= 10 ? 'bg-amber-500/10 text-amber-400' : 'bg-zinc-800 text-zinc-300'}`}>
                    {d.daysLeft === 0 ? t('today') : t('in_days', { count: d.daysLeft ?? 0 })}
                  </span>
                </>
              )
              const row = 'w-full flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-zinc-800/30 text-start'
              const local = d.href.match(/^\/declarations\?tab=(\w+)/)
              return local
                ? <button key={d.key} className={row} onClick={() => setTab(local[1] as Tab)}>{inner}</button>
                : <Link key={d.key} href={d.href} className={row}>{inner}</Link>
            })}
          </div>
          <p className="text-xs text-zinc-500">{t('calendar_note')}</p>
        </div>
      )}

      {tab === 'monthly' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select className={input} value={month} onChange={e => setMonth(Number(e.target.value))} aria-label={t('month')}>
              {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{new Date(2026, i, 1).toLocaleDateString(`${locale}-TN`, { month: 'long' })}</option>)}
            </select>
            <select className={input} value={mYear} onChange={e => setMYear(Number(e.target.value))} aria-label={t('year')}>{years.map(y => <option key={y}>{y}</option>)}</select>
            {data?.deadline && <span className="text-sm text-zinc-400">{t('deadline', { date: fmtDate(data.deadline) })}</span>}
          </div>
          {data?.lines && (
            <>
              <div className={`${card} overflow-x-auto`}>
                <table className="w-full min-w-[560px] text-sm">
                  <thead><tr className="bg-zinc-800/50 text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                    <th className="px-4 py-3 text-start">{t('rubric')}</th><th className="px-3 py-3 text-end">{t('base')}</th><th className="px-3 py-3 text-end">{t('rate')}</th><th className="px-4 py-3 text-end">{t('amount')}</th>
                  </tr></thead>
                  <tbody>
                    {data.lines.map((l: { key: string; label: string; base: number | null; rate: number | null; amount: number; note?: string }) => (
                      <tr key={l.key} className="border-t border-zinc-800/30">
                        <td className="px-4 py-2 text-zinc-200">{t.has(`rubrics.${l.key}`) ? t(`rubrics.${l.key}`) : l.label}{l.note && <span className="block text-xs text-zinc-500">{l.note}</span>}</td>
                        <td className="px-3 py-2 text-end font-mono text-zinc-400">{l.base !== null ? fmt(l.base) : ''}</td>
                        <td className="px-3 py-2 text-end font-mono text-zinc-400">{l.rate !== null ? `${l.rate} %` : ''}</td>
                        <td className="px-4 py-2 text-end font-mono font-bold text-white">{fmt(l.amount)}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-zinc-500 bg-zinc-800/60"><td colSpan={3} className="px-4 py-2 font-black text-white uppercase">{t('total_to_pay')}</td><td className="px-4 py-2 text-end font-mono font-black text-teal-300">{fmt(data.total)}</td></tr>
                  </tbody>
                </table>
              </div>
              {data.nil && <p className="text-sm text-amber-400 font-bold">{t('nil')}</p>}
              <div className="flex flex-wrap gap-2">
                {data.certificates > 0 && <Link href="/commercial/retenue-source?export=tej" className={`${btn} bg-teal-600 hover:bg-teal-500 text-white`}><FileText className="w-4 h-4" /> {t('tej_export', { count: data.certificates })}</Link>}
                <Link href="/accounting/tva" className={`${btn} bg-zinc-800 hover:bg-zinc-700 text-white`}>{t('vat_detail')}</Link>
                <button onClick={() => window.print()} className={`${btn} bg-zinc-800 hover:bg-zinc-700 text-white`}>{t('print')}</button>
              </div>
              <p className="text-xs text-zinc-500">{t('monthly_note')}</p>
            </>
          )}
        </div>
      )}

      {tab === 'cnss' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select className={input} value={quarter} onChange={e => setQuarter(Number(e.target.value))} aria-label={t('quarter')}>{[1, 2, 3, 4].map(q => <option key={q} value={q}>{t('quarter_n', { n: q })}</option>)}</select>
            <select className={input} value={qYear} onChange={e => setQYear(Number(e.target.value))} aria-label={t('year')}>{years.map(y => <option key={y}>{y}</option>)}</select>
            {data?.deadline && <span className="text-sm text-zinc-400">{t('deadline', { date: fmtDate(data.deadline) })}</span>}
          </div>
          {data?.totals && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[[t('insured'), String(data.totals.count)], [t('salaries'), fmt(data.totals.salaries)], [t('employee_share', { rate: data.totals.employeeRate }), fmt(data.totals.employeeShare)], [t('employer_share', { rate: data.totals.employerRate }), fmt(data.totals.employerShare)]].map(([k, v]) => (
                  <div key={k} className={`${card} p-4`}><p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">{k}</p><p className="text-xl font-black text-white">{v}</p></div>
                ))}
              </div>
              <Issues issues={data.issues} />
              <div className="flex flex-wrap items-center gap-3">
                <a href={`/api/declarations/cnss?quarter=${quarter}&year=${qYear}&download=1`} aria-disabled={!data.ready} className={`${btn} ${data.ready ? 'bg-teal-600 hover:bg-teal-500' : 'bg-zinc-700 pointer-events-none opacity-50'} text-white`}><Download className="w-4 h-4" /> {t('download_file', { name: data.filename })}</a>
                <span className="text-sm text-zinc-400">{t('to_pay', { amount: fmt((data.totals as { contributionsDue?: number }).contributionsDue ?? data.totals.contributions) })}</span>
                {(data.totals as { stateSupport?: number }).stateSupport ? <span className="text-sm text-teal-400">{t('state_support', { amount: fmt((data.totals as { stateSupport?: number }).stateSupport ?? 0) })}</span> : null}
              </div>
              {data.employees.length > 0 && (
                <div className={`${card} overflow-x-auto`}>
                  <table className="w-full min-w-[640px] text-sm">
                    <thead><tr className="bg-zinc-800/50 text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                      <th className="px-4 py-3 text-start">{t('employee')}</th><th className="px-3 py-3 text-start">{t('cnss_number')}</th><th className="px-3 py-3 text-end">M1</th><th className="px-3 py-3 text-end">M2</th><th className="px-3 py-3 text-end">M3</th><th className="px-4 py-3 text-end">{t('total')}</th>
                    </tr></thead>
                    <tbody>
                      {data.employees.map((e: { id: string; name: string; cnssNumber: string | null; months: number[]; total: number }) => (
                        <tr key={e.id} className="border-t border-zinc-800/30">
                          <td className="px-4 py-2 text-zinc-200">{e.name}</td><td className="px-3 py-2 text-zinc-400 font-mono">{e.cnssNumber || '—'}</td>
                          {e.months.map((m, i) => <td key={i} className="px-3 py-2 text-end font-mono text-zinc-400">{fmt(m)}</td>)}
                          <td className="px-4 py-2 text-end font-mono font-bold text-white">{fmt(e.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-xs text-zinc-500">{t('cnss_note')}</p>
            </>
          )}
        </div>
      )}

      {tab === 'employer' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select className={input} value={eYear} onChange={e => setEYear(Number(e.target.value))} aria-label={t('year')}>{years.map(y => <option key={y}>{y}</option>)}</select>
            {data?.deadline && <span className="text-sm text-zinc-400">{t('deadline', { date: fmtDate(data.deadline) })}</span>}
          </div>
          {data?.totals && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[[t('beneficiaries'), String(data.totals.count)], [t('taxable'), fmt(data.totals.taxable)], [t('irpp_withheld'), fmt(data.totals.irpp)], [t('css'), fmt(data.totals.css)]].map(([k, v]) => (
                  <div key={k} className={`${card} p-4`}><p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">{k}</p><p className="text-xl font-black text-white">{v}</p></div>
                ))}
              </div>
              <Issues issues={data.issues} />
              <div className="flex flex-wrap gap-2">
                <a href={`/api/declarations/employer?year=${eYear}&file=recap`} className={`${btn} ${data.ready ? 'bg-teal-600 hover:bg-teal-500' : 'bg-zinc-700 pointer-events-none opacity-50'} text-white`}><Download className="w-4 h-4" /> {data.filenames.recap}</a>
                <a href={`/api/declarations/employer?year=${eYear}&file=annex1`} className={`${btn} ${data.ready ? 'bg-teal-600 hover:bg-teal-500' : 'bg-zinc-700 pointer-events-none opacity-50'} text-white`}><Download className="w-4 h-4" /> {data.filenames.annex1}</a>
              </div>
              {data.employees.length > 0 && (
                <div className={`${card} overflow-x-auto`}>
                  <table className="w-full min-w-[640px] text-sm">
                    <thead><tr className="bg-zinc-800/50 text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                      <th className="px-4 py-3 text-start">{t('employee')}</th><th className="px-3 py-3 text-start">{t('period')}</th><th className="px-3 py-3 text-end">{t('taxable')}</th><th className="px-3 py-3 text-end">IRPP</th><th className="px-3 py-3 text-end">CSS</th><th className="px-4 py-3 text-end">{t('net')}</th>
                    </tr></thead>
                    <tbody>
                      {data.employees.map((e: { id: string; name: string; start: string; end: string; taxable: number; irpp: number; css: number; net: number }) => (
                        <tr key={e.id} className="border-t border-zinc-800/30">
                          <td className="px-4 py-2 text-zinc-200">{e.name}</td>
                          <td className="px-3 py-2 text-zinc-400 whitespace-nowrap">{new Date(e.start + 'T12:00:00').toLocaleDateString(`${locale}-TN`)} – {new Date(e.end + 'T12:00:00').toLocaleDateString(`${locale}-TN`)}</td>
                          <td className="px-3 py-2 text-end font-mono text-zinc-400">{fmt(e.taxable)}</td><td className="px-3 py-2 text-end font-mono text-zinc-400">{fmt(e.irpp)}</td>
                          <td className="px-3 py-2 text-end font-mono text-zinc-400">{fmt(e.css)}</td><td className="px-4 py-2 text-end font-mono font-bold text-white">{fmt(e.net)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-xs text-zinc-500">{t('employer_note')}</p>
            </>
          )}
        </div>
      )}

      {tab === 'settings' && profile && (
        <div className={`${card} p-4 space-y-4 max-w-2xl`}>
          {!fiscalOk && <p className="flex items-center gap-2 text-sm font-bold text-amber-400"><AlertTriangle className="w-4 h-4" /> {t('fiscal_id_missing')}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-sm text-zinc-300">{t('legal_form')}
              <select className={`${input} w-full`} value={profile.legalForm} onChange={e => setProfile({ ...profile, legalForm: e.target.value as 'PM' | 'PP' })} disabled={!isAdmin}>
                <option value="PM">{t('pm')}</option><option value="PP">{t('pp')}</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-zinc-300 pt-6"><input type="checkbox" checked={profile.teledeclaration} onChange={e => setProfile({ ...profile, teledeclaration: e.target.checked })} disabled={!isAdmin} /> {t('teledeclaration')}</label>
            <label className="space-y-1 text-sm text-zinc-300">{t('cnss_employer')}
              <input className={`${input} w-full`} value={profile.cnssEmployer} onChange={e => setProfile({ ...profile, cnssEmployer: e.target.value.replace(/\D/g, '').slice(0, 10) })} placeholder="0012345672" disabled={!isAdmin} />
            </label>
            <label className="space-y-1 text-sm text-zinc-300">{t('cnss_code')}
              <input className={`${input} w-full`} value={profile.cnssCode} onChange={e => setProfile({ ...profile, cnssCode: e.target.value.replace(/\D/g, '').slice(0, 4) })} disabled={!isAdmin} />
            </label>
            <label className="space-y-1 text-sm text-zinc-300 sm:col-span-2">{t('activity')}
              <input className={`${input} w-full`} value={profile.activity} maxLength={40} onChange={e => setProfile({ ...profile, activity: e.target.value })} disabled={!isAdmin} />
            </label>
            <label className="flex items-center gap-2 text-sm text-zinc-300"><input type="checkbox" checked={profile.payrollTaxes} onChange={e => setProfile({ ...profile, payrollTaxes: e.target.checked })} disabled={!isAdmin} /> {t('payroll_taxes')}</label>
            <div />
            {(['tfpRate', 'foprolosRate', 'tclRate'] as const).map(k => (
              <label key={k} className="space-y-1 text-sm text-zinc-300">{t(k)}
                <input type="number" step="0.01" min={0} max={10} className={`${input} w-full`} value={profile[k]} onChange={e => setProfile({ ...profile, [k]: Number(e.target.value) })} disabled={!isAdmin} />
              </label>
            ))}
            <label className="flex items-center gap-2 text-sm text-zinc-300 sm:col-span-2"><input type="checkbox" checked={profile.reminders} onChange={e => setProfile({ ...profile, reminders: e.target.checked })} disabled={!isAdmin} /> {t('reminders')}</label>
          </div>
          {isAdmin && <button onClick={saveProfile} disabled={loading} className={`${btn} bg-teal-600 hover:bg-teal-500 text-white`}><CheckCircle2 className="w-4 h-4" /> {t('save')}</button>}
          <p className="text-xs text-zinc-500 flex items-center gap-1"><Settings2 className="w-3.5 h-3.5" /> {t('settings_note')}</p>
        </div>
      )}
    </div>
  )
}
