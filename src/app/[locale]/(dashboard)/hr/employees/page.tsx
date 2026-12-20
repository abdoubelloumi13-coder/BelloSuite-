'use client'

import { useEffect, useMemo, useState } from 'react'
import { Link } from '@/i18n/routing'
import { Upload, Plus, Network } from 'lucide-react'
import { EmployeesTable } from './components/EmployeesTable'
import { EmployeeFormModal } from './components/EmployeeFormModal'
import { useSession } from '@/hooks/useSession'
import { useTranslations } from 'next-intl'

export default function EmployeesPage() {
  const t = useTranslations('HR.employees')
  const { tenantId } = useSession()
  const [employees, setEmployees] = useState([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<any | null>(null)
  const tp = useTranslations('PayrollPlus.employees')
  const [deptFilter, setDeptFilter] = useState('')
  const [posteFilter, setPosteFilter] = useState('')

  // Filtres département / poste : valeurs présentes sur les fiches
  const list = employees as Array<{ departement?: string | null; poste?: string | null }>
  const departments = useMemo(() => [...new Set(list.map(e => (e.departement || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [list])
  const postes = useMemo(() => [...new Set(list
    .filter(e => !deptFilter || (e.departement || '').trim() === deptFilter)
    .map(e => (e.poste || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [list, deptFilter])
  const filtered = useMemo(() => list.filter(e =>
    (!deptFilter || (e.departement || '').trim() === deptFilter) && (!posteFilter || (e.poste || '').trim() === posteFilter)), [list, deptFilter, posteFilter])


  useEffect(() => {
    // If we have a tenantId or none defaults
    // Since BelloSuite uses session logic, let's fetch unconditionally if tenantId is found or use a dummy tenant if not set
    // In many of these setups, tenantId may be mock initially if the user is testing
    const currentTenant = tenantId
    fetchEmployees(currentTenant)
  }, [tenantId])

  // /hr/employees?new=1 (raccourci « Nouvel employé ») : ouvre le formulaire de création
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('new') !== '1') return
    const id = setTimeout(() => {
      setShowModal(true)
      window.history.replaceState(null, '', window.location.pathname)
    }, 0)
    return () => clearTimeout(id)
  }, [])

  async function fetchEmployees(currentTenant: string) {
    setLoading(true)
    try {
      const res = await fetch(`/api/hr/employees`)
      if (res.ok) {
        const data = await res.json()
        setEmployees(data)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="p-8 space-y-8 max-w-6xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-black text-stone-900 tracking-tight">{t('title')}</h1>
          <p className="text-stone-500 font-medium text-sm mt-1">{t('subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/hr/organisation"
            className="flex items-center gap-2 px-4 py-2 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-xl font-bold text-sm transition-all shadow-sm"
          >
            <Network className="w-4 h-4" /> {tp('organization')}
          </Link>
          <Link
            href="/hr/employees/import"
            className="flex items-center gap-2 px-4 py-2 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-xl font-bold text-sm transition-all shadow-sm"
          >
            <Upload className="w-4 h-4" /> {t('import_csv')}
          </Link>
          <button 
            onClick={() => { setEditing(null); setShowModal(true) }}
            className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded-xl font-bold text-sm transition-all shadow-sm shadow-teal-500/20"
          >
            <Plus className="w-4 h-4" /> {t('new')}
          </button>
        </div>
      </div>

      {(departments.length > 0 || postes.length > 0) && (
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label={tp('filter_department')} value={deptFilter} onChange={e => { setDeptFilter(e.target.value); setPosteFilter('') }} className="px-3 py-2 bg-white border border-stone-200 rounded-xl text-sm">
            <option value="">{tp('all_departments')}</option>
            {departments.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          <select aria-label={tp('filter_position')} value={posteFilter} onChange={e => setPosteFilter(e.target.value)} className="px-3 py-2 bg-white border border-stone-200 rounded-xl text-sm">
            <option value="">{tp('all_positions')}</option>
            {postes.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          {(deptFilter || posteFilter) && (
            <>
              <span className="text-xs text-stone-500">{tp('filtered_count', { count: filtered.length, total: list.length })}</span>
              <button type="button" onClick={() => { setDeptFilter(''); setPosteFilter('') }} className="text-xs text-teal-700 hover:underline">{tp('clear_filters')}</button>
            </>
          )}
        </div>
      )}

      <EmployeesTable 
        employees={filtered as any} 
        loading={loading} 
        onEditEmployee={(emp) => { setEditing(emp); setShowModal(true) }}
      />

      {showModal && (
        <EmployeeFormModal
          key={editing?.id ?? 'new'}
          tenantId={tenantId}
          employee={editing}
          onClose={() => { setShowModal(false); setEditing(null) }}
          onSave={() => {
            setShowModal(false)
            setEditing(null)
            fetchEmployees(tenantId)
          }}
        />
      )}
    </div>
  )
}