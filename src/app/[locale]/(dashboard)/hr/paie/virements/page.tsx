'use client'

import { useState } from 'react'
import { Loader2, AlertTriangle } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSession } from '@/hooks/useSession'
import {
  ApiAlert, CompanyBlock, CsvLink, PageHeader, PeriodPicker, PrintButton, PrintStyles, useApi, useFmt,
  thCls, thNum, tdCls, tdNum, type CompanyHeader,
} from '../../components/hr-plus-ui'

interface PayRow { payslipId: string; employeeNumber: string; name: string; cin: string; bank: string; rib: string; ribValid: boolean; amount: number; mode: 'VIREMENT' | 'CHEQUE' | 'ESPECE' }
interface Payments {
  month: number; year: number; company: (CompanyHeader & { rib?: string | null }) | null
  transfers: PayRow[]; cash: PayRow[]; cheques: PayRow[]
  totals: { transfers: number; cash: number; cheques: number; all: number }
  invalidRib: string[]
}

export default function VirementsPage() {
  const t = useTranslations('PayrollPlus.payments')
  const tc = useTranslations('PayrollPlus.common')
  const tm = useTranslations('Commercial.months')
  const fmt = useFmt()
  const { tenantId } = useSession()
  const [month, setMonth] = useState(new Date().getMonth() + 1)
  const [year, setYear] = useState(new Date().getFullYear())
  const [tab, setTab] = useState<'transfer' | 'cash'>('transfer')
  const qs = tenantId ? `tenantId=${tenantId}&month=${month}&year=${year}` : null
  const api = useApi<Payments>(qs ? `/api/hr/payroll-payments?${qs}` : null, t('load_error'))
  const d = api.data
  const transfers = d?.transfers ?? []
  const cashRows = [...(d?.cash ?? []), ...(d?.cheques ?? [])]
  const rows = tab === 'transfer' ? transfers : cashRows
  const total = tab === 'transfer' ? d?.totals.transfers ?? 0 : (d?.totals.cash ?? 0) + (d?.totals.cheques ?? 0)
  const tabCls = (on: boolean) => `px-4 py-2 text-sm rounded-lg ${on ? 'bg-teal-600 text-white' : 'bg-gray-100 hover:bg-gray-200 text-gray-700'}`

  return (
    <div className="p-6 space-y-6">
      <PrintStyles />
      <PageHeader title={t('title')} subtitle={t('subtitle')}>
        <CsvLink href={`/api/hr/payroll-payments?${qs ?? ''}&format=csv&kind=${tab}`} disabled={!qs || rows.length === 0} />
        <PrintButton disabled={rows.length === 0} />
      </PageHeader>
      <div className="flex flex-wrap items-center gap-4 p-4 bg-white rounded-xl border print:hidden">
        <PeriodPicker month={month} year={year} onMonth={setMonth} onYear={setYear} />
        <div className="flex-1" />
        <div className="flex gap-2" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'transfer'} onClick={() => setTab('transfer')} className={tabCls(tab === 'transfer')}>{t('tab_transfer')} ({transfers.length})</button>
          <button type="button" role="tab" aria-selected={tab === 'cash'} onClick={() => setTab('cash')} className={tabCls(tab === 'cash')}>{t('tab_cash')} ({cashRows.length})</button>
        </div>
      </div>

      <ApiAlert error={api.error} migrationRequired={api.migrationRequired} />
      {tab === 'transfer' && d && d.invalidRib.length > 0 && (
        <div role="alert" className="p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm flex gap-3 print:hidden">
          <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600" />
          <div><p className="font-semibold">{t('invalid_rib_title', { count: d.invalidRib.length })}</p><p className="text-xs">{d.invalidRib.join(', ')}</p></div>
        </div>
      )}

      <div id="hr-print" className="bg-white rounded-xl border p-6 space-y-5">
        <div className="flex flex-wrap justify-between gap-4">
          <div className="space-y-1">
            <CompanyBlock company={d?.company} />
            {tab === 'transfer' && d?.company?.rib && <p className="text-sm text-gray-700">{t('company_rib')} : <span className="font-mono">{d.company.rib}</span></p>}
          </div>
          <div className="text-end">
            <h2 className="text-lg font-bold text-gray-900">{tab === 'transfer' ? t('transfer_title') : t('cash_title')}</h2>
            <p className="text-sm text-gray-600">{t('salaries_of', { period: `${tm(String(month))} ${year}` })}</p>
          </div>
        </div>
        {tab === 'transfer' && <p className="text-sm text-gray-700">{t('transfer_intro', { total: fmt(total), count: rows.length })}</p>}
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-y">
              <tr>
                <th className={thCls}>{t('number')}</th>
                <th className={thCls}>{t('name')}</th>
                <th className={thCls}>{t('cin')}</th>
                {tab === 'transfer' ? (<><th className={thCls}>{t('bank')}</th><th className={thCls}>{t('rib')}</th></>) : <th className={thCls}>{t('mode')}</th>}
                <th className={thNum}>{t('amount')}</th>
                {tab === 'cash' && <th className={thCls}>{t('signature')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y">
              {api.loading && <tr><td colSpan={7} className="p-6 text-center"><Loader2 className="w-5 h-5 animate-spin text-teal-600 inline" /></td></tr>}
              {!api.loading && rows.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-sm text-gray-500">{t('empty')}</td></tr>}
              {rows.map(r => (
                <tr key={r.payslipId}>
                  <td className={`${tdCls} font-mono`}>{r.employeeNumber}</td>
                  <td className={tdCls}>{r.name}</td>
                  <td className={tdCls}>{r.cin || '—'}</td>
                  {tab === 'transfer' ? (
                    <>
                      <td className={tdCls}>{r.bank || '—'}</td>
                      <td className={`${tdCls} font-mono ${r.ribValid ? '' : 'text-red-600'}`} dir="ltr">{r.rib || '—'}{!r.ribValid && <>{' '}<span className=" text-[10px] print:hidden">({t('rib_invalid')})</span></>}</td>
                    </>
                  ) : <td className={tdCls}>{r.mode === 'ESPECE' ? t('mode_ESPECE') : t('mode_CHEQUE')}</td>}
                  <td className={`${tdNum} font-semibold`}>{fmt(r.amount)}</td>
                  {tab === 'cash' && <td className="px-3 py-2 w-40 border-s" />}
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot className="bg-gray-50 border-t-2 font-semibold">
                <tr>
                  <td className={tdCls} colSpan={tab === 'transfer' ? 5 : 4}>{tc('total')} — {t('employee_count', { count: rows.length })}</td>
                  <td className={tdNum}>{fmt(total)}</td>
                  {tab === 'cash' && <td />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <div className="grid grid-cols-2 gap-8 pt-8 text-sm text-gray-700">
          <div>{t('done_at')}</div>
          <div className="text-end">{t('signature_stamp')}</div>
        </div>
      </div>
    </div>
  )
}
