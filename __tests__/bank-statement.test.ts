import {
  parseAmount, parseDate, parseStatementCsv, parseStatementRows, autoMatch, suggestInvoices, suggestAccount, lineFingerprint,
} from '@/lib/bank-statement'

describe('relevés bancaires : lecture', () => {
  it('montants et dates', () => {
    expect(parseAmount('1 234,567')).toBe(1234.567)
    expect(parseAmount('1.234,5')).toBe(1234.5)
    expect(parseAmount('1,234.500')).toBe(1234.5)
    expect(parseAmount('(12,5)')).toBe(-12.5)
    expect(parseAmount('-45 DT')).toBe(-45)
    expect(parseAmount('12-')).toBe(-12)
    expect(parseAmount('abc')).toBeNull()
    expect(parseDate('05/11/2026')!.toISOString().slice(0, 10)).toBe('2026-11-05')
    expect(parseDate('2026-11-05')!.toISOString().slice(0, 10)).toBe('2026-11-05')
    expect(parseDate('05-11-26')!.toISOString().slice(0, 10)).toBe('2026-11-05')
    expect(parseDate('31/02/2026')).toBeNull()
  })

  it('CSV point-virgule avec en-têtes, lignes de solde et libellé sur deux lignes', () => {
    const csv = [
      'BIAT - Relevé de compte',
      'Compte;0101234',
      'Date opération;Date valeur;Libellé;Débit;Crédit;Solde',
      ';;Ancien solde;;;10 000,000',
      '03/11/2026;03/11/2026;VIR RECU STE ALPHA FACT FAC-2026-0012;;1 180,000;11 180,000',
      '04/11/2026;04/11/2026;"COMMISSION; TENUE DE COMPTE";12,500;;11 167,500',
      ';;REF 778899;;;',
      '05/11/2026;05/11/2026;CHQ 1234567;2 000,000;;9 167,500',
    ].join('\r\n')
    const r = parseStatementCsv(csv)
    expect(r.errors).toEqual([])
    expect(r.lines).toHaveLength(3)
    expect(r.lines[0]).toMatchObject({ credit: 1180, debit: 0, balance: 11180 })
    expect(r.lines[1].label).toBe('COMMISSION; TENUE DE COMPTE REF 778899')
    expect(r.lines[2]).toMatchObject({ debit: 2000, credit: 0 })
  })

  it('Excel à colonne Montant signée', () => {
    const r = parseStatementRows([
      ['Date', 'Description', 'Montant'],
      [new Date(Date.UTC(2026, 10, 3)), 'Versement', 250],
      ['04/11/2026', 'Retrait DAB', '-100,000'],
    ])
    expect(r.lines.map(l => [l.debit, l.credit])).toEqual([[0, 250], [100, 0]])
  })

  it('en-têtes introuvables', () => {
    expect(parseStatementCsv('a;b\n1;2').errors[0]).toMatch(/En-têtes/)
  })

  it('empreinte stable', () => {
    expect(lineFingerprint({ date: '2026-11-03T12:00:00Z', debit: 0, credit: '1180.000', label: 'Vir reçu' }))
      .toBe(lineFingerprint({ date: new Date(Date.UTC(2026, 10, 3, 12)), debit: 0, credit: 1180, label: 'VIR RECU' }))
  })
})

describe('relevés bancaires : rapprochement', () => {
  const S = (id: string, d: string, label: string, debit: number, credit: number) => ({ id, date: d, label, debit, credit })
  const J = (id: string, d: string, debit: number, credit: number, text = '') => ({ id, date: d, debit, credit, text })

  it('rapproche les couples sûrs, laisse les ambigus', () => {
    const m = autoMatch(
      [S('s1', '2026-11-03', 'VIR ALPHA', 0, 1180), S('s2', '2026-11-05', 'CHQ', 200, 0), S('s3', '2026-11-06', 'CHQ', 200, 0), S('s4', '2026-11-07', 'X', 0, 50)],
      [J('j1', '2026-11-02', 1180, 0), J('j2', '2026-11-05', 0, 200), J('j3', '2026-11-06', 0, 200), J('j4', '2026-12-30', 50, 0)],
    )
    expect(m.map(x => [x.statementLineId, x.journalLineId])).toEqual([['s1', 'j1']])
  })

  it('le numéro de pièce départage', () => {
    const m = autoMatch(
      [S('s1', '2026-11-05', 'CHQ 1234567', 200, 0)],
      [J('j1', '2026-11-05', 0, 200, 'BQ-2026-0001 Paiement'), J('j2', '2026-11-06', 0, 200, 'BQ-2026-0002 Chèque 1234567')],
    )
    expect(m[0].journalLineId).toBe('j2')
  })

  it('propose la facture : montant exact, ou net de retenue à la source avec le numéro', () => {
    const inv = [
      { id: 'i1', number: 'FAC-2026-0012', clientName: 'STE ALPHA', remaining: 1180 },
      { id: 'i2', number: 'FAC-2026-0013', clientName: 'BETA SARL', remaining: 1000 },
      { id: 'i3', number: 'FAC-2026-0014', clientName: 'GAMMA', remaining: 1180 },
    ]
    const s = suggestInvoices([
      S('s1', '2026-11-03', 'VIR RECU STE ALPHA FAC-2026-0012', 0, 1180),
      S('s2', '2026-11-04', 'VIR BETA SARL FAC 2026 0013', 0, 985),
      S('s3', '2026-11-04', 'VIR INCONNU', 0, 777),
    ], inv)
    expect(s[0]).toMatchObject({ statementLineId: 's1', invoiceId: 'i1', rsAmount: 0 })
    expect(s.find(x => x.statementLineId === 's2')).toMatchObject({ invoiceId: 'i2', rsAmount: 15 })
    expect(s.some(x => x.statementLineId === 's3')).toBe(false)
  })

  it('frais et agios', () => {
    expect(suggestAccount({ label: 'COMMISSION TENUE DE COMPTE', debit: 12.5, credit: 0 })?.account).toBe('627')
    expect(suggestAccount({ label: 'AGIOS 3T2026', debit: 40, credit: 0 })?.account).toBe('651')
    expect(suggestAccount({ label: 'VIR CLIENT', debit: 0, credit: 40 })).toBeNull()
  })
})
