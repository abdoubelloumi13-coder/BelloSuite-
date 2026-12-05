'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/routing'
import { Sparkles, Send, BookOpenCheck, Mail, Copy, CheckCircle2, AlertTriangle, Settings2 } from 'lucide-react'
import { apiErrorMessage } from '@/lib/zod-helpers'
import { useSession } from '@/hooks/useSession'

type Tab = 'ask' | 'impute' | 'reminder'
interface Msg { role: 'user' | 'assistant'; content: string; provider?: string | null }
interface ImpLine { account: string; accountName: string; side: 'D' | 'C'; label?: string; amount?: number }
interface Imputation { lines: ImpLine[]; balanced: boolean | null; explanation?: string; confidence?: string; provider: string }
interface Reminder { subject: string | null; body: string; provider: string | null; total: number; invoices: Array<{ number: string; rest: number; daysLate: number }>; client: { name: string; email: string | null; phone: string | null } }

const box = 'p-5 rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40'
const input = 'w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm text-stone-900 dark:text-white focus:outline-none focus:border-teal-500'
const btn = 'inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold disabled:opacity-50'
const dt = (n: number) => n.toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })

async function post<T>(url: string, body: unknown, fallback: string): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json().catch(() => null)
  return res.ok ? { ok: true, data: json as T } : { ok: false, error: apiErrorMessage(json, fallback) }
}

export default function AssistantPage() {
  const t = useTranslations('Assistant')
  const { session } = useSession()
  const isAdmin = session?.role === 'ADMIN' || session?.role === 'SUPER_ADMIN'
  const [tab, setTab] = useState<Tab>('ask')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Questions
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [q, setQ] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs])
  const ask = async (question: string) => {
    if (!question.trim() || busy) return
    setBusy(true); setError(null)
    const history = msgs.slice(-6).map(m => ({ role: m.role, content: m.content.slice(0, 2000) }))
    setMsgs(m => [...m, { role: 'user', content: question }]); setQ('')
    const r = await post<{ answer: string; provider: string | null }>('/api/ai/assistant/ask', { question, history }, t('error'))
    if (r.ok) setMsgs(m => [...m, { role: 'assistant', content: r.data.answer, provider: r.data.provider }]); else setError(r.error)
    setBusy(false)
  }

  // Imputation
  const [imp, setImp] = useState({ description: '', amountTTC: '', vatRate: '19', counterpart: '' })
  const [impOut, setImpOut] = useState<Imputation | null>(null)
  const impute = async () => {
    setBusy(true); setError(null); setImpOut(null)
    const r = await post<Imputation>('/api/ai/assistant/impute', {
      description: imp.description, counterpart: imp.counterpart || undefined,
      amountTTC: imp.amountTTC ? Number(imp.amountTTC.replace(',', '.')) : undefined,
      vatRate: imp.vatRate !== '' ? Number(imp.vatRate) : undefined,
    }, t('error'))
    if (r.ok) setImpOut(r.data); else setError(r.error)
    setBusy(false)
  }

  // Relance
  const [clients, setClients] = useState<Array<{ id: string; name: string }>>([])
  const [rem, setRem] = useState({ clientId: '', tone: 'cordial', channel: 'email', lang: 'fr' })
  const [remOut, setRemOut] = useState<Reminder | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (tab !== 'reminder' || clients.length || !session?.tenantId) return
    fetch(`/api/commercial/clients?tenantId=${encodeURIComponent(session.tenantId)}&activeOnly=true`)
      .then(r => (r.ok ? r.json() : []))
      .then(d => setClients((Array.isArray(d) ? d : d?.data ?? []).map((c: { id: string; name: string }) => ({ id: c.id, name: c.name }))))
      .catch(() => setClients([]))
  }, [tab, clients.length, session?.tenantId])
  const draft = async () => {
    setBusy(true); setError(null); setRemOut(null); setCopied(false)
    const r = await post<Reminder>('/api/ai/assistant/reminder', rem, t('error'))
    if (r.ok) setRemOut(r.data); else setError(r.error)
    setBusy(false)
  }
  const fullText = remOut ? `${remOut.subject ? `${t('subject')} : ${remOut.subject}\n\n` : ''}${remOut.body}` : ''
  const mailto = remOut?.client.email ? `mailto:${remOut.client.email}?subject=${encodeURIComponent(remOut.subject ?? '')}&body=${encodeURIComponent(remOut.body)}` : null
  const wa = remOut?.client.phone && rem.channel === 'whatsapp' ? `https://wa.me/${remOut.client.phone.replace(/\D/g, '').replace(/^(?!216)(\d{8})$/, '216$1')}?text=${encodeURIComponent(remOut.body)}` : null

  const tabs: Array<{ key: Tab; icon: typeof Sparkles; show: boolean }> = [
    { key: 'ask', icon: Sparkles, show: isAdmin },
    { key: 'impute', icon: BookOpenCheck, show: true },
    { key: 'reminder', icon: Mail, show: true },
  ]
  useEffect(() => { if (session && !isAdmin && tab === 'ask') setTab('impute') }, [session, isAdmin, tab])

  return (
    <div className="p-4 sm:p-8 space-y-6 max-w-4xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-teal-500/10 rounded-2xl"><Sparkles className="w-6 h-6 text-teal-500" /></div>
          <div>
            <h1 className="text-3xl font-black text-stone-900 dark:text-white">{t('title')}</h1>
            <p className="text-stone-500 text-sm font-medium">{t('subtitle')}</p>
          </div>
        </div>
        {isAdmin && <Link href="/settings/ai" className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-teal-600"><Settings2 className="w-4 h-4" /> {t('providers')}</Link>}
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.filter(x => x.show).map(x => (
          <button key={x.key} onClick={() => { setTab(x.key); setError(null) }} className={`${btn} ${tab === x.key ? 'bg-teal-600 text-white' : 'bg-stone-100 dark:bg-zinc-800 text-stone-700 dark:text-zinc-300'}`}><x.icon className="w-4 h-4" /> {t(`tabs.${x.key}`)}</button>
        ))}
      </div>

      {error && <div role="alert" className="flex items-center gap-2 px-4 py-3 rounded-2xl text-sm font-bold bg-red-500/10 text-red-500 border border-red-500/20"><AlertTriangle className="w-4 h-4" /> {error}</div>}

      {tab === 'ask' && isAdmin && (
        <section className={`${box} space-y-4`}>
          {!msgs.length && (
            <div className="flex flex-wrap gap-2">
              {(['q1', 'q2', 'q3', 'q4'] as const).map(k => <button key={k} onClick={() => ask(t(`examples.${k}`))} className="px-3 py-1.5 rounded-full border border-stone-200 dark:border-zinc-700 text-sm text-stone-600 dark:text-zinc-300 hover:border-teal-400">{t(`examples.${k}`)}</button>)}
            </div>
          )}
          <div className="space-y-3 max-h-[55vh] overflow-y-auto">
            {msgs.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] px-4 py-2.5 rounded-2xl text-sm whitespace-pre-wrap ${m.role === 'user' ? 'bg-teal-600 text-white' : 'bg-stone-100 dark:bg-zinc-800 text-stone-800 dark:text-zinc-100'}`} dir="auto">
                  {m.content}
                  {m.role === 'assistant' && <p className="mt-1 text-[11px] opacity-60">{m.provider ? t('via', { provider: m.provider }) : t('no_ai')}</p>}
                </div>
              </div>
            ))}
            {busy && <div className="h-8 w-24 rounded-2xl bg-stone-100 dark:bg-zinc-800 animate-pulse" />}
            <div ref={end} />
          </div>
          <form onSubmit={e => { e.preventDefault(); void ask(q) }} className="flex gap-2">
            <input className={input} value={q} onChange={e => setQ(e.target.value)} placeholder={t('placeholder')} maxLength={1000} dir="auto" />
            <button type="submit" disabled={busy || q.trim().length < 3} className={`${btn} bg-teal-600 hover:bg-teal-500 text-white`} aria-label={t('send')}><Send className="w-4 h-4" /></button>
          </form>
          <p className="text-xs text-stone-500">{t('ask_note')}</p>
        </section>
      )}

      {tab === 'impute' && (
        <section className={`${box} space-y-4`}>
          <label className="block space-y-1 text-xs font-bold text-stone-500">{t('imp.description')}
            <textarea className={input} rows={2} value={imp.description} onChange={e => setImp({ ...imp, description: e.target.value })} placeholder={t('imp.placeholder')} maxLength={500} />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs font-bold text-stone-500">{t('imp.amount')}<input className={input} inputMode="decimal" value={imp.amountTTC} onChange={e => setImp({ ...imp, amountTTC: e.target.value })} /></label>
            <label className="space-y-1 text-xs font-bold text-stone-500">{t('imp.vat')}
              <select className={input} value={imp.vatRate} onChange={e => setImp({ ...imp, vatRate: e.target.value })}>
                {['19', '13', '7', '0', ''].map(v => <option key={v} value={v}>{v === '' ? t('imp.vat_unknown') : `${v} %`}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-bold text-stone-500">{t('imp.counterpart')}<input className={input} value={imp.counterpart} onChange={e => setImp({ ...imp, counterpart: e.target.value })} maxLength={120} /></label>
          </div>
          <button onClick={impute} disabled={busy || imp.description.trim().length < 3} className={`${btn} bg-teal-600 hover:bg-teal-500 text-white`}><BookOpenCheck className="w-4 h-4" /> {busy ? t('working') : t('imp.go')}</button>
          {impOut && (
            <div className="space-y-2">
              <table className="w-full text-sm">
                <thead><tr className="text-xs text-stone-500 text-start"><th className="text-start py-1">{t('imp.account')}</th><th className="text-start">{t('imp.label')}</th><th className="text-end">{t('imp.debit')}</th><th className="text-end">{t('imp.credit')}</th></tr></thead>
                <tbody>
                  {impOut.lines.map((l, i) => (
                    <tr key={i} className="border-t border-stone-100 dark:border-zinc-800 text-stone-800 dark:text-zinc-100">
                      <td className="py-1.5 font-mono">{l.account} <span className="font-sans text-xs text-stone-500">{l.accountName}</span></td>
                      <td>{l.label}</td>
                      <td className="text-end tabular-nums">{l.side === 'D' && l.amount !== undefined ? dt(l.amount) : ''}</td>
                      <td className="text-end tabular-nums">{l.side === 'C' && l.amount !== undefined ? dt(l.amount) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {impOut.explanation && <p className="text-sm text-stone-600 dark:text-zinc-300">{impOut.explanation}</p>}
              <p className="text-xs text-stone-500">
                {impOut.balanced === false && <span className="text-red-500 font-bold">{t('imp.unbalanced')} · </span>}
                {impOut.confidence && <>{t(`imp.conf_${impOut.confidence}` as 'imp.conf_high')} · </>}
                {t('via', { provider: impOut.provider })} · {t('imp.note')}
              </p>
            </div>
          )}
        </section>
      )}

      {tab === 'reminder' && (
        <section className={`${box} space-y-4`}>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <label className="space-y-1 text-xs font-bold text-stone-500 sm:col-span-2">{t('rem.client')}
              <select className={input} value={rem.clientId} onChange={e => setRem({ ...rem, clientId: e.target.value })}>
                <option value="">—</option>
                {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-bold text-stone-500">{t('rem.tone')}
              <select className={input} value={rem.tone} onChange={e => setRem({ ...rem, tone: e.target.value })}>
                {['cordial', 'firm', 'formal_notice'].map(v => <option key={v} value={v}>{t(`rem.tones.${v}` as 'rem.tones.cordial')}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-bold text-stone-500">{t('rem.channel')}
              <select className={input} value={rem.channel} onChange={e => setRem({ ...rem, channel: e.target.value })}>
                <option value="email">E-mail</option><option value="sms">SMS</option><option value="whatsapp">WhatsApp</option>
              </select>
            </label>
            <label className="space-y-1 text-xs font-bold text-stone-500">{t('rem.lang')}
              <select className={input} value={rem.lang} onChange={e => setRem({ ...rem, lang: e.target.value })}>
                <option value="fr">Français</option><option value="ar">العربية</option><option value="en">English</option>
              </select>
            </label>
          </div>
          <button onClick={draft} disabled={busy || !rem.clientId} className={`${btn} bg-teal-600 hover:bg-teal-500 text-white`}><Mail className="w-4 h-4" /> {busy ? t('working') : t('rem.go')}</button>
          {remOut && (
            <div className="space-y-3">
              <p className="text-sm text-stone-600 dark:text-zinc-300">{t('rem.summary', { count: remOut.invoices.length, total: dt(remOut.total) })}</p>
              {remOut.subject && <input className={input} value={remOut.subject} onChange={e => setRemOut({ ...remOut, subject: e.target.value })} dir="auto" />}
              <textarea className={input} rows={10} value={remOut.body} onChange={e => setRemOut({ ...remOut, body: e.target.value })} dir="auto" />
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={() => { void navigator.clipboard.writeText(fullText); setCopied(true) }} className={`${btn} bg-stone-100 dark:bg-zinc-800 text-stone-800 dark:text-white`}>{copied ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />} {t('rem.copy')}</button>
                {mailto && rem.channel === 'email' && <a href={mailto} className={`${btn} bg-teal-600 hover:bg-teal-500 text-white`}><Mail className="w-4 h-4" /> {t('rem.open_mail')}</a>}
                {wa && <a href={wa} target="_blank" rel="noreferrer" className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}>WhatsApp</a>}
                <span className="text-xs text-stone-500">{remOut.provider ? t('via', { provider: remOut.provider }) : t('no_ai')}</span>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
