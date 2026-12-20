'use client'

/**
 * Paramètres des documents commerciaux : format de numérotation, modèle de facture (1 classique / 2 moderne),
 * cachet / signature imprimé, langue du document imprimé (fr / ar) et montant en toutes lettres.
 * Enregistré dans Tenant.settings.documents (PUT /api/commercial/document-settings, droit settings:write).
 */
import { useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { ArrowLeft, FileCog, ImageUp, Loader2, Save, Trash2 } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { useCommercialPlus } from '@/components/commercial/plus/useCommercialPlus'
import { SchemaDriftBanner } from '@/components/commercial/plus/SchemaDriftBanner'
import { jsonBody, plusFetch } from '@/components/commercial/plus/api'
import { NUMBER_FORMATS, formatDocumentNumber } from '@/lib/document-numbering'
import {
  DEFAULT_DOCUMENT_SETTINGS, DOCUMENT_LANGUAGES, INVOICE_TEMPLATES, MAX_STAMP_DATA_URL, isValidStampImage, type DocumentSettings,
} from '@/lib/commercial/document-settings'
import { amountStatement } from '@/lib/commercial/amount-in-words'

const card = 'rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm p-6 space-y-4'
const legend = 'text-[10px] font-black uppercase tracking-widest text-stone-500 dark:text-zinc-500 mb-2'
const option = (active: boolean) => `flex items-start gap-3 rounded-xl border px-4 py-3 cursor-pointer ${active ? 'border-teal-400 bg-teal-50 dark:bg-teal-500/10' : 'border-stone-200 dark:border-zinc-800'}`

export default function DocumentSettingsPage() {
  const tp = useCommercialPlus()
  const locale = useLocale()
  const [form, setForm] = useState<DocumentSettings>(DEFAULT_DOCUMENT_SETTINGS)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [drift, setDrift] = useState<{ migration: string | null } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const year = new Date().getFullYear()

  useEffect(() => {
    plusFetch<DocumentSettings>('/api/commercial/document-settings', undefined, tp('settings.load_failed')).then(r => {
      if (r.ok) setForm({ ...DEFAULT_DOCUMENT_SETTINGS, ...r.data })
      else if (r.drift) setDrift({ migration: r.migration })
      else setMessage({ ok: false, text: r.error })
      setLoading(false)
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof DocumentSettings>(k: K, v: DocumentSettings[K]) => setForm(f => ({ ...f, [k]: v }))

  const onStamp = (file: File | undefined) => {
    if (!file) return
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setMessage({ ok: false, text: tp('settings.stamp_type') }); return }
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result || '')
      if (url.length > MAX_STAMP_DATA_URL || !isValidStampImage(url)) { setMessage({ ok: false, text: tp('settings.stamp_too_big') }); return }
      setMessage(null)
      set('stampImage', url)
    }
    reader.readAsDataURL(file)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true); setMessage(null)
    const r = await plusFetch<DocumentSettings>('/api/commercial/document-settings', jsonBody('PUT', form), tp('settings.save_failed'))
    setSaving(false)
    if (r.ok) { setForm({ ...DEFAULT_DOCUMENT_SETTINGS, ...r.data }); setMessage({ ok: true, text: tp('settings.saved') }) }
    else if (r.drift) setDrift({ migration: r.migration })
    else setMessage({ ok: false, text: r.status === 403 ? tp('settings.forbidden') : r.error })
  }

  const previewLang = form.documentLanguage === 'auto' ? (locale === 'ar' ? 'ar' : 'fr') : form.documentLanguage

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-6 text-start">
      <Link href="/commercial/settings" className="inline-flex items-center gap-2 text-sm font-bold text-stone-500 hover:text-stone-900 dark:hover:text-white">
        <ArrowLeft className="w-4 h-4 rtl:rotate-180" /> {tp('settings.back')}
      </Link>
      <div>
        <h1 className="text-3xl font-black text-stone-900 dark:text-white tracking-tight flex items-center gap-3"><FileCog className="w-7 h-7 text-teal-600" /> {tp('settings.title')}</h1>
        <p className="text-stone-500 dark:text-zinc-400 font-medium mt-1">{tp('settings.subtitle')}</p>
      </div>

      {drift && <SchemaDriftBanner migration={drift.migration} />}

      {loading ? <Loader2 className="w-6 h-6 animate-spin text-teal-500" /> : (
        <form onSubmit={save} className="space-y-6">
          <section className={card}>
            <fieldset className="space-y-2">
              <legend className={legend}>{tp('settings.number_format')}</legend>
              {NUMBER_FORMATS.map(f => (
                <label key={f} className={option(form.numberFormat === f)}>
                  <input type="radio" name="numberFormat" className="mt-1" checked={form.numberFormat === f} onChange={() => set('numberFormat', f)} />
                  <span>
                    <span className="font-mono font-bold text-sm text-stone-900 dark:text-white" dir="ltr">{formatDocumentNumber('INVOICE', year, 1, f)}</span>
                    <span className="block text-xs text-stone-500 dark:text-zinc-400">{tp(`settings.formats.${f}`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <p className="text-xs text-stone-500 dark:text-zinc-400">{tp('settings.number_format_hint')}</p>
          </section>

          <section className={card}>
            <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <legend className={legend}>{tp('settings.template')}</legend>
              {INVOICE_TEMPLATES.map((tpl, i) => (
                <label key={tpl} className={option(form.invoiceTemplate === tpl)}>
                  <input type="radio" name="invoiceTemplate" className="mt-1" checked={form.invoiceTemplate === tpl} onChange={() => set('invoiceTemplate', tpl)} />
                  <span>
                    <span className="font-bold text-sm text-stone-900 dark:text-white">{tp('settings.template_n', { n: i + 1 })} — {tp(`settings.templates.${tpl}`)}</span>
                    <span className="block text-xs text-stone-500 dark:text-zinc-400">{tp(`settings.templates.${tpl}_hint`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {form.invoiceTemplate === 'modern' && (
              <label className="flex items-center gap-3 text-sm font-bold text-stone-700 dark:text-zinc-300">
                {tp('settings.accent_color')}
                <input type="color" value={form.accentColor} onChange={e => set('accentColor', e.target.value)} className="h-9 w-14 rounded border border-stone-200" />
                <span className="font-mono text-xs" dir="ltr">{form.accentColor}</span>
              </label>
            )}
          </section>

          <section className={card}>
            <p className={legend}>{tp('settings.stamp')}</p>
            <div className="flex flex-wrap items-center gap-4">
              <div className="w-40 h-28 rounded-xl border border-dashed border-stone-300 dark:border-zinc-700 flex items-center justify-center bg-stone-50 dark:bg-zinc-950 overflow-hidden">
                {form.stampImage
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={form.stampImage} alt={tp('settings.stamp_alt')} className="max-w-full max-h-full object-contain" />
                  : <span className="text-xs text-stone-400">{tp('settings.no_stamp')}</span>}
              </div>
              <div className="space-y-2">
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e => { onStamp(e.target.files?.[0]); e.target.value = '' }} />
                <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-2 px-4 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 text-sm font-bold text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-zinc-800">
                  <ImageUp className="w-4 h-4" /> {tp('settings.upload_stamp')}
                </button>
                {form.stampImage && (
                  <button type="button" onClick={() => set('stampImage', null)} className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10">
                    <Trash2 className="w-4 h-4" /> {tp('settings.remove_stamp')}
                  </button>
                )}
                <p className="text-xs text-stone-500 dark:text-zinc-400">{tp('settings.stamp_hint')}</p>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm font-bold text-stone-700 dark:text-zinc-300">
              <input type="checkbox" checked={form.printStamp} onChange={e => set('printStamp', e.target.checked)} /> {tp('settings.print_stamp')}
            </label>
          </section>

          <section className={card}>
            <fieldset className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <legend className={legend}>{tp('settings.language')}</legend>
              {DOCUMENT_LANGUAGES.map(l => (
                <label key={l} className={option(form.documentLanguage === l)}>
                  <input type="radio" name="documentLanguage" className="mt-1" checked={form.documentLanguage === l} onChange={() => set('documentLanguage', l)} />
                  <span className="font-bold text-sm text-stone-900 dark:text-white">{tp(`settings.languages.${l}`)}</span>
                </label>
              ))}
            </fieldset>
            <label className="flex items-center gap-2 text-sm font-bold text-stone-700 dark:text-zinc-300">
              <input type="checkbox" checked={form.amountInWords} onChange={e => set('amountInWords', e.target.checked)} /> {tp('settings.amount_in_words')}
            </label>
            {form.amountInWords && (
              <p className="rounded-xl bg-stone-50 dark:bg-zinc-950 border border-stone-200 dark:border-zinc-800 px-4 py-3 text-sm text-stone-700 dark:text-zinc-300" dir={previewLang === 'ar' ? 'rtl' : 'ltr'} lang={previewLang}>
                {amountStatement(1234.567, previewLang)}
              </p>
            )}
          </section>

          {message && <p role="status" className={`text-sm font-bold ${message.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{message.text}</p>}
          <button type="submit" disabled={saving || !!drift} className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-black text-sm disabled:opacity-50">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {tp('common.save')}
          </button>
        </form>
      )}
    </div>
  )
}
