'use client'

import { useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSession } from '@/hooks/useSession'
import { Link } from '@/i18n/routing'
import {
  ApiAlert, CsvLink, PageHeader, PeriodPicker, PrintButton, PrintStyles, useApi,
  inputCls, thCls, thNum, tdCls, tdNum,
} from '../components/hr-plus-ui'

interface LeaveRow { employeeId: string; employeeNumber: string; name: string; department: string; monthsOfService: number; acquired: number; taken: number; balance: number }
interface Leaves { year: number; uptoMonth: number; daysPerMonth: number; settingsAvailable: boolean; rows: LeaveRow[] }

export default function CongesPage() {
  const t = useTranslations('PayrollPlus.leaves')
  const tm = useTranslations('Commercial.months')
  const { tenantId } = useSession()
  const [year, setYear] = useState(new Date().getFullYear())
  const [dept, setDept] = useState('')
  const qs = tenantId ? `tenantId=${tenantId}&year=${year}` : null
  const api = useApi<Leaves>(qs ? `/api/hr/leaves?${qs}` : null, t('load_error'))
  const all = useMemo(() => api.data?.rows ?? [], [api.data])
  const departments = useMemo(() => [...new Set(all.map(r => r.department).filter(Boolean))].sort(), [all])
  const rows = dept ? all.filter(r => r.department === dept) : all
  const d1 = (v: number) => (Math.round(v * 100) / 100).toLocaleString(t('number_locale'))
  const sum = (k: 'acquired' | 'taken' | 'balance') => rows.reduce((s, r) => s + r[k], 0)

  return (
    <div className="p-6 space-y-6">
      <PrintStyles />
      <PageHeader title={t('title')} subtitle={t('subtitle')} back="/hr">
        <CsvLink href={`/api/hr/leaves?${qs ?? ''}&format=csv`} disabled={!qs || all.length === 0} />
        <PrintButton disabled={rows.length === 0} />
      </PageHeader>
      <div className="flex flex-wrap items-center gap-4 p-4 bg-white rounded-xl border print:hidden">
        <PeriodPicker year={year} onYear={setYear} hideMonth />
        <select aria-label={t('department')} value={dept} onChange={e => setDept(e.target.value)} className={`${inputCls} w-56`}>
          <option value="">{t('all_departments')}</option>
          {departments.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
        <div className="flex-1" />
        <Link href="/hr/attendances" className="text-sm text-teal-700 hover:underline">{t('manage_absences')}</Link>
      </div>

      <ApiAlert error={api.error} migrationRequired={api.migrationRequired} />
      {api.data && !api.data.settingsAvailable && (
        <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs print:hidden">{t('settings_missing')}</div>
      )}

      <div id="hr-print" className="bg-white rounded-xl border p-4 space-y-3">
        <div className="flex flex-wrap justify-between gap-2">
          <h2 className="text-lg font-bold text-gray-900">{t('print_title', { year })}</h2>
          {api.data && (
            <p className="text-xs text-gray-500">
              {api.data.uptoMonth > 0 ? t('rule', { days: api.data.daysPerMonth, month: tm(String(api.data.uptoMonth)) }) : t('future_year')}
            </p>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-y">
              <tr>
                <th className={thCls}>{t('number')}</th><th className={thCls}>{t('name')}</th><th className={thCls}>{t('department')}</th>
                <th className={thNum}>{t('months')}</th><th className={thNum}>{t('acquired')}</th><th className={thNum}>{t('taken')}</th><th className={thNum}>{t('balance')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {api.loading && <tr><td colSpan={7} className="p-6 text-center"><Loader2 className="w-5 h-5 animate-spin text-teal-600 inline" /></td></tr>}
              {!api.loading && rows.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-sm text-gray-500">{t('empty')}</td></tr>}
              {rows.map(r => (
                <tr key={r.employeeId}>
                  <td className={`${tdCls} font-mono`}>{r.employeeNumber}</td>
                  <td className={tdCls}>{r.name}</td>
                  <td className={tdCls}>{r.department || '—'}</td>
                  <td className={tdNum}>{r.monthsOfService}</td>
                  <td className={tdNum}>{d1(r.acquired)}</td>
                  <td className={tdNum}>{d1(r.taken)}</td>
                  <td className={`${tdNum} font-semibold ${r.balance < 0 ? 'text-red-600' : ''}`}>{d1(r.balance)}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot className="bg-gray-50 border-t-2 font-semibold">
                <tr>
                  <td className={tdCls} colSpan={4}>{t('total', { count: rows.length })}</td>
                  <td className={tdNum}>{d1(sum('acquired'))}</td>
                  <td className={tdNum}>{d1(sum('taken'))}</td>
                  <td className={tdNum}>{d1(sum('balance'))}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <p className="text-[10px] text-gray-400">{t('footnote')}</p>
      </div>
    </div>
  )
}
