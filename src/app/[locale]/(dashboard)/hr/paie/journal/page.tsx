'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSession } from '@/hooks/useSession'
import {
  ApiAlert, CompanyBlock, CsvLink, PageHeader, PeriodPicker, PrintButton, PrintStyles, useApi, useFmt,
  thCls, thNum, tdCls, tdNum, type CompanyHeader,
} from '../../components/hr-plus-ui'

interface Row {
  payslipId: string; employeeNumber: string; name: string; department: string
  base: number; gross: number; cnssEmployee: number; taxable: number; irpp: number; css: number
  advances: number; loans: number; otherDeductions: number; net: number; cnssEmployer: number; employerCost: number
}
interface Journal { month: number; year: number; company: CompanyHeader | null; rows: Row[]; totals: Omit<Row, 'payslipId' | 'employeeNumber' | 'name' | 'department'> & { count: number }; warning?: string | null }

const COLS = ['base', 'gross', 'cnssEmployee', 'taxable', 'irpp', 'css', 'advances', 'loans', 'otherDeductions', 'net', 'cnssEmployer', 'employerCost'] as const

export default function JournalPaiePage() {
  const t = useTranslations('PayrollPlus.journal')
  const tc = useTranslations('PayrollPlus.common')
  const tm = useTranslations('Commercial.months')
  const fmt = useFmt()
  const { tenantId } = useSession()
  const [month, setMonth] = useState(new Date().getMonth() + 1)
  const [year, setYear] = useState(new Date().getFullYear())
  const qs = tenantId ? `tenantId=${tenantId}&month=${month}&year=${year}` : null
  const api = useApi<Journal>(qs ? `/api/hr/payroll-journal?${qs}` : null, t('load_error'))
  const rows = api.data?.rows ?? []
  const totals = api.data?.totals

  return (
    <div className="p-6 space-y-6">
      <PrintStyles landscape />
      <PageHeader title={t('title')} subtitle={t('subtitle')}>
        <CsvLink href={`/api/hr/payroll-journal?${qs ?? ''}&format=csv`} disabled={!qs || rows.length === 0} />
        <PrintButton disabled={rows.length === 0} />
      </PageHeader>
      <div className="flex items-center gap-4 p-4 bg-white rounded-xl border print:hidden">
        <PeriodPicker month={month} year={year} onMonth={setMonth} onYear={setYear} />
      </div>

      <ApiAlert error={api.error} migrationRequired={api.migrationRequired} />
      {api.data?.warning && <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs print:hidden">{api.data.warning}</div>}

      <div id="hr-print" className="bg-white rounded-xl border p-4 space-y-4">
        <div className="flex flex-wrap justify-between gap-4">
          <CompanyBlock company={api.data?.company} />
          <div className="text-end">
            <h2 className="text-lg font-bold text-gray-900">{t('print_title')}</h2>
            <p className="text-sm text-gray-600">{tm(String(month))} {year}</p>
            {totals && <p className="text-xs text-gray-500">{t('employee_count', { count: totals.count })}</p>}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 border-y">
              <tr>
                <th className={thCls}>{t('number')}</th>
                <th className={thCls}>{t('name')}</th>
                {COLS.map(c => <th key={c} className={thNum}>{t(`col_${c}`)}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {api.loading && <tr><td colSpan={COLS.length + 2} className="p-6 text-center"><Loader2 className="w-5 h-5 animate-spin text-teal-600 inline" /></td></tr>}
              {!api.loading && rows.length === 0 && <tr><td colSpan={COLS.length + 2} className="p-6 text-center text-sm text-gray-500">{t('empty')}</td></tr>}
              {rows.map(r => (
                <tr key={r.payslipId}>
                  <td className={`${tdCls} font-mono`}>{r.employeeNumber}</td>
                  <td className={tdCls}>{r.name}{r.department && <>{' '}<span className="block text-[10px] text-gray-500">{r.department}</span></>}</td>
                  {COLS.map(c => <td key={c} className={`${tdNum} ${c === 'net' ? 'font-semibold' : ''}`}>{fmt(r[c])}</td>)}
                </tr>
              ))}
            </tbody>
            {totals && rows.length > 0 && (
              <tfoot className="bg-gray-50 border-t-2 font-semibold">
                <tr>
                  <td className={tdCls} colSpan={2}>{tc('total')}</td>
                  {COLS.map(c => <td key={c} className={tdNum}>{fmt(totals[c])}</td>)}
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
