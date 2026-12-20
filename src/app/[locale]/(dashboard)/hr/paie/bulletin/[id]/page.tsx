'use client'

import { useState } from 'react'
import { useParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSession } from '@/hooks/useSession'
import { ApiAlert, CompanyBlock, PageHeader, PrintButton, PrintStyles, useApi, type CompanyHeader } from '../../../components/hr-plus-ui'

interface PrintRow { key: string; label: string; amount: number; base?: string | null; note?: string | null }
interface PrintData {
  id: string; lang: 'fr' | 'ar'; dir: 'rtl' | 'ltr'; labels: Record<string, string>; company: CompanyHeader | null
  reference: string; period: string; statut: string
  employee: { employeeNumber: string; name: string; cin: string | null; cnssNumber: string | null; department: string | null; position: string | null; hireDate: string; paymentMode: string; bank: string | null; rib: string | null }
  joursTravailles: number
  earnings: PrintRow[]; deductions: PrintRow[]
  totals: { gross: number; taxable: number; net: number; employerCnss: number; employerCost: number }
}

/** Montant 3 décimales, chiffres latins dans les deux langues (usage des bulletins tunisiens). */
const money = (v: number) => {
  const [i, d] = Math.abs(v).toFixed(3).split('.')
  return `${v < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},${d}`
}

function Info({ label, value }: { label?: string; value?: string | number | null }) {
  return <div><span className="text-gray-500">{label} : </span><span className="font-medium">{value || '—'}</span></div>
}

export default function BulletinPage() {
  const t = useTranslations('PayrollPlus.bulletin')
  const params = useParams<{ id: string }>()
  const id = typeof params?.id === 'string' ? params.id : ''
  const { tenantId } = useSession()
  const [lang, setLang] = useState<'' | 'fr' | 'ar'>('')
  const url = tenantId && id ? `/api/hr/payslips/${encodeURIComponent(id)}/print?tenantId=${tenantId}${lang ? `&lang=${lang}` : ''}` : null
  const api = useApi<PrintData>(url, t('load_error'))
  const d = api.data
  const L = d?.labels ?? {}
  const cur = d?.lang ?? 'fr'

  return (
    <div className="p-6 space-y-6">
      <PrintStyles />
      <PageHeader title={t('title')} subtitle={d ? `${d.employee.name} — ${d.period}` : undefined}>
        <div className="flex rounded-lg border overflow-hidden text-sm" role="group" aria-label={t('language')}>
          {(['fr', 'ar'] as const).map(l => (
            <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={cur === l} className={`px-3 py-2 ${cur === l ? 'bg-teal-600 text-white' : 'bg-white hover:bg-gray-50'}`}>
              {l === 'fr' ? 'Français' : 'العربية'}
            </button>
          ))}
        </div>
        <PrintButton disabled={!d} />
      </PageHeader>

      <ApiAlert error={api.error} migrationRequired={api.migrationRequired} />
      {api.loading && !d && <div className="p-10 text-center"><Loader2 className="w-6 h-6 animate-spin text-teal-600 inline" /></div>}

      {d && (
        <article id="hr-print" dir={d.dir} lang={d.lang} className="bg-white rounded-xl border p-8 max-w-3xl mx-auto text-start text-gray-900 space-y-5 text-sm">
          <header className="flex flex-wrap justify-between gap-4 border-b pb-4">
            <CompanyBlock company={d.company} mfLabel={L.mf} />
            <div className="text-end">
              <h2 className="text-xl font-bold">{L.title}</h2>
              <p>{L.period} : <span className="font-semibold">{d.period}</span></p>
              <p className="text-xs text-gray-500">{L.reference} : <span dir="ltr">{d.reference}</span></p>
            </div>
          </header>

          <section className="grid grid-cols-2 gap-x-6 gap-y-1 border rounded-lg p-3">
            <Info label={L.employee} value={d.employee.name} />
            <Info label={L.number} value={d.employee.employeeNumber} />
            <Info label={L.cin} value={d.employee.cin} />
            <Info label={L.cnss_no} value={d.employee.cnssNumber} />
            <Info label={L.department} value={d.employee.department} />
            <Info label={L.position} value={d.employee.position} />
            <Info label={L.hire_date} value={d.employee.hireDate} />
            <Info label={L.days} value={d.joursTravailles} />
            <Info label={L.payment} value={d.employee.paymentMode} />
            {d.employee.rib && <Info label="RIB" value={d.employee.rib} />}
          </section>

          <table className="w-full border">
            <thead className="bg-gray-50">
              <tr>
                <th className="border px-2 py-1.5 text-start">{L.label}</th>
                <th className="border px-2 py-1.5 text-center w-24">{L.base_col}</th>
                <th className="border px-2 py-1.5 text-end w-32">{L.earnings}</th>
                <th className="border px-2 py-1.5 text-end w-32">{L.deductions}</th>
              </tr>
            </thead>
            <tbody>
              {d.earnings.map((r, i) => (
                <tr key={`e${i}`}>
                  <td className="border px-2 py-1">{r.label}{r.note && <span className="text-xs text-gray-500"> ({r.note})</span>}</td>
                  <td className="border px-2 py-1 text-center text-xs" dir="ltr">{r.base ?? ''}</td>
                  <td className="border px-2 py-1 text-end tabular-nums" dir="ltr">{money(r.amount)}</td>
                  <td className="border px-2 py-1" />
                </tr>
              ))}
              <tr className="bg-teal-50 font-semibold">
                <td className="border px-2 py-1" colSpan={2}>{L.gross}</td>
                <td className="border px-2 py-1 text-end tabular-nums" dir="ltr">{money(d.totals.gross)}</td>
                <td className="border px-2 py-1" />
              </tr>
              {d.deductions.map((r, i) => (
                <tr key={`d${i}`}>
                  <td className="border px-2 py-1">{r.label}{r.note && <span className="text-xs text-gray-500"> ({r.note})</span>}</td>
                  <td className="border px-2 py-1" />
                  <td className="border px-2 py-1" />
                  <td className="border px-2 py-1 text-end tabular-nums" dir="ltr">{money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="border px-2 py-1 text-gray-600" colSpan={3}>{L.taxable}</td>
                <td className="border px-2 py-1 text-end tabular-nums text-gray-600" dir="ltr">{money(d.totals.taxable)}</td>
              </tr>
              <tr className="bg-gray-100 text-base font-bold">
                <td className="border px-2 py-2" colSpan={3}>{L.net}</td>
                <td className="border px-2 py-2 text-end tabular-nums" dir="ltr">{money(d.totals.net)}</td>
              </tr>
            </tfoot>
          </table>

          <div className="flex flex-wrap justify-between gap-2 text-xs text-gray-500">
            <span>{L.employer_cnss} : <span dir="ltr">{money(d.totals.employerCnss)}</span></span>
            <span>{L.employer_cost} : <span dir="ltr">{money(d.totals.employerCost)}</span></span>
          </div>

          <div className="grid grid-cols-2 gap-8 pt-4">
            <div><p className="font-semibold">{L.employee_sign}</p><div className="h-20" /></div>
            <div className="text-end"><p className="font-semibold">{L.employer_sign}</p><div className="h-20" /></div>
          </div>
        </article>
      )}
    </div>
  )
}
