'use client'

import { useEffect, useMemo, useState } from 'react'
import { Loader2, Plus, Save, Trash2, Ban, RotateCcw, Pencil, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSession } from '@/hooks/useSession'
import {
  ApiAlert, Notice, PageHeader, sendJson, useApi, useFmt,
  inputCls, btnPrimary, btnSecondary, thCls, thNum, tdCls, tdNum,
} from '../../components/hr-plus-ui'

interface Emp { id: string; employeeNumber: string; firstName: string; lastName: string; isActive?: boolean }
interface Settings {
  thirteenthEnabled: boolean; thirteenthMonth: number; thirteenthRate: number; thirteenthTaxable: boolean; thirteenthCnss: boolean
  leaveDaysPerMonth: number; payslipLanguage: 'fr' | 'ar'
  /** LF 2027 art. 14 : début d'activité (entreprise créée en 2027), vide = dispositif non appliqué */
  stateCnssSupportStart?: string | null
}
interface Movement {
  id: string; employeeId: string; type: 'ADVANCE' | 'LOAN'; label: string | null; amount: string | number; installments: number
  installmentAmount: string | number | null; startMonth: number; startYear: number; status: string; repaid: number; remaining: number
  settled: boolean; linesCount: number; employee: Emp
}
interface Bonus {
  id: string; employeeId: string; label: string; amount: string | number; taxable: boolean; cnss: boolean; frequency: 'MONTHLY' | 'ANNUAL'
  month: number | null; startDate: string | null; endDate: string | null; isActive: boolean; employee: Emp
}

const now = new Date()
const emptyMovement = () => ({ employeeId: '', type: 'ADVANCE' as 'ADVANCE' | 'LOAN', amount: '', installments: '1', installmentAmount: '', startMonth: String(now.getMonth() + 1), startYear: String(now.getFullYear()), label: '', notes: '' })
const emptyBonus = () => ({ id: '', employeeId: '', label: '', amount: '', taxable: true, cnss: true, frequency: 'MONTHLY' as 'MONTHLY' | 'ANNUAL', month: '', startDate: '', endDate: '', isActive: true })
const dateInput = (v: string | null) => (v ? String(v).slice(0, 10) : '')
const empName = (e?: Emp) => (e ? `${e.employeeNumber} — ${e.lastName} ${e.firstName}` : '—')

function EmployeeSelectField({ value, onChange, list, label, placeholder }: { value: string; onChange: (v: string) => void; list: Emp[]; label: string; placeholder: string }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)} className={inputCls} aria-label={label}>
      <option value="">{placeholder}</option>
      {list.map(e => <option key={e.id} value={e.id}>{empName(e)}</option>)}
    </select>
  )
}

export default function MouvementsPage() {
  const t = useTranslations('PayrollPlus.movements')
  const tc = useTranslations('PayrollPlus.common')
  const tm = useTranslations('Commercial.months')
  const fmt = useFmt()
  const { tenantId } = useSession()
  const q = tenantId ? `tenantId=${tenantId}` : null

  const [filter, setFilter] = useState('')
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionMigration, setActionMigration] = useState(false)

  const employees = useApi<Emp[]>(q ? `/api/hr/employees?${q}` : null, tc('load_error'))
  const settingsApi = useApi<Settings>(q ? `/api/hr/payroll-settings?${q}` : null, t('settings_load_error'))
  const filterQs = filter ? `&employeeId=${encodeURIComponent(filter)}` : ''
  const movements = useApi<Movement[]>(q ? `/api/hr/payroll-movements?${q}${filterQs}` : null, t('movements_load_error'))
  const bonuses = useApi<Bonus[]>(q ? `/api/hr/bonuses?${q}${filterQs}` : null, t('bonuses_load_error'))

  const empList = useMemo(() => (Array.isArray(employees.data) ? employees.data : []).filter(e => e.isActive !== false), [employees.data])

  // ─── Paramètres ───
  const [settings, setSettings] = useState<Settings | null>(null)
  const [savingSettings, setSavingSettings] = useState(false)
  useEffect(() => {
    if (!settingsApi.data) return
    const id = setTimeout(() => setSettings(settingsApi.data), 0)
    return () => clearTimeout(id)
  }, [settingsApi.data])

  function fail(r: { error: string; migrationRequired: boolean }) {
    setActionError(r.error)
    setActionMigration(r.migrationRequired)
    setNotice('')
  }
  function ok(msg: string) {
    setActionError('')
    setActionMigration(false)
    setNotice(msg)
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault()
    if (!settings) return
    setSavingSettings(true)
    const r = await sendJson('/api/hr/payroll-settings', 'PUT', { ...settings, tenantId }, t('settings_save_error'))
    setSavingSettings(false)
    if (!r.ok) return fail(r)
    setSettings(r.data as Settings)
    ok(t('settings_saved'))
  }

  // ─── Avances / prêts ───
  const [mv, setMv] = useState(emptyMovement)
  const [savingMv, setSavingMv] = useState(false)
  async function addMovement(e: React.FormEvent) {
    e.preventDefault()
    if (!mv.employeeId) return fail({ error: t('employee_required'), migrationRequired: false })
    setSavingMv(true)
    const r = await sendJson('/api/hr/payroll-movements', 'POST', {
      ...mv, tenantId,
      installments: mv.type === 'LOAN' ? mv.installments : 1,
      installmentAmount: mv.type === 'LOAN' ? mv.installmentAmount : '',
    }, t('movement_save_error'))
    setSavingMv(false)
    if (!r.ok) return fail(r)
    setMv(emptyMovement())
    ok(t('movement_saved'))
    await movements.reload()
  }
  async function setMovementStatus(m: Movement, status: 'ACTIVE' | 'CANCELLED') {
    const r = await sendJson('/api/hr/payroll-movements', 'PATCH', { id: m.id, status, tenantId }, t('movement_save_error'))
    if (!r.ok) return fail(r)
    ok(status === 'CANCELLED' ? t('movement_cancelled') : t('movement_reactivated'))
    await movements.reload()
  }
  async function deleteMovement(m: Movement) {
    if (!window.confirm(t('confirm_delete'))) return
    const r = await sendJson(`/api/hr/payroll-movements?id=${m.id}&${q}`, 'DELETE', undefined, t('movement_delete_error'))
    if (!r.ok) return fail(r)
    ok(t('deleted'))
    await movements.reload()
  }

  // ─── Primes ───
  const [bn, setBn] = useState(emptyBonus)
  const [savingBn, setSavingBn] = useState(false)
  async function saveBonus(e: React.FormEvent) {
    e.preventDefault()
    if (!bn.employeeId) return fail({ error: t('employee_required'), migrationRequired: false })
    setSavingBn(true)
    const r = await sendJson('/api/hr/bonuses', bn.id ? 'PUT' : 'POST', {
      ...bn, tenantId, id: bn.id || undefined, month: bn.frequency === 'ANNUAL' ? bn.month : '',
      startDate: bn.startDate || null, endDate: bn.endDate || null,
    }, t('bonus_save_error'))
    setSavingBn(false)
    if (!r.ok) return fail(r)
    setBn(emptyBonus())
    ok(t('bonus_saved'))
    await bonuses.reload()
  }
  function editBonus(b: Bonus) {
    setBn({
      id: b.id, employeeId: b.employeeId, label: b.label, amount: String(Number(b.amount)), taxable: b.taxable, cnss: b.cnss,
      frequency: b.frequency, month: b.month ? String(b.month) : '', startDate: dateInput(b.startDate), endDate: dateInput(b.endDate), isActive: b.isActive,
    })
  }
  async function toggleBonus(b: Bonus) {
    const r = await sendJson('/api/hr/bonuses', 'PUT', {
      id: b.id, tenantId, employeeId: b.employeeId, label: b.label, amount: Number(b.amount), taxable: b.taxable, cnss: b.cnss,
      frequency: b.frequency, month: b.month ?? '', startDate: dateInput(b.startDate) || null, endDate: dateInput(b.endDate) || null, isActive: !b.isActive,
    }, t('bonus_save_error'))
    if (!r.ok) return fail(r)
    ok(t('bonus_saved'))
    await bonuses.reload()
  }
  async function deleteBonus(b: Bonus) {
    if (!window.confirm(t('confirm_delete_bonus'))) return
    const r = await sendJson(`/api/hr/bonuses?id=${b.id}&${q}`, 'DELETE', undefined, t('bonus_save_error'))
    if (!r.ok) return fail(r)
    ok(t('deleted'))
    await bonuses.reload()
  }

  const migration = settingsApi.migrationRequired || movements.migrationRequired || bonuses.migrationRequired
  const loadError = settingsApi.error || movements.error || bonuses.error || employees.error
  const movementRows = Array.isArray(movements.data) ? movements.data : []
  const bonusRows = Array.isArray(bonuses.data) ? bonuses.data : []
  const monthOptions = Array.from({ length: 12 }, (_, i) => i + 1)
  const yearOptions = Array.from({ length: 4 }, (_, i) => now.getFullYear() - 1 + i)

  return (
    <div className="p-6 space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')}>
        <div className="w-72"><EmployeeSelectField list={empList} label={t('employee')} placeholder={t('all_employees')} value={filter} onChange={setFilter} /></div>
      </PageHeader>

      <ApiAlert error={actionError || loadError} migrationRequired={actionError ? actionMigration : migration} />
      <Notice text={actionError ? '' : notice} />

      {/* Paramètres 13e mois / congés / langue */}
      <form onSubmit={saveSettings} className="bg-white rounded-xl border">
        <div className="p-4 border-b"><h2 className="font-semibold text-gray-900">{t('settings_title')}</h2><p className="text-xs text-gray-500">{t('settings_hint')}</p></div>
        {settings ? (
          <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="flex items-center gap-2 text-sm font-medium text-gray-700 md:col-span-3">
              <input type="checkbox" checked={settings.thirteenthEnabled} onChange={e => setSettings({ ...settings, thirteenthEnabled: e.target.checked })} className="w-4 h-4 accent-teal-600" />
              {t('thirteenth_enabled')}
            </label>
            <label className="text-sm space-y-1">
              <span className="block text-gray-600">{t('thirteenth_month')}</span>
              <select value={settings.thirteenthMonth} disabled={!settings.thirteenthEnabled} onChange={e => setSettings({ ...settings, thirteenthMonth: parseInt(e.target.value, 10) })} className={inputCls}>
                {monthOptions.map(m => <option key={m} value={m}>{tm(String(m))}</option>)}
              </select>
            </label>
            <label className="text-sm space-y-1">
              <span className="block text-gray-600">{t('thirteenth_rate')}</span>
              <input type="number" onWheel={e => e.currentTarget.blur()} min={0} max={200} step="0.01" value={settings.thirteenthRate} disabled={!settings.thirteenthEnabled} onChange={e => setSettings({ ...settings, thirteenthRate: Number(e.target.value) })} className={inputCls} />
            </label>
            <div className="text-sm space-y-2 pt-6">
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.thirteenthTaxable} disabled={!settings.thirteenthEnabled} onChange={e => setSettings({ ...settings, thirteenthTaxable: e.target.checked })} className="w-4 h-4 accent-teal-600" />{t('taxable')}</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.thirteenthCnss} disabled={!settings.thirteenthEnabled} onChange={e => setSettings({ ...settings, thirteenthCnss: e.target.checked })} className="w-4 h-4 accent-teal-600" />{t('cnss')}</label>
            </div>
            <label className="text-sm space-y-1">
              <span className="block text-gray-600">{t('leave_days_per_month')}</span>
              <input type="number" onWheel={e => e.currentTarget.blur()} min={0} max={5} step="0.25" value={settings.leaveDaysPerMonth} onChange={e => setSettings({ ...settings, leaveDaysPerMonth: Number(e.target.value) })} className={inputCls} />
              <span className="block text-xs text-gray-400">{t('leave_days_hint')}</span>
            </label>
            <label className="text-sm space-y-1">
              <span className="block text-gray-600">{t('payslip_language')}</span>
              <select value={settings.payslipLanguage} onChange={e => setSettings({ ...settings, payslipLanguage: e.target.value === 'ar' ? 'ar' : 'fr' })} className={inputCls}>
                <option value="fr">Français</option>
                <option value="ar">العربية</option>
              </select>
            </label>
            <label className="text-sm space-y-1">
              <span className="block text-gray-600">{t('state_cnss_start')}</span>
              <input type="date" min="2027-01-01" max="2027-12-31" value={settings.stateCnssSupportStart ?? ''} onChange={e => setSettings({ ...settings, stateCnssSupportStart: e.target.value || null })} className={inputCls} />
              <span className="block text-xs text-gray-400">{t('state_cnss_hint')}</span>
            </label>
            <div className="flex items-end">
              <button type="submit" disabled={savingSettings} className={btnPrimary}>
                {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}{tc('save')}
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6 text-sm text-gray-500">{settingsApi.loading ? <Loader2 className="w-5 h-5 animate-spin text-teal-600" /> : t('settings_unavailable')}</div>
        )}
      </form>

      {/* Avances et prêts */}
      <section className="bg-white rounded-xl border">
        <div className="p-4 border-b"><h2 className="font-semibold text-gray-900">{t('movements_title')}</h2><p className="text-xs text-gray-500">{t('movements_hint')}</p></div>
        <form onSubmit={addMovement} className="p-4 grid grid-cols-1 md:grid-cols-4 gap-3 border-b bg-gray-50">
          <label className="text-sm space-y-1 md:col-span-2"><span className="block text-gray-600">{t('employee')}</span><EmployeeSelectField list={empList} label={t('employee')} placeholder={t('choose_employee')} value={mv.employeeId} onChange={v => setMv({ ...mv, employeeId: v })} /></label>
          <label className="text-sm space-y-1">
            <span className="block text-gray-600">{t('type')}</span>
            <select value={mv.type} onChange={e => setMv({ ...mv, type: e.target.value === 'LOAN' ? 'LOAN' : 'ADVANCE' })} className={inputCls}>
              <option value="ADVANCE">{t('type_ADVANCE')}</option>
              <option value="LOAN">{t('type_LOAN')}</option>
            </select>
          </label>
          <label className="text-sm space-y-1"><span className="block text-gray-600">{t('amount')}</span><input required type="number" onWheel={e => e.currentTarget.blur()} min="0.001" step="0.001" value={mv.amount} onChange={e => setMv({ ...mv, amount: e.target.value })} className={inputCls} /></label>
          {mv.type === 'LOAN' && (
            <>
              <label className="text-sm space-y-1"><span className="block text-gray-600">{t('installments')}</span><input type="number" onWheel={e => e.currentTarget.blur()} min={1} max={120} step={1} value={mv.installments} onChange={e => setMv({ ...mv, installments: e.target.value })} className={inputCls} /></label>
              <label className="text-sm space-y-1"><span className="block text-gray-600">{t('installment_amount')}</span><input type="number" onWheel={e => e.currentTarget.blur()} min="0.001" step="0.001" value={mv.installmentAmount} placeholder={t('installment_auto')} onChange={e => setMv({ ...mv, installmentAmount: e.target.value })} className={inputCls} /></label>
            </>
          )}
          <label className="text-sm space-y-1">
            <span className="block text-gray-600">{t('start_month')}</span>
            <div className="flex gap-2">
              <select value={mv.startMonth} onChange={e => setMv({ ...mv, startMonth: e.target.value })} className={inputCls}>{monthOptions.map(m => <option key={m} value={m}>{tm(String(m))}</option>)}</select>
              <select value={mv.startYear} onChange={e => setMv({ ...mv, startYear: e.target.value })} className={inputCls}>{yearOptions.map(y => <option key={y} value={y}>{y}</option>)}</select>
            </div>
          </label>
          <label className="text-sm space-y-1"><span className="block text-gray-600">{t('label')}</span><input value={mv.label} maxLength={120} onChange={e => setMv({ ...mv, label: e.target.value })} className={inputCls} /></label>
          <label className="text-sm space-y-1 md:col-span-2"><span className="block text-gray-600">{t('notes')}</span><input value={mv.notes} maxLength={500} onChange={e => setMv({ ...mv, notes: e.target.value })} className={inputCls} /></label>
          <div className="flex items-end">
            <button type="submit" disabled={savingMv} className={btnPrimary}>{savingMv ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}{tc('add')}</button>
          </div>
        </form>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className={thCls}>{t('employee')}</th><th className={thCls}>{t('type')}</th><th className={thCls}>{t('start_month')}</th>
                <th className={thNum}>{t('amount')}</th><th className={thNum}>{t('installment')}</th><th className={thNum}>{t('repaid')}</th>
                <th className={thNum}>{t('remaining')}</th><th className={thCls}>{t('status')}</th><th className={thCls}></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {movements.loading && <tr><td colSpan={9} className="p-6 text-center"><Loader2 className="w-5 h-5 animate-spin text-teal-600 inline" /></td></tr>}
              {!movements.loading && movementRows.length === 0 && <tr><td colSpan={9} className="p-6 text-center text-sm text-gray-500">{t('movements_empty')}</td></tr>}
              {movementRows.map(m => (
                <tr key={m.id} className={m.status === 'CANCELLED' ? 'opacity-60' : ''}>
                  <td className={tdCls}>{empName(m.employee)}{m.label && <span className="block text-xs text-gray-500">{m.label}</span>}</td>
                  <td className={tdCls}>{t(m.type === 'LOAN' ? 'type_LOAN' : 'type_ADVANCE')}</td>
                  <td className={tdCls}>{tm(String(m.startMonth))} {m.startYear}</td>
                  <td className={tdNum}>{fmt(m.amount)}</td>
                  <td className={tdNum}>{m.type === 'LOAN' ? `${fmt(m.installmentAmount)} × ${m.installments}` : '—'}</td>
                  <td className={tdNum}>{fmt(m.repaid)}</td>
                  <td className={`${tdNum} font-semibold`}>{fmt(m.remaining)}</td>
                  <td className={tdCls}>
                    <span className={`px-2 py-0.5 rounded-full text-xs ${m.status === 'CANCELLED' ? 'bg-gray-100 text-gray-600' : m.settled ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700'}`}>
                      {m.status === 'CANCELLED' ? t('status_cancelled') : m.settled ? t('status_settled') : t('status_active')}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-end whitespace-nowrap">
                    {m.status === 'ACTIVE' && !m.settled && <button type="button" title={t('cancel_movement')} aria-label={t('cancel_movement')} onClick={() => setMovementStatus(m, 'CANCELLED')} className="p-1.5 hover:bg-gray-100 rounded"><Ban className="w-4 h-4 text-gray-500" /></button>}
                    {m.status === 'CANCELLED' && <button type="button" title={t('reactivate')} aria-label={t('reactivate')} onClick={() => setMovementStatus(m, 'ACTIVE')} className="p-1.5 hover:bg-gray-100 rounded"><RotateCcw className="w-4 h-4 text-gray-500" /></button>}
                    {m.linesCount === 0 && <button type="button" title={tc('delete')} aria-label={tc('delete')} onClick={() => deleteMovement(m)} className="p-1.5 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4 text-red-500" /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Primes par salarié */}
      <section className="bg-white rounded-xl border">
        <div className="p-4 border-b"><h2 className="font-semibold text-gray-900">{t('bonuses_title')}</h2><p className="text-xs text-gray-500">{t('bonuses_hint')}</p></div>
        <form onSubmit={saveBonus} className="p-4 grid grid-cols-1 md:grid-cols-4 gap-3 border-b bg-gray-50">
          <label className="text-sm space-y-1 md:col-span-2"><span className="block text-gray-600">{t('employee')}</span><EmployeeSelectField list={empList} label={t('employee')} placeholder={t('choose_employee')} value={bn.employeeId} onChange={v => setBn({ ...bn, employeeId: v })} /></label>
          <label className="text-sm space-y-1"><span className="block text-gray-600">{t('label')}</span><input required value={bn.label} maxLength={120} onChange={e => setBn({ ...bn, label: e.target.value })} className={inputCls} placeholder={t('bonus_label_placeholder')} /></label>
          <label className="text-sm space-y-1"><span className="block text-gray-600">{t('amount')}</span><input required type="number" onWheel={e => e.currentTarget.blur()} min="0.001" step="0.001" value={bn.amount} onChange={e => setBn({ ...bn, amount: e.target.value })} className={inputCls} /></label>
          <label className="text-sm space-y-1">
            <span className="block text-gray-600">{t('frequency')}</span>
            <select value={bn.frequency} onChange={e => setBn({ ...bn, frequency: e.target.value === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY' })} className={inputCls}>
              <option value="MONTHLY">{t('frequency_MONTHLY')}</option>
              <option value="ANNUAL">{t('frequency_ANNUAL')}</option>
            </select>
          </label>
          {bn.frequency === 'ANNUAL' && (
            <label className="text-sm space-y-1">
              <span className="block text-gray-600">{t('payment_month')}</span>
              <select required value={bn.month} onChange={e => setBn({ ...bn, month: e.target.value })} className={inputCls}>
                <option value="">—</option>
                {monthOptions.map(m => <option key={m} value={m}>{tm(String(m))}</option>)}
              </select>
            </label>
          )}
          <label className="text-sm space-y-1"><span className="block text-gray-600">{t('start_date')}</span><input type="date" value={bn.startDate} onChange={e => setBn({ ...bn, startDate: e.target.value })} className={inputCls} /></label>
          <label className="text-sm space-y-1"><span className="block text-gray-600">{t('end_date')}</span><input type="date" value={bn.endDate} onChange={e => setBn({ ...bn, endDate: e.target.value })} className={inputCls} /></label>
          <div className="text-sm space-y-2 pt-1">
            <label className="flex items-center gap-2"><input type="checkbox" checked={bn.taxable} onChange={e => setBn({ ...bn, taxable: e.target.checked })} className="w-4 h-4 accent-teal-600" />{t('taxable')}</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={bn.cnss} onChange={e => setBn({ ...bn, cnss: e.target.checked })} className="w-4 h-4 accent-teal-600" />{t('cnss')}</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={bn.isActive} onChange={e => setBn({ ...bn, isActive: e.target.checked })} className="w-4 h-4 accent-teal-600" />{t('active')}</label>
          </div>
          <div className="flex items-end gap-2">
            <button type="submit" disabled={savingBn} className={btnPrimary}>{savingBn ? <Loader2 className="w-4 h-4 animate-spin" /> : bn.id ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}{bn.id ? tc('save') : tc('add')}</button>
            {bn.id && <button type="button" onClick={() => setBn(emptyBonus())} className={btnSecondary}><X className="w-4 h-4" />{tc('cancel')}</button>}
          </div>
        </form>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className={thCls}>{t('employee')}</th><th className={thCls}>{t('label')}</th><th className={thNum}>{t('amount')}</th>
                <th className={thCls}>{t('frequency')}</th><th className={thCls}>{t('treatment')}</th><th className={thCls}>{t('validity')}</th>
                <th className={thCls}>{t('status')}</th><th className={thCls}></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {bonuses.loading && <tr><td colSpan={8} className="p-6 text-center"><Loader2 className="w-5 h-5 animate-spin text-teal-600 inline" /></td></tr>}
              {!bonuses.loading && bonusRows.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-sm text-gray-500">{t('bonuses_empty')}</td></tr>}
              {bonusRows.map(b => (
                <tr key={b.id} className={b.isActive ? '' : 'opacity-60'}>
                  <td className={tdCls}>{empName(b.employee)}</td>
                  <td className={tdCls}>{b.label}</td>
                  <td className={tdNum}>{fmt(b.amount)}</td>
                  <td className={tdCls}>{b.frequency === 'ANNUAL' ? `${t('frequency_ANNUAL')} (${b.month ? tm(String(b.month)) : '—'})` : t('frequency_MONTHLY')}</td>
                  <td className="px-3 py-2 text-xs text-gray-600">{b.taxable ? t('taxable') : t('not_taxable')} · {b.cnss ? t('cnss') : t('not_cnss')}</td>
                  <td className="px-3 py-2 text-xs text-gray-600">{dateInput(b.startDate) || '…'} → {dateInput(b.endDate) || '…'}</td>
                  <td className={tdCls}><button type="button" onClick={() => toggleBonus(b)} className={`px-2 py-0.5 rounded-full text-xs ${b.isActive ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-600'}`}>{b.isActive ? t('active') : t('inactive')}</button></td>
                  <td className="px-3 py-2 text-end whitespace-nowrap">
                    <button type="button" title={tc('edit')} aria-label={tc('edit')} onClick={() => editBonus(b)} className="p-1.5 hover:bg-gray-100 rounded"><Pencil className="w-4 h-4 text-gray-500" /></button>
                    <button type="button" title={tc('delete')} aria-label={tc('delete')} onClick={() => deleteBonus(b)} className="p-1.5 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4 text-red-500" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
