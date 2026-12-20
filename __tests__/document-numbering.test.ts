/**
 * Numérotation des documents : préfixes DF / BS et formats paramétrables (Tenant.settings.documents.numberFormat).
 */
import {
  DEFAULT_NUMBER_FORMAT, NUMBER_FORMATS, documentNumberCapture, documentNumberPattern, documentPrefix,
  formatDocumentNumber, formatUsesYear, isNumberFormat, nextDocumentNumberTx, seriesTypes,
} from '@/lib/document-numbering'

describe('préfixes', () => {
  it('devis fournisseur = DF, bon de sortie = BS, historiques inchangés', () => {
    expect(documentPrefix('SUPPLIER_QUOTE')).toBe('DF')
    expect(documentPrefix('STOCK_EXIT')).toBe('BS')
    expect(documentPrefix('INVOICE')).toBe('FAC')
    expect(documentPrefix('QUOTE')).toBe('DEV')
    expect(documentPrefix('CREDIT_NOTE')).toBe('AV')
  })

  it('FAC regroupe les factures de vente et de service dans une même série', () => {
    expect(seriesTypes('INVOICE')).toEqual(expect.arrayContaining(['INVOICE', 'INVOICE_SERVICE']))
    expect(seriesTypes('STOCK_EXIT')).toEqual(['STOCK_EXIT'])
  })
})

describe('formats de numérotation', () => {
  it('format par défaut = format historique FAC-2026-00001', () => {
    expect(DEFAULT_NUMBER_FORMAT).toBe('PREFIX_YEAR_SEQ')
    expect(formatDocumentNumber('INVOICE', 2026, 1)).toBe('FAC-2026-00001')
    expect(formatDocumentNumber('INVOICE', 2026, 1, 'PREFIX_YEAR_SEQ')).toBe('FAC-2026-00001')
  })

  it('les 4 formats', () => {
    expect(formatDocumentNumber('INVOICE', 2026, 42, 'PREFIX_SEQ')).toBe('FAC-00042')
    expect(formatDocumentNumber('INVOICE', 2026, 42, 'YEAR_SEQ')).toBe('2026-00042')
    expect(formatDocumentNumber('INVOICE', 2026, 42, 'YEARSEQ')).toBe('202600042')
    expect(formatDocumentNumber('STOCK_EXIT', 2027, 7, 'PREFIX_YEAR_SEQ')).toBe('BS-2027-00007')
    expect(formatDocumentNumber('SUPPLIER_QUOTE', 2026, 123456, 'PREFIX_SEQ')).toBe('DF-123456')
  })

  it('isNumberFormat', () => {
    for (const f of NUMBER_FORMATS) expect(isNumberFormat(f)).toBe(true)
    expect(isNumberFormat('FOO')).toBe(false)
    expect(isNumberFormat(undefined)).toBe(false)
  })

  it('PREFIX_SEQ ne remet pas la séquence à zéro chaque exercice', () => {
    expect(formatUsesYear('PREFIX_SEQ')).toBe(false)
    expect(formatUsesYear('PREFIX_YEAR_SEQ')).toBe(true)
    expect(formatUsesYear('YEAR_SEQ')).toBe(true)
    expect(formatUsesYear('YEARSEQ')).toBe(true)
  })

  it('motif de capture : retrouve la séquence de chaque format, et uniquement elle', () => {
    const cases: Array<[Parameters<typeof documentNumberCapture>[2], string, string]> = [
      ['PREFIX_YEAR_SEQ', 'FAC-2026-00042', '00042'],
      ['PREFIX_SEQ', 'FAC-00042', '00042'],
      ['YEAR_SEQ', '2026-00042', '00042'],
      ['YEARSEQ', '202600042', '00042'],
    ]
    for (const [format, number, seq] of cases) {
      const re = new RegExp(documentNumberCapture('INVOICE', 2026, format))
      expect(re.exec(number)?.[1]).toBe(seq)
      // un numéro produit par formatDocumentNumber est toujours reconnu par son motif
      expect(re.test(formatDocumentNumber('INVOICE', 2026, 99, format))).toBe(true)
    }
    expect(new RegExp(documentNumberCapture('INVOICE', 2026, 'YEAR_SEQ')).test('2025-00001')).toBe(false)
    expect(new RegExp(documentNumberCapture('INVOICE', 2026, 'PREFIX_SEQ')).test('FAC-2026-00001')).toBe(false)
    expect(new RegExp(documentNumberCapture('INVOICE', 2026, 'YEARSEQ')).test('2026001')).toBe(false)
    expect(new RegExp(documentNumberPattern('INVOICE', 2026)).test('FAC-2026-00001')).toBe(true)
  })
})

describe('nextDocumentNumberTx', () => {
  const fakeTx = (lastValue: number) => {
    const calls: unknown[][] = []
    return { calls, tx: { $queryRaw: (...args: unknown[]) => { calls.push(args); return Promise.resolve([{ lastValue: BigInt(lastValue) }]) } } }
  }

  it('format historique par défaut', async () => {
    const { tx } = fakeTx(3)
    await expect(nextDocumentNumberTx(tx, 't1', 'INVOICE', '2026-05-01')).resolves.toBe('FAC-2026-00003')
  })

  it('format paramétré : clé d\'exercice 0 pour PREFIX_SEQ, exercice sinon', async () => {
    const a = fakeTx(12)
    await expect(nextDocumentNumberTx(a.tx, 't1', 'STOCK_EXIT', '2026-05-01', { format: 'PREFIX_SEQ' })).resolves.toBe('BS-00012')
    expect(a.calls[0]).toContain(0)
    const b = fakeTx(5)
    await expect(nextDocumentNumberTx(b.tx, 't1', 'INVOICE', '2027-01-02', { format: 'YEAR_SEQ' })).resolves.toBe('2027-00005')
    expect(b.calls[0]).toContain(2027)
  })

  it('format inconnu → format historique ; séquence invalide → erreur', async () => {
    const { tx } = fakeTx(1)
    await expect(nextDocumentNumberTx(tx, 't1', 'QUOTE', '2026-01-01', { format: 'NOPE' as never })).resolves.toBe('DEV-2026-00001')
    const bad = { $queryRaw: () => Promise.resolve([]) }
    await expect(nextDocumentNumberTx(bad, 't1', 'QUOTE', '2026-01-01', { format: 'YEARSEQ' })).rejects.toThrow('Séquence')
  })
})
