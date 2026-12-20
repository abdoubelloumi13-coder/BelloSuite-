'use client'

import { useMemo, useState } from 'react'
import { FileText, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSession } from '@/hooks/useSession'
import { apiErrorMessage } from '@/lib/zod-helpers'
import {
  ApiAlert, CompanyBlock, PageHeader, PrintButton, PrintStyles, useApi,
  inputCls, btnPrimary, type CompanyHeader,
} from '../components/hr-plus-ui'

interface Emp { id: string; employeeNumber: string; firstName: string; lastName: string; isActive?: boolean }
interface Doc {
  type: string; lang: 'fr' | 'ar'; dir: 'rtl' | 'ltr'; company: CompanyHeader | null; title: string; paragraphs: string[]
  table: { headers: string[]; rows: string[][]; footer?: string[] | null } | null
  closing: string; notes: string[]; warnings: string[]; signatures: string[]; doneAt: string
  employee: { id: string; employeeNumber: string; name: string }
}

const TYPES = ['work', 'salary', 'withholding', 'settlement'] as const
type DocType = (typeof TYPES)[number]
const MF: Record<'fr' | 'ar', string> = { fr: 'MF', ar: 'المعرّف الجبائي' }

export default function DocumentsRhPage() {
  const t = useTranslations('PayrollPlus.documents')
  const tc = useTranslations('PayrollPlus.common')
  const { tenantId } = useSession()
  const employees = useApi<Emp[]>(tenantId ? `/api/hr/employees?tenantId=${tenantId}` : null, tc('load_error'))
  const [showInactive, setShowInactive] = useState(false)
  const list = useMemo(() => (Array.isArray(employees.data) ? employees.data : []).filter(e => showInactive || e.isActive !== false), [employees.data, showInactive])

  const [form, setForm] = useState({
    employeeId: '', type: 'work' as DocType, lang: 'fr' as 'fr' | 'ar', year: String(new Date().getFullYear()), lastN: '3',
    exitDate: new Date().toISOString().slice(0, 10), indemnity: '', indemnityTaxable: false,
  })
  const [doc, setDoc] = useState<Doc | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [migration, setMigration] = useState(false)

  async function generate(e: React.FormEvent) {
    e.preventDefault()
    if (!tenantId) return
    if (!form.employeeId) { setError(t('employee_required')); setMigration(false); return }
    const qs = new URLSearchParams({ tenantId, employeeId: form.employeeId, type: form.type, lang: form.lang })
    if (form.type === 'withholding') qs.set('year', form.year)
    if (form.type === 'salary') qs.set('lastN', form.lastN)
    if (form.type === 'settlement') {
      qs.set('exitDate', form.exitDate)
      if (form.indemnity) qs.set('indemnity', form.indemnity)
      if (form.indemnityTaxable) qs.set('indemnityTaxable', '1')
    }
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/hr/documents?${qs}`)
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setDoc(null)
        setMigration(res.status === 503)
        setError(apiErrorMessage(data, t('error')))
      } else {
        setDoc(data as Doc)
      }
    } catch {
      setError(t('error'))
    } finally {
      setLoading(false)
    }
  }

  const years = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 5 + i)

  return (
    <div className="p-6 space-y-6">
      <PrintStyles />
      <PageHeader title={t('title')} subtitle={t('subtitle')} back="/hr">
        <PrintButton disabled={!doc} />
      </PageHeader>

      <form onSubmit={generate} className="bg-white rounded-xl border p-4 grid grid-cols-1 md:grid-cols-4 gap-3 print:hidden">
        <label className="text-sm space-y-1 md:col-span-2">
          <span className="block text-gray-600">{t('employee')}</span>
          <select value={form.employeeId} onChange={e => setForm({ ...form, employeeId: e.target.value })} className={inputCls}>
            <option value="">{t('choose_employee')}</option>
            {list.map(e => <option key={e.id} value={e.id}>{e.employeeNumber} — {e.lastName} {e.firstName}{e.isActive === false ? ` (${t('inactive')})` : ''}</option>)}
          </select>
          <span className="flex items-center gap-2 text-xs text-gray-500">
            <input id="doc-inactive" type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} className="accent-teal-600" />
            <label htmlFor="doc-inactive">{t('show_inactive')}</label>
          </span>
        </label>
        <label className="text-sm space-y-1">
          <span className="block text-gray-600">{t('type')}</span>
          <select value={form.type} onChange={e => setForm({ ...form, type: e.target.value as DocType })} className={inputCls}>
            {TYPES.map(k => <option key={k} value={k}>{t(`type_${k}`)}</option>)}
          </select>
        </label>
        <label className="text-sm space-y-1">
          <span className="block text-gray-600">{t('language')}</span>
          <select value={form.lang} onChange={e => setForm({ ...form, lang: e.target.value === 'ar' ? 'ar' : 'fr' })} className={inputCls}>
            <option value="fr">Français</option>
            <option value="ar">العربية</option>
          </select>
        </label>
        {form.type === 'withholding' && (
          <label className="text-sm space-y-1">
            <span className="block text-gray-600">{t('year')}</span>
            <select value={form.year} onChange={e => setForm({ ...form, year: e.target.value })} className={inputCls}>
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        )}
        {form.type === 'salary' && (
          <label className="text-sm space-y-1">
            <span className="block text-gray-600">{t('last_months')}</span>
            <input type="number" min={1} max={12} value={form.lastN} onChange={e => setForm({ ...form, lastN: e.target.value })} className={inputCls} />
          </label>
        )}
        {form.type === 'settlement' && (
          <>
            <label className="text-sm space-y-1">
              <span className="block text-gray-600">{t('exit_date')}</span>
              <input type="date" required value={form.exitDate} onChange={e => setForm({ ...form, exitDate: e.target.value })} className={inputCls} />
            </label>
            <label className="text-sm space-y-1">
              <span className="block text-gray-600">{t('indemnity')}</span>
              <input type="number" min={0} step="0.001" value={form.indemnity} onChange={e => setForm({ ...form, indemnity: e.target.value })} className={inputCls} />
            </label>
            <label className="flex items-center gap-2 text-sm pt-6">
              <input type="checkbox" checked={form.indemnityTaxable} onChange={e => setForm({ ...form, indemnityTaxable: e.target.checked })} className="w-4 h-4 accent-teal-600" />
              {t('indemnity_taxable')}
            </label>
          </>
        )}
        <div className="flex items-end md:col-start-4">
          <button type="submit" disabled={loading || !tenantId} className={`${btnPrimary} w-full`}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}{t('generate')}
          </button>
        </div>
        {form.type === 'settlement' && <p className="text-xs text-gray-500 md:col-span-4">{t('settlement_hint')}</p>}
      </form>

      <ApiAlert error={error} migrationRequired={migration} />
      {doc?.warnings?.length ? <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs print:hidden">{doc.warnings.join(' ')}</div> : null}

      {doc ? (
        <article id="hr-print" dir={doc.dir} lang={doc.lang} className="bg-white rounded-xl border p-10 max-w-3xl mx-auto text-start space-y-6 text-gray-900">
          <header className="border-b pb-4"><CompanyBlock company={doc.company} mfLabel={MF[doc.lang]} /></header>
          <h2 className="text-xl font-bold text-center">{doc.title}</h2>
          {doc.paragraphs.map((p, i) => <p key={i} className="leading-8 text-justify">{p}</p>)}
          {doc.table && (
            <table className="w-full text-sm border">
              <thead className="bg-gray-50">
                <tr>{doc.table.headers.map((h, i) => <th key={i} className={`border px-2 py-1.5 ${i === 0 ? 'text-start' : 'text-end'}`}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {doc.table.rows.map((r, i) => (
                  <tr key={i}>{r.map((c, j) => <td key={j} className={`border px-2 py-1.5 ${j === 0 ? 'text-start' : 'text-end tabular-nums'}`} dir={j === 0 ? undefined : 'ltr'}>{c}</td>)}</tr>
                ))}
              </tbody>
              {doc.table.footer && (
                <tfoot className="bg-gray-50 font-semibold">
                  <tr>{doc.table.footer.map((c, j) => <td key={j} className={`border px-2 py-1.5 ${j === 0 ? 'text-start' : 'text-end tabular-nums'}`} dir={j === 0 ? undefined : 'ltr'}>{c}</td>)}</tr>
                </tfoot>
              )}
            </table>
          )}
          {doc.notes.map((n, i) => <p key={i} className="text-xs text-gray-500">{n}</p>)}
          {doc.closing && <p className="leading-8">{doc.closing}</p>}
          <p className="text-end">{doc.doneAt}</p>
          <div className={`grid gap-8 pt-6 ${doc.signatures.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {doc.signatures.map((s, i) => (
              <div key={i} className={`text-sm ${doc.signatures.length > 1 && i === 0 ? 'text-start' : 'text-end'}`}>
                <p className="font-semibold">{s}</p>
                <div className="h-24" />
              </div>
            ))}
          </div>
        </article>
      ) : (
        !error && <div className="p-6 rounded-xl border border-dashed text-center text-sm text-gray-500 print:hidden">{t('empty')}</div>
      )}
    </div>
  )
}
