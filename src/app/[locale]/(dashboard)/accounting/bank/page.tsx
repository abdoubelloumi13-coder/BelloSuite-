'use client'

import { useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Landmark, Upload, Wand2, Check, X, RotateCcw, FileText, Plus } from 'lucide-react'
import { apiErrorMessage } from '@/lib/zod-helpers'

interface BankAccount { id: string; label: string; bankName: string; accountNumber: string; accountingAccount?: { accountNumber: string } | null }
interface Candidate { id: string; date: string; amount: number; text: string; score: number }
interface InvoiceSugg { invoiceId: string; invoiceNumber: string; clientName: string; amount: number; rsAmount: number; score: number }
interface OpenLine { id: string; date: string; label: string; reference: string | null; amount: number; candidates: Candidate[]; invoices: InvoiceSugg[]; account: { account: string; reason: string } | null }
interface Workspace {
  bankAccount: { id: string; label: string; bankName: string; accountingAccount: string }
  lastStatement: { date: string; endBalance: number; filename: string | null } | null
  bookBalance: number
  open: OpenLine[]
  ignored: { id: string; date: string; label: string; amount: number }[]
  matched: { id: string; date: string; label: string; amount: number; entry: { entryNumber: string; description: string | null } | null }[]
}
interface Preview { count: number; debit: number; credit: number; from: string; to: string; skipped: number }

const card = 'bg-zinc-900/40 border border-zinc-800/50 rounded-2xl'
const input = 'bg-zinc-800 border border-zinc-700 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500'
const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold disabled:opacity-50'

export default function BankReconciliationPage() {
  const t = useTranslations('Accounting.bank')
  const locale = useLocale()
  const [accounts, setAccounts] = useState<BankAccount[]>([])
  const [accountId, setAccountId] = useState('')
  const [ws, setWs] = useState<Workspace | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [newAcc, setNewAcc] = useState({ label: '', bankName: '', accountNumber: '', rib: '', ledgerAccount: '532' })
  const [manualAccount, setManualAccount] = useState<Record<string, string>>({})

  const fmt = (v: number) => new Intl.NumberFormat(`${locale}-TN`, { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(v || 0)
  const fmtDate = (d: string) => new Date(d).toLocaleDateString(`${locale}-TN`)

  const loadAccounts = useCallback(async () => {
    const res = await fetch('/api/accounting/bank/accounts')
    const json = await res.json().catch(() => [])
    if (res.ok && Array.isArray(json)) {
      setAccounts(json)
      setAccountId(prev => prev || json[0]?.id || '')
      if (!json.length) setShowNew(true)
    }
  }, [])

  const loadWs = useCallback(async (id: string) => {
    if (!id) { setWs(null); return }
    const res = await fetch(`/api/accounting/bank/reconciliation?bankAccountId=${id}`)
    const json = await res.json().catch(() => null)
    if (res.ok) setWs(json); else setMsg({ kind: 'err', text: apiErrorMessage(json, t('load_error')) })
  }, [t])

  useEffect(() => { const id = setTimeout(() => { void loadAccounts() }, 0); return () => clearTimeout(id) }, [loadAccounts])
  useEffect(() => { const id = setTimeout(() => { void loadWs(accountId) }, 0); return () => clearTimeout(id) }, [loadWs, accountId])

  const act = async (key: string, body: Record<string, unknown>, ok?: (json: Record<string, unknown>) => string) => {
    setBusy(key); setMsg(null)
    try {
      const res = await fetch('/api/accounting/bank/reconciliation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => null)
      if (!res.ok) { setMsg({ kind: 'err', text: apiErrorMessage(json, t('action_error')) }); return }
      if (ok) setMsg({ kind: 'ok', text: ok(json) })
      await loadWs(accountId)
    } finally { setBusy('') }
  }

  const send = async (isPreview: boolean) => {
    if (!file || !accountId) return
    setBusy(isPreview ? 'preview' : 'import'); setMsg(null)
    try {
      const fd = new FormData()
      fd.append('file', file); fd.append('bankAccountId', accountId)
      if (isPreview) fd.append('preview', '1')
      const res = await fetch('/api/accounting/bank/statements', { method: 'POST', body: fd })
      const json = await res.json().catch(() => null)
      if (!res.ok) { setPreview(null); setMsg({ kind: 'err', text: apiErrorMessage(json, t('import_error')) }); return }
      if (isPreview) { setPreview(json); return }
      setPreview(null); setFile(null)
      setMsg({ kind: 'ok', text: t('imported', { imported: json.imported, duplicates: json.duplicates, auto: json.autoMatched }) })
      await loadWs(accountId)
    } finally { setBusy('') }
  }

  const createAccount = async () => {
    setBusy('new'); setMsg(null)
    try {
      const res = await fetch('/api/accounting/bank/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(newAcc) })
      const json = await res.json().catch(() => null)
      if (!res.ok) { setMsg({ kind: 'err', text: apiErrorMessage(json, t('action_error')) }); return }
      setShowNew(false); setNewAcc({ label: '', bankName: '', accountNumber: '', rib: '', ledgerAccount: '532' })
      setAccountId(json.id); await loadAccounts()
    } finally { setBusy('') }
  }

  const gap = ws?.lastStatement ? Math.round((ws.lastStatement.endBalance - ws.bookBalance) * 1000) / 1000 : null

  return (
    <div className="p-4 sm:p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-teal-500/10 rounded-2xl"><Landmark className="w-6 h-6 text-teal-400" /></div>
          <div>
            <h1 className="text-3xl font-black text-white">{t('title')}</h1>
            <p className="text-zinc-500 text-sm font-medium">{t('subtitle')}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {accounts.length > 0 && (
            <select value={accountId} onChange={e => setAccountId(e.target.value)} className={input} aria-label={t('account')}>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.label} · {a.bankName}</option>)}
            </select>
          )}
          <button onClick={() => setShowNew(v => !v)} className={`${btn} bg-zinc-800 hover:bg-zinc-700 text-white`}><Plus className="w-4 h-4" /> {t('new_account')}</button>
        </div>
      </div>

      {msg && <div role="alert" className={`px-4 py-3 rounded-2xl text-sm font-bold border ${msg.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-red-500/10 text-red-400 border-red-500/20'}`}>{msg.text}</div>}

      {showNew && (
        <div className={`${card} p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end`}>
          <input className={input} placeholder={t('label')} value={newAcc.label} onChange={e => setNewAcc({ ...newAcc, label: e.target.value })} />
          <input className={input} placeholder={t('bank_name')} value={newAcc.bankName} onChange={e => setNewAcc({ ...newAcc, bankName: e.target.value })} />
          <input className={input} placeholder={t('account_number')} value={newAcc.accountNumber} onChange={e => setNewAcc({ ...newAcc, accountNumber: e.target.value })} />
          <input className={input} placeholder="RIB" value={newAcc.rib} onChange={e => setNewAcc({ ...newAcc, rib: e.target.value })} />
          <input className={input} placeholder="532" value={newAcc.ledgerAccount} onChange={e => setNewAcc({ ...newAcc, ledgerAccount: e.target.value })} aria-label={t('ledger_account')} />
          <button onClick={createAccount} disabled={busy === 'new' || !newAcc.label || !newAcc.bankName || !newAcc.accountNumber} className={`${btn} justify-center py-2 bg-teal-600 hover:bg-teal-500 text-white`}>{t('create')}</button>
        </div>
      )}

      {accountId && (
        <div className={`${card} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center gap-3">
            <FileText className="w-5 h-5 text-zinc-400" />
            <span className="text-sm font-bold text-white">{t('import_title')}</span>
            <input type="file" accept=".csv,.txt,.xlsx,.xls,.ods" onChange={e => { setFile(e.target.files?.[0] ?? null); setPreview(null) }} className="text-sm text-zinc-300 file:me-3 file:rounded-xl file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-white" />
            <button onClick={() => send(true)} disabled={!file || !!busy} className={`${btn} bg-zinc-800 hover:bg-zinc-700 text-white`}>{t('preview')}</button>
            <button onClick={() => send(false)} disabled={!file || !!busy} className={`${btn} bg-teal-600 hover:bg-teal-500 text-white`}><Upload className="w-4 h-4" /> {busy === 'import' ? t('importing') : t('import')}</button>
          </div>
          <p className="text-xs text-zinc-500">{t('import_help')}</p>
          {preview && (
            <p className="text-sm text-zinc-300">{t('preview_result', { count: preview.count, from: fmtDate(preview.from), to: fmtDate(preview.to), credit: fmt(preview.credit), debit: fmt(preview.debit), skipped: preview.skipped })}</p>
          )}
        </div>
      )}

      {ws && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className={`${card} p-4`}><p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">{t('statement_balance')}</p><p className="text-xl font-black text-white">{ws.lastStatement ? fmt(ws.lastStatement.endBalance) : '—'}</p>{ws.lastStatement && <p className="text-xs text-zinc-500">{t('at', { date: fmtDate(ws.lastStatement.date) })}</p>}</div>
            <div className={`${card} p-4`}><p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">{t('book_balance', { account: ws.bankAccount.accountingAccount })}</p><p className="text-xl font-black text-white">{fmt(ws.bookBalance)}</p></div>
            <div className={`${card} p-4`}><p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">{t('gap')}</p><p className={`text-xl font-black ${gap && Math.abs(gap) > 0.001 ? 'text-amber-400' : 'text-emerald-400'}`}>{gap === null ? '—' : fmt(gap)}</p></div>
            <div className={`${card} p-4`}><p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">{t('to_reconcile')}</p><p className="text-xl font-black text-white">{ws.open.length}</p></div>
          </div>

          <div className={`${card} overflow-hidden`}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-zinc-800/50">
              <h2 className="text-lg font-black text-white">{t('open_title')}</h2>
              <button onClick={() => act('auto', { action: 'auto', bankAccountId: accountId }, j => t('auto_done', { count: Number(j.matched ?? 0) }))} disabled={!!busy || !ws.open.length} className={`${btn} bg-teal-600 hover:bg-teal-500 text-white`}><Wand2 className="w-4 h-4" /> {t('auto')}</button>
            </div>
            {!ws.open.length && <p className="px-4 py-8 text-center text-zinc-500 text-sm">{t('all_done')}</p>}
            <ul className="divide-y divide-zinc-800/50">
              {ws.open.map(l => (
                <li key={l.id} className="px-4 py-3 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-white font-bold break-words">{l.label}</p>
                      <p className="text-xs text-zinc-500">{fmtDate(l.date)}{l.reference ? ` · ${l.reference}` : ''}</p>
                    </div>
                    <span className={`font-mono font-black ${l.amount < 0 ? 'text-red-400' : 'text-emerald-400'}`}>{fmt(l.amount)}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {l.candidates.map(c => (
                      <button key={c.id} onClick={() => act(l.id, { action: 'match', lineId: l.id, journalLineId: c.id })} disabled={!!busy} className={`${btn} bg-teal-500/10 text-teal-300 border border-teal-500/20 hover:bg-teal-500/20`} title={c.text}>
                        <Check className="w-3.5 h-3.5" /> {t('match_entry', { date: fmtDate(c.date), text: c.text.slice(0, 60) })}
                      </button>
                    ))}
                    {l.invoices.map(s => (
                      <button key={s.invoiceId} onClick={() => act(l.id, { action: 'settle', lineId: l.id, invoiceId: s.invoiceId, rsAmount: s.rsAmount }, j => t('settled', { number: s.invoiceNumber, entry: String(j.entryNumber ?? '') }))} disabled={!!busy} className={`${btn} bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 hover:bg-emerald-500/20`}>
                        <Check className="w-3.5 h-3.5" /> {s.rsAmount > 0 ? t('settle_rs', { number: s.invoiceNumber, client: s.clientName, rs: fmt(s.rsAmount) }) : t('settle', { number: s.invoiceNumber, client: s.clientName })}
                      </button>
                    ))}
                    {l.account && (
                      <button onClick={() => act(l.id, { action: 'post', lineId: l.id, accountNumber: l.account!.account }, j => t('posted', { entry: String(j.entryNumber ?? '') }))} disabled={!!busy} className={`${btn} bg-amber-500/10 text-amber-300 border border-amber-500/20 hover:bg-amber-500/20`}>
                        <Check className="w-3.5 h-3.5" /> {t('post_as', { account: l.account.account, reason: l.account.reason })}
                      </button>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <input className={`${input} w-24 py-1 text-xs`} placeholder={t('account_ph')} value={manualAccount[l.id] ?? ''} onChange={e => setManualAccount({ ...manualAccount, [l.id]: e.target.value })} aria-label={t('manual_account')} />
                      <button onClick={() => act(l.id, { action: 'post', lineId: l.id, accountNumber: manualAccount[l.id] }, j => t('posted', { entry: String(j.entryNumber ?? '') }))} disabled={!!busy || !manualAccount[l.id]} className={`${btn} bg-zinc-800 hover:bg-zinc-700 text-white`}>{t('post')}</button>
                    </span>
                    <button onClick={() => act(l.id, { action: 'ignore', lineId: l.id })} disabled={!!busy} className={`${btn} text-zinc-400 hover:text-white`}><X className="w-3.5 h-3.5" /> {t('ignore')}</button>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {ws.matched.length > 0 && (
            <div className={`${card} overflow-x-auto`}>
              <h2 className="px-4 py-3 text-lg font-black text-white border-b border-zinc-800/50">{t('matched_title')}</h2>
              <table className="w-full min-w-[560px] text-sm">
                <tbody>
                  {ws.matched.map(m => (
                    <tr key={m.id} className="border-t border-zinc-800/30">
                      <td className="px-4 py-2 text-zinc-400 whitespace-nowrap">{fmtDate(m.date)}</td>
                      <td className="px-3 py-2 text-zinc-300">{m.label}</td>
                      <td className="px-3 py-2 text-zinc-500">{m.entry?.entryNumber ?? ''}</td>
                      <td className={`px-3 py-2 text-end font-mono ${m.amount < 0 ? 'text-red-400' : 'text-emerald-400'}`}>{fmt(m.amount)}</td>
                      <td className="px-4 py-2 text-end"><button onClick={() => act(m.id, { action: 'unmatch', lineId: m.id })} disabled={!!busy} className={`${btn} text-zinc-400 hover:text-white`}><RotateCcw className="w-3.5 h-3.5" /> {t('unmatch')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {ws.ignored.length > 0 && (
            <div className={`${card} overflow-x-auto`}>
              <h2 className="px-4 py-3 text-lg font-black text-white border-b border-zinc-800/50">{t('ignored_title')}</h2>
              <table className="w-full min-w-[480px] text-sm">
                <tbody>
                  {ws.ignored.map(m => (
                    <tr key={m.id} className="border-t border-zinc-800/30">
                      <td className="px-4 py-2 text-zinc-400 whitespace-nowrap">{fmtDate(m.date)}</td>
                      <td className="px-3 py-2 text-zinc-300">{m.label}</td>
                      <td className={`px-3 py-2 text-end font-mono ${m.amount < 0 ? 'text-red-400' : 'text-emerald-400'}`}>{fmt(m.amount)}</td>
                      <td className="px-4 py-2 text-end"><button onClick={() => act(m.id, { action: 'restore', lineId: m.id })} disabled={!!busy} className={`${btn} text-zinc-400 hover:text-white`}><RotateCcw className="w-3.5 h-3.5" /> {t('restore')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
