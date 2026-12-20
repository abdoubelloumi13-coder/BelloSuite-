'use client'

/**
 * Version imprimable d'une facture (A4, window.print) avec les mentions tunisiennes :
 * matricule fiscal émetteur/client, HT, FODEC, TVA par taux, droit de timbre, TTC,
 * et, si la facture a été « validée » par le simulateur TTN, le QR et la référence TTN
 * accompagnés de la mention « Mode simulation — non valable fiscalement ».
 *
 * Mise en page autonome (hors layout (dashboard) : pas de barre latérale). Lance window.print()
 * UNE seule fois après chargement (désactivable avec ?autoprint=0). Aucune navigation automatique :
 * le bouton « Retour » ne fait rien tant qu'on ne clique pas dessus.
 *
 * Paramètres de documents (Tenant.settings.documents) : modèle 1 « classique » (défaut, mise en page
 * historique) ou modèle 2 « moderne », cachet / signature, montant en toutes lettres (dinars et millimes)
 * et langue du document (fr / ar, dir="rtl") indépendante de la langue de l'interface.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { NextIntlClientProvider, useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/routing'
import { fetchWithTimeout } from '@/lib/fetch-timeout'
import { DEFAULT_DOCUMENT_SETTINGS, readDocumentSettings, type DocumentSettings } from '@/lib/commercial/document-settings'
import { amountStatement } from '@/lib/commercial/amount-in-words'

/* eslint-disable @typescript-eslint/no-explicit-any */
interface EStatus { step: string; referenceTTN: string | null; qrDataUrl: string | null; acceptedAt: string | null }

export default function PrintInvoicePage() {
  const t = useTranslations('EInvoice.print')
  const te = useTranslations('EInvoice')
  const locale = useLocale()
  const params = useParams()
  const id = params.id as string
  const printedRef = useRef(false)
  const [invoice, setInvoice] = useState<any>(null)
  const [estatus, setEstatus] = useState<EStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [docSettings, setDocSettings] = useState<DocumentSettings>(DEFAULT_DOCUMENT_SETTINGS)
  /** Messages de la langue du document quand elle diffère de celle de l'interface */
  const [docMessages, setDocMessages] = useState<Record<string, unknown> | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [inv, es, ds] = await Promise.all([
          fetchWithTimeout(`/api/commercial/invoices?id=${encodeURIComponent(id)}`, {}, 20_000),
          fetchWithTimeout(`/api/commercial/invoices/${encodeURIComponent(id)}/einvoice`, {}, 20_000).catch(() => null),
          fetchWithTimeout('/api/commercial/document-settings', {}, 20_000).catch(() => null),
        ])
        if (!inv.ok) throw new Error((await inv.json().catch(() => null))?.error || t('not_found'))
        const data = await inv.json()
        const st = es && es.ok ? await es.json() : null
        // Paramètres de documents : route dédiée, sinon Tenant.settings joint à la facture (lecture tolérante)
        const settings = readDocumentSettings({ documents: ds && ds.ok ? await ds.json().catch(() => null) : data?.tenant?.settings?.documents })
        const lang = settings.documentLanguage === 'auto' ? locale : settings.documentLanguage
        let msgs: Record<string, unknown> | null = null
        if (lang !== locale) {
          const all = (lang === 'ar' ? await import('../../../../../../messages/ar.json') : await import('../../../../../../messages/fr.json')).default as Record<string, unknown>
          msgs = { EInvoice: all.EInvoice, CommercialPlus: all.CommercialPlus }
        }
        if (!cancelled) { setInvoice(data); setEstatus(st); setDocSettings(settings); setDocMessages(msgs); setReady(true) }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : t('not_found'))
      }
    })()
    return () => { cancelled = true }
  }, [id, t, locale])

  // Impression automatique : une seule fois par chargement (garde useRef, y compris en StrictMode)
  useEffect(() => {
    if (!ready || printedRef.current) return
    if (new URLSearchParams(window.location.search).get('autoprint') === '0') return
    const timer = setTimeout(() => {
      if (printedRef.current) return
      printedRef.current = true
      window.print()
    }, 500)
    return () => clearTimeout(timer)
  }, [ready])

  if (error) {
    return (
      <div className="p-8 space-y-4">
        <p className="text-red-600 font-bold">{error}</p>
        <Link href={`/commercial/invoices/${encodeURIComponent(id)}`} className="inline-block px-4 py-2 rounded-xl border border-stone-300 text-sm font-bold">{t('back')}</Link>
      </div>
    )
  }
  if (!invoice) return <p className="p-8 text-stone-500">{t('loading')}</p>

  const docLang = docSettings.documentLanguage === 'auto' ? locale : docSettings.documentLanguage
  const doc = <InvoiceDocument invoice={invoice} estatus={estatus} settings={docSettings} lang={docLang} />
  const backHref = `/commercial/invoices/${encodeURIComponent(id)}`

  return (
    <div className="min-h-screen bg-stone-100 print:bg-white text-stone-900">
      <style>{`@page { size: A4; margin: 14mm; } @media print { .no-print { display: none !important; } body { background: #fff; } body * { visibility: hidden; } #print-invoice, #print-invoice * { visibility: visible; } #print-invoice { position: absolute; inset: 0 auto auto 0; width: 100%; } }`}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 bg-white border-b border-stone-200 px-6 py-3">
        <div className="flex items-center gap-3">
          <Link href={backHref} className="px-4 py-2 rounded-xl border border-stone-300 text-stone-700 text-sm font-bold hover:bg-stone-50">← {t('back')}</Link>
          <p className="text-sm font-bold text-stone-600">{t('toolbar', { number: invoice.number })}</p>
        </div>
        <button type="button" onClick={() => window.print()} className="px-4 py-2 rounded-xl bg-teal-600 text-white text-sm font-black">{t('print_button')}</button>
      </div>

      {docMessages ? (
        <NextIntlClientProvider locale={docLang} messages={docMessages} timeZone="Africa/Tunis">
          {doc}
        </NextIntlClientProvider>
      ) : doc}
    </div>
  )
}

// ─── Document imprimé (rendu dans la langue du document) ────

function InvoiceDocument({ invoice, estatus, settings, lang }: { invoice: any; estatus: EStatus | null; settings: DocumentSettings; lang: string }) {
  const t = useTranslations('EInvoice.print')
  const te = useTranslations('EInvoice')
  const tp = useTranslations('CommercialPlus')
  const nf = useMemo(() => new Intl.NumberFormat(lang === 'ar' ? 'ar-TN' : 'fr-TN', { minimumFractionDigits: 3, maximumFractionDigits: 3 }), [lang])
  const money = (v: unknown) => `${nf.format(Number(v || 0))} TND`
  const date = (v: unknown) => (v ? new Date(String(v)).toLocaleDateString('fr-TN', { timeZone: 'Africa/Tunis' }) : '—')

  const vatByRate = useMemo(() => {
    const m = new Map<number, { base: number; amount: number }>()
    for (const it of invoice?.items || []) {
      const rate = Number(it.vatRate || 0)
      const cur = m.get(rate) ?? { base: 0, amount: 0 }
      cur.base += Number(it.totalHT || 0) + Number(it.fodecAmount || 0)
      cur.amount += Number(it.vatAmount || 0)
      m.set(rate, cur)
    }
    return [...m.entries()].sort((a, b) => b[0] - a[0])
  }, [invoice])

  const isCredit = /CREDIT|AVOIR/i.test(invoice.type || '')
  const validated = estatus?.step === 'validated' && estatus.referenceTTN
  const tenant = invoice.tenant || {}
  const client = invoice.client || {}
  const rib: string | null = typeof tenant.settings?.company?.rib === 'string' && tenant.settings.company.rib ? tenant.settings.company.rib : null
  const dir = lang === 'ar' ? 'rtl' : 'ltr'
  const stamp = settings.printStamp && settings.stampImage ? settings.stampImage : null
  // Montant en toutes lettres (dinars et millimes) en français ou en arabe ; sinon (ou interface anglaise) phrase historique
  const wordsLang = lang === 'ar' ? 'ar' : lang === 'fr' ? 'fr' : null
  const statement = settings.amountInWords && wordsLang
    ? amountStatement(invoice.totalTTC ?? 0, wordsLang, isCredit ? 'CREDIT_NOTE' : 'INVOICE')
    : t('amount_statement', { amount: money(invoice.totalTTC) })

  if (settings.invoiceTemplate === 'modern') {
    const accent = settings.accentColor
    const address = (o: any) => [o.address, o.zipCode, o.city].filter(Boolean).join(', ')
    return (
      <article id="print-invoice" dir={dir} lang={lang} className="mx-auto my-6 print:my-0 max-w-[210mm] bg-white shadow print:shadow-none text-[12px] leading-relaxed overflow-hidden [print-color-adjust:exact]">
        <div style={{ backgroundColor: accent }} className="h-2" />
        <div className="p-10 print:p-0 print:pt-4">
          <header className="flex justify-between items-start gap-6">
            <div>
              <p className="text-3xl font-black tracking-tight" style={{ color: accent }}>{isCredit ? t('credit_note') : t('invoice')}</p>
              <p className="mt-1 font-mono font-bold text-[13px]">N° {invoice.number}</p>
              <div className="mt-2 flex gap-6 text-stone-600">
                <p><span className="block text-[10px] uppercase tracking-widest text-stone-400">{t('date')}</span>{date(invoice.date)}</p>
                {invoice.dueDate && <p><span className="block text-[10px] uppercase tracking-widest text-stone-400">{t('due_date')}</span>{date(invoice.dueDate)}</p>}
              </div>
            </div>
            <div className="text-end">
              <p className="text-lg font-black">{tenant.name}</p>
              <p className="text-stone-600">{address(tenant)}</p>
              {tenant.phone && <p className="text-stone-600">{t('phone')} : {tenant.phone}</p>}
              {tenant.email && <p className="text-stone-600">{tenant.email}</p>}
              <p className="mt-1">{t('mf')} : <span className="font-mono font-bold">{tenant.matriculeFiscal || '—'}</span></p>
            </div>
          </header>

          <section className="mt-8 grid grid-cols-2 gap-6">
            <div className="rounded-lg p-4" style={{ backgroundColor: `${accent}14` }}>
              <p className="text-[10px] font-black uppercase tracking-widest" style={{ color: accent }}>{tp('print.billed_to')}</p>
              <p className="mt-1 text-[14px] font-black">{client.name}</p>
              <p className="text-stone-600">{address(client)}</p>
              <p>{t('client_mf')} : <span className="font-mono">{client.matriculeFiscal || '—'}</span></p>
            </div>
            <div className="rounded-lg p-4 border border-stone-200">
              <p className="text-[10px] font-black uppercase tracking-widest text-stone-400">{t('total_ttc')}</p>
              <p className="mt-1 text-2xl font-black font-mono" style={{ color: accent }}>{money(invoice.totalTTC)}</p>
              {rib && <p className="mt-1 text-stone-600">{t('rib')} : <span className="font-mono">{rib}</span></p>}
            </div>
          </section>

          <table className="mt-8 w-full border-collapse">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-white" style={{ backgroundColor: accent }}>
                <th className="px-3 py-2 text-start">{t('designation')}</th>
                <th className="px-3 py-2">{t('qty')}</th>
                <th className="px-3 py-2 text-end">{t('unit_price_ht')}</th>
                <th className="px-3 py-2">{t('vat_rate')}</th>
                <th className="px-3 py-2 text-end">{t('fodec')}</th>
                <th className="px-3 py-2 text-end">{t('total_ht')}</th>
              </tr>
            </thead>
            <tbody>
              {(invoice.items || []).map((it: any, i: number) => (
                <tr key={it.id || i} className="border-b border-stone-200 even:bg-stone-50">
                  <td className="px-3 py-2">{it.description}</td>
                  <td className="px-3 py-2 text-center font-mono">{Number(it.quantity)} {it.unit && it.unit !== 'EA' ? it.unit : ''}</td>
                  <td className="px-3 py-2 text-end font-mono">{nf.format(Number(it.unitPriceHT || 0))}</td>
                  <td className="px-3 py-2 text-center">{Number(it.vatRate || 0)} %</td>
                  <td className="px-3 py-2 text-end font-mono">{Number(it.fodecAmount || 0) ? nf.format(Number(it.fodecAmount)) : '—'}</td>
                  <td className="px-3 py-2 text-end font-mono">{nf.format(Number(it.totalHT || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <section className="mt-6 grid grid-cols-2 gap-8 items-start">
            <div className="space-y-3">
              {vatByRate.length > 0 && (
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="text-[10px] uppercase text-stone-500 border-b border-stone-300">
                      <th className="px-2 py-1 text-start">{t('vat_rate')}</th>
                      <th className="px-2 py-1 text-end">{t('vat_base')}</th>
                      <th className="px-2 py-1 text-end">{t('vat_amount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vatByRate.map(([rate, v]) => (
                      <tr key={rate} className="border-b border-stone-100">
                        <td className="px-2 py-1">{rate} %</td>
                        <td className="px-2 py-1 text-end font-mono">{nf.format(v.base)}</td>
                        <td className="px-2 py-1 text-end font-mono">{nf.format(v.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {stamp && (
                <div className="pt-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-stone-500">{tp('print.stamp_label')}</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={stamp} alt={tp('print.stamp_label')} className="mt-1 max-h-28 max-w-[14rem] object-contain" />
                </div>
              )}
            </div>
            <table className="w-full border-collapse">
              <tbody>
                <tr><td className="px-2 py-1 text-stone-600">{t('total_ht')}</td><td className="px-2 py-1 text-end font-mono">{money(invoice.subtotalHT)}</td></tr>
                <tr><td className="px-2 py-1 text-stone-600">{t('fodec')}</td><td className="px-2 py-1 text-end font-mono">{money(invoice.totalFodec)}</td></tr>
                <tr><td className="px-2 py-1 text-stone-600">{t('total_vat')}</td><td className="px-2 py-1 text-end font-mono">{money(invoice.totalVAT)}</td></tr>
                <tr><td className="px-2 py-1 text-stone-600">{t('timbre')}</td><td className="px-2 py-1 text-end font-mono">{money(invoice.timbreFiscal ?? 1)}</td></tr>
                <tr className="font-black text-[14px] text-white" style={{ backgroundColor: accent }}>
                  <td className="px-2 py-2">{t('total_ttc')}</td><td className="px-2 py-2 text-end font-mono">{money(invoice.totalTTC)}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <p className="mt-6 text-[11px] font-bold">{statement}</p>
          <p className="mt-1 text-[10px] text-stone-500">{t('legal_mentions')}</p>
          {invoice.notes && <p className="mt-4 text-[11px]"><span className="font-bold">{t('notes')} :</span> {invoice.notes}</p>}

          {validated && (
            <section className="mt-6 flex items-center gap-4 border border-orange-300 rounded p-3">
              {estatus?.qrDataUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={estatus.qrDataUrl} alt={te('qr_alt')} className="w-24 h-24" />
              )}
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-stone-500">{t('ttn_reference')}</p>
                <p className="font-mono font-black">{estatus?.referenceTTN}</p>
                {estatus?.acceptedAt && <p>{t('ttn_date')} : {new Date(estatus.acceptedAt).toLocaleString('fr-TN', { timeZone: 'Africa/Tunis' })}</p>}
                <p className="font-black text-orange-700">{te('simulation_banner')}</p>
              </div>
            </section>
          )}

          <footer className="mt-8 border-t-2 pt-2 text-[10px] text-stone-500 text-center" style={{ borderColor: accent }}>
            {tenant.name} — {t('mf')} {tenant.matriculeFiscal || '—'}{tenant.address ? ` — ${address(tenant)}` : ''}{tenant.phone ? ` — ${tenant.phone}` : ''}{rib ? ` — ${t('rib')} ${rib}` : ''}
          </footer>
        </div>
      </article>
    )
  }

  // Modèle 1 « classique » (défaut) : mise en page historique
  return (
      <article id="print-invoice" dir={dir} lang={lang} className="mx-auto my-6 print:my-0 max-w-[210mm] bg-white shadow print:shadow-none p-10 print:p-0 text-[12px] leading-relaxed">
        <header className="flex justify-between gap-6 border-b-2 border-stone-800 pb-4">
          <div>
            <p className="text-lg font-black">{tenant.name}</p>
            <p>{[tenant.address, tenant.zipCode, tenant.city].filter(Boolean).join(', ')}</p>
            {tenant.phone && <p>{t('phone')} : {tenant.phone}</p>}
            {tenant.email && <p>{tenant.email}</p>}
            <p className="font-bold mt-1">{t('mf')} : <span className="font-mono">{tenant.matriculeFiscal || '—'}</span></p>
            {rib && <p>{t('rib')} : <span className="font-mono">{rib}</span></p>}
          </div>
          <div className="text-end">
            <p className="text-2xl font-black uppercase">{isCredit ? t('credit_note') : t('invoice')}</p>
            <p className="font-mono font-bold">N° {invoice.number}</p>
            <p>{t('date')} : {date(invoice.date)}</p>
            {invoice.dueDate && <p>{t('due_date')} : {date(invoice.dueDate)}</p>}
          </div>
        </header>

        <section className="mt-4 grid grid-cols-2 gap-6">
          <div />
          <div className="border border-stone-300 rounded p-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-stone-500">{t('client')}</p>
            <p className="font-black">{client.name}</p>
            <p>{[client.address, client.zipCode, client.city].filter(Boolean).join(', ')}</p>
            <p>{t('client_mf')} : <span className="font-mono">{client.matriculeFiscal || '—'}</span></p>
          </div>
        </section>

        <table className="mt-6 w-full border-collapse">
          <thead>
            <tr className="bg-stone-100 text-[10px] uppercase">
              <th className="border border-stone-300 px-2 py-1 text-start">{t('designation')}</th>
              <th className="border border-stone-300 px-2 py-1">{t('qty')}</th>
              <th className="border border-stone-300 px-2 py-1 text-end">{t('unit_price_ht')}</th>
              <th className="border border-stone-300 px-2 py-1">{t('vat_rate')}</th>
              <th className="border border-stone-300 px-2 py-1 text-end">{t('fodec')}</th>
              <th className="border border-stone-300 px-2 py-1 text-end">{t('total_ht')}</th>
            </tr>
          </thead>
          <tbody>
            {(invoice.items || []).map((it: any, i: number) => (
              <tr key={it.id || i}>
                <td className="border border-stone-300 px-2 py-1">{it.description}</td>
                <td className="border border-stone-300 px-2 py-1 text-center font-mono">{Number(it.quantity)} {it.unit && it.unit !== 'EA' ? it.unit : ''}</td>
                <td className="border border-stone-300 px-2 py-1 text-end font-mono">{nf.format(Number(it.unitPriceHT || 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-center">{Number(it.vatRate || 0)} %</td>
                <td className="border border-stone-300 px-2 py-1 text-end font-mono">{Number(it.fodecAmount || 0) ? nf.format(Number(it.fodecAmount)) : '—'}</td>
                <td className="border border-stone-300 px-2 py-1 text-end font-mono">{nf.format(Number(it.totalHT || 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="mt-4 grid grid-cols-2 gap-6 items-start">
          <div>
            {vatByRate.length > 0 && (
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-stone-100 uppercase text-[10px]">
                    <th className="border border-stone-300 px-2 py-1">{t('vat_rate')}</th>
                    <th className="border border-stone-300 px-2 py-1 text-end">{t('vat_base')}</th>
                    <th className="border border-stone-300 px-2 py-1 text-end">{t('vat_amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {vatByRate.map(([rate, v]) => (
                    <tr key={rate}>
                      <td className="border border-stone-300 px-2 py-1 text-center">{rate} %</td>
                      <td className="border border-stone-300 px-2 py-1 text-end font-mono">{nf.format(v.base)}</td>
                      <td className="border border-stone-300 px-2 py-1 text-end font-mono">{nf.format(v.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <table className="w-full border-collapse">
            <tbody>
              <tr><td className="px-2 py-1">{t('total_ht')}</td><td className="px-2 py-1 text-end font-mono">{money(invoice.subtotalHT)}</td></tr>
              <tr><td className="px-2 py-1">{t('fodec')}</td><td className="px-2 py-1 text-end font-mono">{money(invoice.totalFodec)}</td></tr>
              <tr><td className="px-2 py-1">{t('total_vat')}</td><td className="px-2 py-1 text-end font-mono">{money(invoice.totalVAT)}</td></tr>
              <tr><td className="px-2 py-1">{t('timbre')}</td><td className="px-2 py-1 text-end font-mono">{money(invoice.timbreFiscal ?? 1)}</td></tr>
              <tr className="border-t-2 border-stone-800 font-black text-[14px]"><td className="px-2 py-1">{t('total_ttc')}</td><td className="px-2 py-1 text-end font-mono">{money(invoice.totalTTC)}</td></tr>
            </tbody>
          </table>
        </section>

        <p className="mt-4 text-[11px]">
          {statement}
        </p>
        <p className="mt-1 text-[10px] text-stone-500">{t('legal_mentions')}</p>

        {invoice.notes && <p className="mt-4 text-[11px]"><span className="font-bold">{t('notes')} :</span> {invoice.notes}</p>}

        {stamp && (
          <section className="mt-6 flex justify-end">
            <div className="w-56 text-center">
              <p className="text-[10px] font-black uppercase tracking-widest text-stone-500">{tp('print.stamp_label')}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={stamp} alt={tp('print.stamp_label')} className="mx-auto mt-1 max-h-28 max-w-full object-contain" />
            </div>
          </section>
        )}

        {validated && (
          <section className="mt-6 flex items-center gap-4 border border-orange-300 rounded p-3">
            {estatus?.qrDataUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={estatus.qrDataUrl} alt={te('qr_alt')} className="w-24 h-24" />
            )}
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-stone-500">{t('ttn_reference')}</p>
              <p className="font-mono font-black">{estatus?.referenceTTN}</p>
              {estatus?.acceptedAt && <p>{t('ttn_date')} : {new Date(estatus.acceptedAt).toLocaleString('fr-TN', { timeZone: 'Africa/Tunis' })}</p>}
              <p className="font-black text-orange-700">{te('simulation_banner')}</p>
            </div>
          </section>
        )}

        <footer className="mt-8 border-t border-stone-300 pt-2 text-[10px] text-stone-500 text-center">
          {tenant.name} — {t('mf')} {tenant.matriculeFiscal || '—'}{tenant.address ? ` — ${[tenant.address, tenant.zipCode, tenant.city].filter(Boolean).join(', ')}` : ''}{tenant.phone ? ` — ${tenant.phone}` : ''}{rib ? ` — ${t('rib')} ${rib}` : ''}
        </footer>
      </article>
  )
}
