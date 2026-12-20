/** Export FEC (logique pure, src/lib/fec.ts). */
import { buildFec, FEC_COLUMNS, fecAmount, fecDate, fecFileName, fecText, type FecEntryInput } from '@/lib/fec'

const entry = (p: Partial<FecEntryInput> = {}): FecEntryInput => ({
  entryNumber: 'VT-2027-0001',
  date: '2027-03-05T00:00:00Z',
  description: 'Facture FA-001',
  reference: 'FA-001',
  isPosted: true,
  validatedAt: '2027-03-06T10:00:00Z',
  journal: { code: 'VT', name: 'Ventes' },
  lines: [
    { debit: 1190, credit: 0, account: { accountNumber: '411', name: 'Clients' } },
    { debit: 0, credit: 1000, account: { accountNumber: '706', name: 'Prestations' }, description: 'CA\tservices' },
    { debit: 0, credit: 190, account: { accountNumber: '4367', name: 'TVA collectée' } },
    { debit: 0, credit: 0, account: { accountNumber: '999', name: 'vide' } },
  ],
  ...p,
})

describe('formats FEC', () => {
  it('dates AAAAMMJJ, montants à virgule, texte nettoyé', () => {
    expect(fecDate('2027-03-05T00:00:00Z')).toBe('20270305')
    expect(fecDate(null)).toBe('')
    expect(fecDate('pas une date')).toBe('')
    expect(fecAmount(1234.5)).toBe('1234,500')
    expect(fecAmount('0.0004')).toBe('0,000')
    expect(fecAmount({ toString: () => '12.3456' })).toBe('12,346')
    expect(fecText(' a\tb\r\nc   d ')).toBe('a b c d')
  })

  it('nom de fichier normalisé', () => {
    expect(fecFileName('1234567/A/M/000', '2027-12-31')).toBe('1234567AM000FEC20271231.txt')
    expect(fecFileName(null, '2027-12-31')).toBe('BELLOSUITEFEC20271231.txt')
  })
})

describe('buildFec', () => {
  it('en-tête de 18 colonnes, une ligne par mouvement non nul, CRLF', () => {
    const r = buildFec([entry()])
    const rows = r.content.split('\r\n')
    expect(rows[0].split('\t')).toEqual([...FEC_COLUMNS])
    expect(FEC_COLUMNS).toHaveLength(18)
    expect(r.lineCount).toBe(3)
    expect(r.entryCount).toBe(1)
    expect(rows).toHaveLength(5) // en-tête + 3 lignes + chaîne vide finale
    expect(r.content.endsWith('\r\n')).toBe(true)
    for (const row of rows.slice(1, 4)) expect(row.split('\t')).toHaveLength(18)
  })

  it('contenu d’une ligne', () => {
    const cols = buildFec([entry()]).content.split('\r\n')[2].split('\t')
    expect(cols).toEqual([
      'VT', 'Ventes', 'VT-2027-0001', '20270305', '706', 'Prestations', '', '', 'FA-001', '20270305', 'CA services',
      '0,000', '1000,000', '', '', '20270306', '', '',
    ])
  })

  it('brouillon : pas de date de validation ; référence par défaut = numéro', () => {
    const cols = buildFec([entry({ isPosted: false, reference: null })]).content.split('\r\n')[1].split('\t')
    expect(cols[8]).toBe('VT-2027-0001')
    expect(cols[15]).toBe('')
  })

  it('tri par date puis journal puis numéro ; totaux et équilibre', () => {
    const r = buildFec([
      entry({ entryNumber: 'VT-2', date: '2027-03-06' }),
      entry({ entryNumber: 'AC-1', journal: { code: 'AC', name: 'Achats' }, date: '2027-03-06' }),
      entry({ entryNumber: 'VT-1', date: '2027-03-05' }),
    ])
    const nums = r.content.split('\r\n').slice(1, -1).map(l => l.split('\t')[2])
    expect([...new Set(nums)]).toEqual(['VT-1', 'AC-1', 'VT-2'])
    expect(r).toMatchObject({ totalDebit: 3570, totalCredit: 3570, balanced: true, unbalancedEntries: [] })
  })

  it('signale une écriture déséquilibrée', () => {
    const bad = entry({ entryNumber: 'OD-9', lines: [
      { debit: 100, credit: 0, account: { accountNumber: '601', name: 'Achats' } },
      { debit: 0, credit: 90, account: { accountNumber: '401', name: 'Fournisseurs' } },
    ] })
    const r = buildFec([entry(), bad])
    expect(r.balanced).toBe(false)
    expect(r.unbalancedEntries).toEqual(['OD-9'])
  })
})
