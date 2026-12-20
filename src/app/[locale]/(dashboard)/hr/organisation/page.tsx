'use client'

import { useState } from 'react'
import { Loader2, Plus, Save, Trash2, Pencil, X, Building2, Briefcase } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSession } from '@/hooks/useSession'
import {
  ApiAlert, Notice, PageHeader, sendJson, useApi,
  inputCls, btnPrimary, btnSecondary, thCls, thNum, tdCls, tdNum,
} from '../components/hr-plus-ui'

interface Dept { id: string; name: string; code: string | null; employees: number }
interface Pos { id: string; name: string; departmentId: string | null; employees: number }
interface Org { departments: Dept[]; positions: Pos[] }

const emptyDept = { id: '', name: '', code: '' }
const emptyPos = { id: '', name: '', departmentId: '' }

export default function OrganisationPage() {
  const t = useTranslations('PayrollPlus.organization')
  const tc = useTranslations('PayrollPlus.common')
  const { tenantId } = useSession()
  const q = tenantId ? `tenantId=${tenantId}` : null
  const api = useApi<Org>(q ? `/api/hr/organization?${q}` : null, t('load_error'))
  const departments = api.data?.departments ?? []
  const positions = api.data?.positions ?? []

  const [dept, setDept] = useState(emptyDept)
  const [pos, setPos] = useState(emptyPos)
  const [saving, setSaving] = useState<'' | 'department' | 'position'>('')
  const [error, setError] = useState('')
  const [migration, setMigration] = useState(false)
  const [notice, setNotice] = useState('')

  function result(r: { ok: boolean; error: string; migrationRequired: boolean }, msg: string) {
    if (!r.ok) { setError(r.error); setMigration(r.migrationRequired); setNotice(''); return false }
    setError(''); setMigration(false); setNotice(msg)
    return true
  }

  async function saveDept(e: React.FormEvent) {
    e.preventDefault()
    if (dept.id) {
      const old = departments.find(d => d.id === dept.id)
      if (old && old.name !== dept.name.trim() && old.employees > 0 && !window.confirm(t('confirm_rename', { count: old.employees }))) return
    }
    setSaving('department')
    const r = await sendJson('/api/hr/organization', dept.id ? 'PUT' : 'POST', { kind: 'department', tenantId, id: dept.id || undefined, name: dept.name, code: dept.code }, t('save_error'))
    setSaving('')
    if (result(r, t('saved'))) { setDept(emptyDept); await api.reload() }
  }
  async function savePos(e: React.FormEvent) {
    e.preventDefault()
    if (pos.id) {
      const old = positions.find(p => p.id === pos.id)
      if (old && old.name !== pos.name.trim() && old.employees > 0 && !window.confirm(t('confirm_rename', { count: old.employees }))) return
    }
    setSaving('position')
    const r = await sendJson('/api/hr/organization', pos.id ? 'PUT' : 'POST', { kind: 'position', tenantId, id: pos.id || undefined, name: pos.name, departmentId: pos.departmentId }, t('save_error'))
    setSaving('')
    if (result(r, t('saved'))) { setPos(emptyPos); await api.reload() }
  }
  async function remove(kind: 'department' | 'position', id: string) {
    if (!window.confirm(t('confirm_delete'))) return
    const r = await sendJson(`/api/hr/organization?kind=${kind}&id=${id}&${q}`, 'DELETE', undefined, t('delete_error'))
    if (result(r, t('deleted'))) await api.reload()
  }

  const deptName = (id: string | null) => departments.find(d => d.id === id)?.name ?? '—'

  return (
    <div className="p-6 space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} back="/hr" />
      <ApiAlert error={error || api.error} migrationRequired={error ? migration : api.migrationRequired} />
      <Notice text={error ? '' : notice} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Départements */}
        <section className="bg-white rounded-xl border">
          <div className="p-4 border-b flex items-center gap-2"><Building2 className="w-4 h-4 text-teal-600" /><h2 className="font-semibold text-gray-900">{t('departments')}</h2></div>
          <form onSubmit={saveDept} className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 border-b bg-gray-50">
            <label className="text-sm space-y-1 sm:col-span-2"><span className="block text-gray-600">{t('name')}</span><input required maxLength={100} value={dept.name} onChange={e => setDept({ ...dept, name: e.target.value })} className={inputCls} /></label>
            <label className="text-sm space-y-1"><span className="block text-gray-600">{t('code')}</span><input maxLength={20} value={dept.code} onChange={e => setDept({ ...dept, code: e.target.value })} className={inputCls} /></label>
            <div className="flex gap-2 sm:col-span-3">
              <button type="submit" disabled={saving === 'department'} className={btnPrimary}>{saving === 'department' ? <Loader2 className="w-4 h-4 animate-spin" /> : dept.id ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}{dept.id ? tc('save') : tc('add')}</button>
              {dept.id && <button type="button" onClick={() => setDept(emptyDept)} className={btnSecondary}><X className="w-4 h-4" />{tc('cancel')}</button>}
            </div>
          </form>
          <table className="w-full">
            <thead className="bg-gray-50 border-b"><tr><th className={thCls}>{t('name')}</th><th className={thCls}>{t('code')}</th><th className={thNum}>{t('employees')}</th><th className={thCls}></th></tr></thead>
            <tbody className="divide-y">
              {api.loading && <tr><td colSpan={4} className="p-6 text-center"><Loader2 className="w-5 h-5 animate-spin text-teal-600 inline" /></td></tr>}
              {!api.loading && departments.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-sm text-gray-500">{t('departments_empty')}</td></tr>}
              {departments.map(d => (
                <tr key={d.id}>
                  <td className={tdCls}>{d.name}</td>
                  <td className={tdCls}>{d.code || '—'}</td>
                  <td className={tdNum}>{d.employees}</td>
                  <td className="px-3 py-2 text-end whitespace-nowrap">
                    <button type="button" title={tc('edit')} aria-label={tc('edit')} onClick={() => setDept({ id: d.id, name: d.name, code: d.code ?? '' })} className="p-1.5 hover:bg-gray-100 rounded"><Pencil className="w-4 h-4 text-gray-500" /></button>
                    <button type="button" title={tc('delete')} aria-label={tc('delete')} onClick={() => remove('department', d.id)} className="p-1.5 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4 text-red-500" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Postes */}
        <section className="bg-white rounded-xl border">
          <div className="p-4 border-b flex items-center gap-2"><Briefcase className="w-4 h-4 text-teal-600" /><h2 className="font-semibold text-gray-900">{t('positions')}</h2></div>
          <form onSubmit={savePos} className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 border-b bg-gray-50">
            <label className="text-sm space-y-1 sm:col-span-2"><span className="block text-gray-600">{t('name')}</span><input required maxLength={100} value={pos.name} onChange={e => setPos({ ...pos, name: e.target.value })} className={inputCls} /></label>
            <label className="text-sm space-y-1">
              <span className="block text-gray-600">{t('department')}</span>
              <select value={pos.departmentId} onChange={e => setPos({ ...pos, departmentId: e.target.value })} className={inputCls}>
                <option value="">—</option>
                {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
            <div className="flex gap-2 sm:col-span-3">
              <button type="submit" disabled={saving === 'position'} className={btnPrimary}>{saving === 'position' ? <Loader2 className="w-4 h-4 animate-spin" /> : pos.id ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}{pos.id ? tc('save') : tc('add')}</button>
              {pos.id && <button type="button" onClick={() => setPos(emptyPos)} className={btnSecondary}><X className="w-4 h-4" />{tc('cancel')}</button>}
            </div>
          </form>
          <table className="w-full">
            <thead className="bg-gray-50 border-b"><tr><th className={thCls}>{t('name')}</th><th className={thCls}>{t('department')}</th><th className={thNum}>{t('employees')}</th><th className={thCls}></th></tr></thead>
            <tbody className="divide-y">
              {!api.loading && positions.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-sm text-gray-500">{t('positions_empty')}</td></tr>}
              {positions.map(p => (
                <tr key={p.id}>
                  <td className={tdCls}>{p.name}</td>
                  <td className={tdCls}>{deptName(p.departmentId)}</td>
                  <td className={tdNum}>{p.employees}</td>
                  <td className="px-3 py-2 text-end whitespace-nowrap">
                    <button type="button" title={tc('edit')} aria-label={tc('edit')} onClick={() => setPos({ id: p.id, name: p.name, departmentId: p.departmentId ?? '' })} className="p-1.5 hover:bg-gray-100 rounded"><Pencil className="w-4 h-4 text-gray-500" /></button>
                    <button type="button" title={tc('delete')} aria-label={tc('delete')} onClick={() => remove('position', p.id)} className="p-1.5 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4 text-red-500" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      <p className="text-xs text-gray-500">{t('hint')}</p>
    </div>
  )
}
