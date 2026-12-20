/**
 * Logique pure « Commercial+ » (parité Triodax) : montant en lettres, statuts de suivi, listes de prix,
 * bons de sortie, devis fournisseurs, paramètres de documents, tableau de bord, erreurs de schéma.
 */
import {
  amountInWords, amountInWordsAr, amountInWordsFr, amountStatement, integerToArabicWords, integerToFrenchWords, splitDinars,
} from '@/lib/commercial/amount-in-words'
import {
  availableActions, countByTab, groupByMonth, invoiceTracking, isPastDue, matchesTab, monthKey, quoteTracking,
  remainingAmount, resolveStatusAction, settledAmount, trackingStatus,
} from '@/lib/commercial/document-status'
import { EMPTY_PRICING, applyPricingToLines, priceForProduct, validatePriceRule, type ClientPricing } from '@/lib/commercial/price-list'
import { STOCK_EXIT_REASONS, STOCK_EXIT_REASON_FR, aggregateExitLines, exitTotalCost, isStockExitReason } from '@/lib/commercial/stock-exit'
import {
  canConvertSupplierQuote, canEditSupplierQuote, resolveSupplierQuoteAction, supplierQuoteActions, supplierQuoteTotals,
} from '@/lib/commercial/supplier-quote'
import {
  DEFAULT_DOCUMENT_SETTINGS, DocumentSettingsError, isValidStampImage, mergeDocumentSettings, readDocumentSettings,
} from '@/lib/commercial/document-settings'
import { computeBillingTodo, topClients, type SaleRow } from '@/lib/commercial/billing-dashboard'
import { commercialSchemaDrift } from '@/lib/commercial/api-helpers'

const NOW = new Date('2026-12-20T10:00:00Z')

// ─── Montant en toutes lettres ──────────────────────────────

describe('montant en lettres — français', () => {
  it.each([
    [0, 'zéro'], [1, 'un'], [16, 'seize'], [17, 'dix-sept'], [21, 'vingt et un'], [22, 'vingt-deux'],
    [70, 'soixante-dix'], [71, 'soixante et onze'], [77, 'soixante-dix-sept'], [80, 'quatre-vingts'], [81, 'quatre-vingt-un'],
    [91, 'quatre-vingt-onze'], [100, 'cent'], [101, 'cent un'], [200, 'deux cents'], [280, 'deux cent quatre-vingts'],
    [1000, 'mille'], [2000, 'deux mille'], [80000, 'quatre-vingt mille'], [200000, 'deux cent mille'],
    [1000000, 'un million'], [2500000, 'deux millions cinq cent mille'], [1e9, 'un milliard'],
  ])('%d → %s', (n, words) => {
    expect(integerToFrenchWords(n)).toBe(words)
  })

  it('dinars et millimes (accord, « de » après million exact)', () => {
    expect(amountInWordsFr(1234.567)).toBe('mille deux cent trente-quatre dinars et cinq cent soixante-sept millimes')
    expect(amountInWordsFr(1.001)).toBe('un dinar et un millime')
    expect(amountInWordsFr(0)).toBe('zéro dinar et zéro millime')
    expect(amountInWordsFr(2000000)).toBe('deux millions de dinars et zéro millime')
    expect(amountInWordsFr('15.5')).toBe('quinze dinars et cinq cents millimes')
  })

  it('arrondi au millime et valeur absolue', () => {
    expect(splitDinars(10.0005)).toEqual({ dinars: 10, millimes: 1 })
    expect(splitDinars(-3.25)).toEqual({ dinars: 3, millimes: 250 })
    expect(splitDinars('abc')).toEqual({ dinars: 0, millimes: 0 })
    expect(splitDinars(0.9999)).toEqual({ dinars: 1, millimes: 0 })
  })
})

describe('montant en lettres — arabe', () => {
  it('nombres', () => {
    expect(integerToArabicWords(0)).toBe('صفر')
    expect(integerToArabicWords(11)).toBe('أحد عشر')
    expect(integerToArabicWords(25)).toBe('خمسة وعشرون')
    expect(integerToArabicWords(1234)).toBe('ألف ومائتان وأربعة وثلاثون')
    expect(integerToArabicWords(3000)).toBe('ثلاثة آلاف')
    expect(integerToArabicWords(2000000)).toBe('مليونان')
  })

  it('accord du nom compté (دينار / مليم)', () => {
    expect(amountInWordsAr(1.001)).toBe('دينار واحد ومليم واحد')
    expect(amountInWordsAr(2.002)).toBe('ديناران ومليمان')
    expect(amountInWordsAr(3)).toBe('ثلاثة دنانير وصفر مليم')
    expect(amountInWordsAr(15)).toBe('خمسة عشر دينارا وصفر مليم')
    expect(amountInWordsAr(100.1)).toBe('مائة دينار ومائة مليم')
    expect(amountInWordsAr(1234.567)).toBe('ألف ومائتان وأربعة وثلاثون دينارا وخمسمائة وسبعة وستون مليما')
  })

  it('état construit devant le nom (مائتا دينار, ثمانون ألف دينار, مليونا دينار)', () => {
    expect(amountInWordsAr(200)).toBe('مائتا دينار وصفر مليم')
    expect(amountInWordsAr(1200)).toBe('ألف ومائتا دينار وصفر مليم')
    expect(amountInWordsAr(2000)).toBe('ألفا دينار وصفر مليم')
    expect(amountInWordsAr(80000)).toBe('ثمانون ألف دينار وصفر مليم')
    expect(amountInWordsAr(200000)).toBe('مائتا ألف دينار وصفر مليم')
    expect(amountInWordsAr(2000000)).toBe('مليونا دينار وصفر مليم')
  })

  it('phrase d\'arrêté selon la langue et le type de document', () => {
    expect(amountInWords(5, 'ar')).toBe(amountInWordsAr(5))
    expect(amountInWords(5)).toBe(amountInWordsFr(5))
    expect(amountStatement(1234.567, 'fr')).toBe('Arrêtée la présente facture à la somme de mille deux cent trente-quatre dinars et cinq cent soixante-sept millimes toutes taxes comprises.')
    expect(amountStatement(10, 'fr', 'CREDIT_NOTE')).toMatch(/^Arrêté le présent avoir à la somme de dix dinars/)
    expect(amountStatement(10, 'fr', 'QUOTE')).toMatch(/^Arrêté le présent devis/)
    expect(amountStatement(10, 'ar')).toMatch(/^حُصرت هذه الفاتورة في مبلغ قدره عشرة دنانير/)
    expect(amountStatement(10, 'ar', 'CREDIT_NOTE')).toMatch(/^حُصر هذا الإشعار الدائن/)
  })
})

// ─── Statuts de suivi ───────────────────────────────────────

describe('statuts de suivi des documents', () => {
  const inv = (o: Partial<Parameters<typeof invoiceTracking>[0]>) => ({ type: 'INVOICE', status: 'SENT', totalTTC: 100, amountSettled: 0, dueDate: null, ...o })

  it('échéance dépassée = strictement avant aujourd\'hui', () => {
    expect(isPastDue('2026-12-19', NOW)).toBe(true)
    expect(isPastDue('2026-12-20', NOW)).toBe(false)
    expect(isPastDue(null, NOW)).toBe(false)
    expect(isPastDue('nope', NOW)).toBe(false)
  })

  it('factures : payée, partielle, échue, envoyée, à envoyer, annulée', () => {
    expect(invoiceTracking(inv({ status: 'PAID' }), NOW)).toBe('PAID')
    expect(invoiceTracking(inv({ amountSettled: 100 }), NOW)).toBe('PAID')
    expect(invoiceTracking(inv({ amountSettled: 40 }), NOW)).toBe('PARTIALLY_PAID')
    expect(invoiceTracking(inv({ amountSettled: 40, dueDate: '2026-12-01' }), NOW)).toBe('OVERDUE')
    expect(invoiceTracking(inv({}), NOW)).toBe('SENT')
    expect(invoiceTracking(inv({ status: 'CONFIRMED' }), NOW)).toBe('PENDING')
    expect(invoiceTracking(inv({ status: 'DRAFT', dueDate: '2020-01-01' }), NOW)).toBe('DRAFT')
    expect(invoiceTracking(inv({ status: 'REJECTED' }), NOW)).toBe('CANCELLED')
  })

  it('montants soldés / restants', () => {
    expect(settledAmount(inv({ status: 'PAID', amountSettled: 0 }))).toBe(100)
    expect(settledAmount(inv({ amountSettled: 150 }))).toBe(100)
    expect(remainingAmount(inv({ amountSettled: 33.333 }))).toBe(66.667)
  })

  it('devis : expiré, accepté (converti), envoyé', () => {
    const q = (o: object) => ({ type: 'QUOTE', status: 'SENT', dueDate: null, ...o })
    expect(quoteTracking(q({ dueDate: '2026-12-01' }), NOW)).toBe('EXPIRED')
    expect(quoteTracking(q({ status: 'CONFIRMED', dueDate: '2026-12-01' }), NOW)).toBe('ACCEPTED')
    expect(quoteTracking(q({}), NOW)).toBe('SENT')
    expect(quoteTracking(q({ status: 'SUBMITTED' }), NOW)).toBe('PENDING')
    expect(trackingStatus({ type: 'ORDER', status: 'CONFIRMED' }, NOW)).toBe('CONFIRMED')
  })

  it('onglets non exclusifs : une facture échue partiellement payée figure dans deux onglets', () => {
    const d = inv({ amountSettled: 40, dueDate: '2026-12-01' })
    expect(matchesTab(d, 'PARTIALLY_PAID', NOW)).toBe(true)
    expect(matchesTab(d, 'OVERDUE', NOW)).toBe(true)
    expect(matchesTab(d, 'SENT', NOW)).toBe(true)
    expect(matchesTab(d, 'PAID', NOW)).toBe(false)
    expect(matchesTab(d, 'ALL', NOW)).toBe(true)
    const counts = countByTab([d, inv({ status: 'PAID' })], ['PAID', 'OVERDUE'], NOW)
    expect(counts).toEqual({ ALL: 2, PAID: 1, OVERDUE: 1 })
  })

  it('regroupement par mois (du plus récent au plus ancien)', () => {
    expect(monthKey('2026-03-15')).toBe('2026-03')
    expect(monthKey(null)).toBe('—')
    const groups = groupByMonth([
      { type: 'INVOICE', status: 'PAID', totalTTC: 10.1, date: '2026-01-05' },
      { type: 'INVOICE', status: 'PAID', totalTTC: 5, date: '2026-03-01' },
      { type: 'INVOICE', status: 'PAID', totalTTC: 0.2, date: '2026-01-31' },
    ])
    expect(groups.map(g => [g.key, g.count, g.totalTTC])).toEqual([['2026-03', 1, 5], ['2026-01', 2, 10.3]])
  })

  it('transitions manuelles', () => {
    expect(resolveStatusAction('QUOTE', 'SENT', 'ACCEPT')).toEqual({ ok: true, to: 'ACCEPTED' })
    expect(resolveStatusAction('QUOTE', 'CONFIRMED', 'REJECT')).toEqual({ ok: false, message: 'Devis déjà converti : statut figé' })
    expect(resolveStatusAction('INVOICE', 'PENDING', 'MARK_SENT')).toEqual({ ok: true, to: 'SENT' })
    expect(resolveStatusAction('INVOICE', 'SENT', 'CANCEL').ok).toBe(false)
    expect(resolveStatusAction('QUOTE', 'SENT', 'FOO').ok).toBe(false)
    expect(availableActions('QUOTE', 'REJECTED')).toEqual(['CANCEL', 'REOPEN'])
    expect(availableActions('CREDIT_NOTE', 'PENDING')).toEqual([])
  })
})

// ─── Listes de prix ─────────────────────────────────────────

describe('listes de prix', () => {
  const pricing: ClientPricing = {
    ...EMPTY_PRICING, groupId: 'g', groupName: 'Grossistes', priceListId: 'pl', priceListName: 'Gros', defaultDiscount: 5,
    items: { p1: { price: 8.5, discount: null }, p2: { price: null, discount: 12 }, p3: { price: 7, discount: 150 } },
  }

  it('prix spécifique, remise article, remise globale, aucune liste', () => {
    expect(priceForProduct('p1', 10, pricing)).toEqual({ unitPriceHT: 8.5, discount: 0, source: 'LIST_PRICE' })
    expect(priceForProduct('p2', 10, pricing)).toEqual({ unitPriceHT: 10, discount: 12, source: 'LIST_DISCOUNT' })
    expect(priceForProduct('p3', 10, pricing)).toEqual({ unitPriceHT: 7, discount: 100, source: 'LIST_PRICE' })
    expect(priceForProduct('p9', 10, pricing)).toEqual({ unitPriceHT: 10, discount: 5, source: 'DEFAULT_DISCOUNT' })
    expect(priceForProduct('p1', 10, EMPTY_PRICING)).toEqual({ unitPriceHT: 10, discount: 0, source: 'NONE' })
    expect(priceForProduct('p1', 10, null)).toEqual({ unitPriceHT: 10, discount: 0, source: 'NONE' })
    expect(priceForProduct('p9', -3, { ...pricing, defaultDiscount: 0 })).toEqual({ unitPriceHT: 0, discount: 0, source: 'NONE' })
  })

  it('application aux lignes : lignes libres et articles hors catalogue inchangés', () => {
    const lines = [
      { productId: 'p1', unitPriceHT: 10, discount: 0, description: 'A' },
      { productId: '', unitPriceHT: 3, discount: 2, description: 'libre' },
      { productId: 'pX', unitPriceHT: 4, discount: 0, description: 'inconnu' },
      { productId: 'p9', unitPriceHT: 99, discount: 0, description: 'B' },
    ]
    const out = applyPricingToLines(lines, { p1: 10, p9: 20 }, pricing)
    expect(out).toEqual([
      { productId: 'p1', unitPriceHT: 8.5, discount: 0, description: 'A' },
      lines[1],
      lines[2],
      { productId: 'p9', unitPriceHT: 20, discount: 5, description: 'B' },
    ])
    // sans liste : retour au prix catalogue sans remise
    expect(applyPricingToLines(out, { p1: 10, p9: 20 }, EMPTY_PRICING)[0]).toMatchObject({ unitPriceHT: 10, discount: 0 })
  })

  it('validation d\'une règle', () => {
    expect(validatePriceRule({})).toBe('Prix ou remise requis')
    expect(validatePriceRule({ price: '', discount: '' })).toBe('Prix ou remise requis')
    expect(validatePriceRule({ price: -1 })).toBe('Prix invalide')
    expect(validatePriceRule({ discount: 101 })).toBe('Remise invalide (0 à 100 %)')
    expect(validatePriceRule({ price: '12.5' })).toBeNull()
    expect(validatePriceRule({ discount: 0 })).toBeNull()
  })
})

// ─── Bons de sortie ─────────────────────────────────────────

describe('bons de sortie', () => {
  it('motifs', () => {
    expect(STOCK_EXIT_REASONS).toEqual(['DONATION', 'BREAKAGE', 'INTERNAL_USE', 'LOSS', 'SAMPLE', 'OTHER'])
    for (const r of STOCK_EXIT_REASONS) expect(STOCK_EXIT_REASON_FR[r]).toBeTruthy()
    expect(isStockExitReason('BREAKAGE')).toBe(true)
    expect(isStockExitReason('SALE')).toBe(false)
  })

  it('regroupement des quantités par article (ordre stable, quantités nulles écartées)', () => {
    expect(aggregateExitLines([
      { productId: 'b', quantity: 1.1 }, { productId: 'a', quantity: 2 }, { productId: 'b', quantity: 0.2 },
      { productId: '', quantity: 5 }, { productId: 'c', quantity: 0 },
    ])).toEqual([{ productId: 'a', quantity: 2 }, { productId: 'b', quantity: 1.3 }])
  })

  it('coût total au millime', () => {
    expect(exitTotalCost([{ quantity: 3, unitCost: 1.111 }, { quantity: 0.5, unitCost: 2.5 }])).toBe(4.583)
    expect(exitTotalCost([])).toBe(0)
  })
})

// ─── Devis fournisseurs ─────────────────────────────────────

describe('devis fournisseurs', () => {
  it('transitions', () => {
    expect(resolveSupplierQuoteAction('DRAFT', 'MARK_SENT')).toEqual({ ok: true, to: 'SENT' })
    expect(resolveSupplierQuoteAction('SENT', 'MARK_RECEIVED')).toEqual({ ok: true, to: 'RECEIVED' })
    expect(resolveSupplierQuoteAction('CONVERTED', 'CANCEL')).toEqual({ ok: false, message: 'Devis fournisseur déjà converti en commande' })
    expect(resolveSupplierQuoteAction('ACCEPTED', 'MARK_SENT').ok).toBe(false)
    expect(resolveSupplierQuoteAction('DRAFT', 'NOPE').ok).toBe(false)
    expect(supplierQuoteActions('CANCELLED')).toEqual(['REOPEN'])
  })

  it('conversion et modification', () => {
    expect(canConvertSupplierQuote('ACCEPTED')).toBe(true)
    expect(canConvertSupplierQuote('REJECTED')).toBe(false)
    expect(canEditSupplierQuote('RECEIVED')).toBe(true)
    expect(canEditSupplierQuote('ACCEPTED')).toBe(false)
  })

  it('totaux HT / TVA / TTC au millime, TVA par ligne', () => {
    const t = supplierQuoteTotals([{ quantity: 3, unitPrice: 1.333, vatRate: 19 }, { quantity: 1, unitPrice: 10, vatRate: 7 }, { quantity: 2, unitPrice: 5 }])
    expect(t.lines).toEqual([{ total: 3.999, vat: 0.76 }, { total: 10, vat: 0.7 }, { total: 10, vat: 0 }])
    expect(t).toMatchObject({ subtotal: 23.999, taxAmount: 1.46, total: 25.459 })
  })
})

// ─── Paramètres de documents ────────────────────────────────

describe('paramètres de documents', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo='

  it('lecture tolérante : défauts = comportement historique', () => {
    expect(readDocumentSettings(null)).toEqual(DEFAULT_DOCUMENT_SETTINGS)
    expect(DEFAULT_DOCUMENT_SETTINGS).toMatchObject({ numberFormat: 'PREFIX_YEAR_SEQ', invoiceTemplate: 'classic', documentLanguage: 'auto', stampImage: null })
    expect(readDocumentSettings({ documents: { numberFormat: 'X', invoiceTemplate: 'fancy', stampImage: 'http://x', accentColor: 'red', printStamp: 'yes' } }))
      .toEqual(DEFAULT_DOCUMENT_SETTINGS)
    expect(readDocumentSettings({ stock: {}, documents: { numberFormat: 'YEARSEQ', invoiceTemplate: 'modern', documentLanguage: 'ar', stampImage: PNG, amountInWords: false } }))
      .toMatchObject({ numberFormat: 'YEARSEQ', invoiceTemplate: 'modern', documentLanguage: 'ar', stampImage: PNG, amountInWords: false })
  })

  it('cachet : data URL d\'image seulement, taille bornée', () => {
    expect(isValidStampImage(PNG)).toBe(true)
    expect(isValidStampImage('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
    expect(isValidStampImage('data:image/png;base64,' + 'A'.repeat(400_001))).toBe(false)
  })

  it('mise à jour partielle validée, champ fautif signalé', () => {
    const next = mergeDocumentSettings(DEFAULT_DOCUMENT_SETTINGS, { numberFormat: 'PREFIX_SEQ', stampImage: PNG, accentColor: '#112233' })
    expect(next).toMatchObject({ numberFormat: 'PREFIX_SEQ', stampImage: PNG, accentColor: '#112233', invoiceTemplate: 'classic' })
    expect(mergeDocumentSettings(next, { stampImage: null }).stampImage).toBeNull()
    expect(mergeDocumentSettings(next, { stampImage: '' }).stampImage).toBeNull()
    const fail = (patch: Record<string, unknown>) => { try { mergeDocumentSettings(DEFAULT_DOCUMENT_SETTINGS, patch); return null } catch (e) { return e } }
    for (const [patch, field] of [
      [{ numberFormat: 'X' }, 'numberFormat'], [{ invoiceTemplate: 3 }, 'invoiceTemplate'], [{ stampImage: 'x' }, 'stampImage'],
      [{ printStamp: 'oui' }, 'printStamp'], [{ amountInWords: 1 }, 'amountInWords'], [{ documentLanguage: 'en' }, 'documentLanguage'],
      [{ accentColor: '#fff' }, 'accentColor'],
    ] as Array<[Record<string, unknown>, string]>) {
      const e = fail(patch)
      expect(e).toBeInstanceOf(DocumentSettingsError)
      expect((e as DocumentSettingsError).field).toBe(field)
    }
  })
})

// ─── Tableau de bord facturation ────────────────────────────

describe('tableau de bord facturation', () => {
  const sale = (o: Partial<SaleRow> & { subtotalHT?: number }): SaleRow & { subtotalHT?: number } => ({
    id: Math.random().toString(36).slice(2), number: 'N', type: 'INVOICE', status: 'SENT', totalTTC: 119, subtotalHT: 100,
    amountSettled: 0, clientId: 'c1', clientName: 'Alpha', date: '2026-12-01', dueDate: null, ...o,
  })

  it('bloc « À faire »', () => {
    const sales = [
      sale({ number: 'F1', dueDate: '2026-12-10', amountSettled: 19 }), // échue, reste 100
      sale({ number: 'F2' }),                                           // impayée non échue
      sale({ number: 'F3', status: 'PAID' }),
      sale({ number: 'D1', type: 'QUOTE', status: 'SENT', dueDate: '2027-01-10' }),
      sale({ number: 'D2', type: 'QUOTE', status: 'SENT', dueDate: '2026-11-01' }), // expiré : exclu
      sale({ number: 'B1', status: 'DRAFT' }),
    ]
    const purchases = [
      { id: 'p1', number: 'FF1', type: 'INVOICE', status: 'VALIDATED', total: 50, supplierName: 'Fourn', date: '2026-12-02' },
      { id: 'p2', number: 'BC1', type: 'ORDER', status: 'DRAFT', total: 30, date: '2026-12-03' },
      { id: 'p3', number: 'FF2', type: 'INVOICE', status: 'PAID', total: 70 },
    ]
    const todo = computeBillingTodo(sales, purchases, { now: NOW, supplierQuoteDrafts: [{ id: 'q', number: 'DF-1', total: 9 }] })
    expect(todo.unpaidInvoices).toMatchObject({ count: 2, amount: 219, overdueCount: 1, overdueAmount: 100 })
    expect(todo.unpaidInvoices.items[0].number).toBe('F2') // trié par date (échéance sinon date)
    expect(todo.supplierInvoicesToPay).toMatchObject({ count: 1, amount: 50 })
    expect(todo.quotesAwaitingAnswer.items.map(i => i.number)).toEqual(['D1'])
    expect(todo.drafts.items.map(i => i.kind).sort()).toEqual(['INVOICE', 'SUPPLIER_ORDER', 'SUPPLIER_QUOTE'])
  })

  it('limite d\'éléments par bloc', () => {
    const sales = Array.from({ length: 8 }, (_, i) => sale({ number: `F${i}` }))
    const todo = computeBillingTodo(sales, [], { now: NOW, limit: 3 })
    expect(todo.unpaidInvoices.count).toBe(8)
    expect(todo.unpaidInvoices.items).toHaveLength(3)
  })

  it('Top clients : CA HT facturé, avoirs déduits, brouillons et annulées exclus', () => {
    const top = topClients([
      sale({ clientId: 'a', clientName: 'A', subtotalHT: 100 }),
      sale({ clientId: 'a', clientName: 'A', subtotalHT: 50, status: 'PAID' }),
      sale({ clientId: 'a', clientName: 'A', type: 'CREDIT_NOTE', subtotalHT: 30, totalTTC: 35.7 }),
      sale({ clientId: 'b', clientName: 'B', subtotalHT: 200, type: 'INVOICE_SERVICE' }),
      sale({ clientId: 'c', clientName: 'C', subtotalHT: 999, status: 'DRAFT' }),
      sale({ clientId: 'd', clientName: 'D', subtotalHT: 999, status: 'CANCELLED' }),
      sale({ clientId: 'e', clientName: 'E', subtotalHT: 999, type: 'QUOTE' }),
      sale({ clientId: 'f', clientName: 'F', type: 'CREDIT_NOTE', subtotalHT: 10 }),
    ])
    expect(top.map(c => [c.clientId, c.revenueHT, c.invoices])).toEqual([['b', 200, 1], ['a', 120, 2]])
    expect(topClients(Array.from({ length: 9 }, (_, i) => sale({ clientId: `x${i}`, subtotalHT: i + 1 }))).length).toBe(5)
  })
})

// ─── Erreurs de schéma ──────────────────────────────────────

describe('dérive schéma / base', () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
  afterAll(() => spy.mockRestore())

  it('P2021 / P2022 → 503 DB_SCHEMA_DRIFT avec la migration à exécuter', async () => {
    const res = commercialSchemaDrift({ code: 'P2021', meta: { table: 'public.StockExit' } })
    expect(res?.status).toBe(503)
    const body = await res!.json()
    expect(body).toMatchObject({ code: 'DB_SCHEMA_DRIFT', migration: 'supabase/migrations/20261218120000_commercial_triodax_parity.sql' })
    expect(body.error).toContain('table manquante public.StockExit')
    const col = await commercialSchemaDrift({ code: 'P2022', meta: { column: 'Invoice.amountSettled' } })!.json()
    expect(col.error).toContain('colonne manquante Invoice.amountSettled')
  })

  it('autres erreurs : null', () => {
    expect(commercialSchemaDrift({ code: 'P2002' })).toBeNull()
    expect(commercialSchemaDrift(new Error('x'))).toBeNull()
    expect(commercialSchemaDrift(null)).toBeNull()
  })
})
