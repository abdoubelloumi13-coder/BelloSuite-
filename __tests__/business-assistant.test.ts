import { computeMargin, debtors, detectLang, fallbackAnswer, fallbackReminder, parseImputation, reminderPrompt, splitSubject, type Snapshot } from '@/lib/business-assistant'

const accounts = [{ number: '401', name: 'Fournisseurs' }, { number: '4366', name: 'TVA déductible' }, { number: '6061', name: 'Électricité' }, { number: '532', name: 'Banque' }]

describe('business-assistant', () => {
  it('langue', () => {
    expect(detectLang('Qui me doit le plus ?')).toBe('fr')
    expect(detectLang('من يدين لي ؟')).toBe('ar')
    expect(detectLang('Who owes me the most?')).toBe('en')
  })
  it('marge : avoirs déduits, lignes sans prix d\u2019achat comptées', () => {
    const m = computeMargin([
      { quantity: 10, totalHT: 1000, purchasePrice: 60, sign: 1 },
      { quantity: 1, totalHT: 100, purchasePrice: 60, sign: -1 },
      { quantity: 2, totalHT: 50, purchasePrice: 0, sign: 1 },
    ])
    expect(m).toEqual({ monthHT: 950, costHT: 540, marginHT: 410, ratePercent: 43.2, linesWithoutCost: 1 })
  })
  it('débiteurs : reste dû, échu, tri', () => {
    const now = new Date('2026-12-05')
    const d = debtors([
      { client: 'A', totalTTC: 500, settled: 100, dueDate: new Date('2026-11-01') },
      { client: 'B', totalTTC: 1000, settled: 0, dueDate: new Date('2027-01-01') },
      { client: 'A', totalTTC: 50, settled: 50, dueDate: null },
    ], now)
    expect(d.total).toBe(1400); expect(d.overdue).toBe(400); expect(d.count).toBe(2)
    expect(d.topDebtors[0].client).toBe('B')
    expect(d.topDebtors[1]).toMatchObject({ client: 'A', amount: 400, overdue: 400, oldestDueDays: 34 })
  })
  it('réponse sans IA', () => {
    const s: Snapshot = { date: '2026-12-05', company: 'X', modules: [], receivables: { total: 400, overdue: 400, count: 1, topDebtors: [{ client: 'A', amount: 400, overdue: 400, oldestDueDays: 34, invoices: 1 }] }, margin: { monthHT: 950, costHT: 540, marginHT: 410, ratePercent: 43.2, linesWithoutCost: 0 } }
    expect(fallbackAnswer('Qui me doit le plus ?', s)).toContain('A : 400,000 DT')
    expect(fallbackAnswer('marge du mois ?', s)).toContain('43.2 %')
  })
  it('imputation : comptes inconnus refusés, parent retenu, équilibre', () => {
    const ok = parseImputation('```json\n{"lines":[{"account":"60611","side":"D","amount":100},{"account":"4366","side":"D","amount":19},{"account":"401","side":"C","amount":119}],"confidence":"high"}\n```', accounts)
    expect(ok?.lines[0]).toMatchObject({ account: '6061', accountName: 'Électricité' })
    expect(ok?.balanced).toBe(true)
    expect(parseImputation('{"lines":[{"account":"999","side":"D"},{"account":"401","side":"C"}]}', accounts)).toBeNull()
    expect(parseImputation('{"lines":[{"account":"6061","side":"D","amount":100},{"account":"401","side":"C","amount":90}]}', accounts)?.balanced).toBe(false)
    expect(parseImputation('{"lines":[{"account":"6061","side":"D"},{"account":"401","side":"D"}]}', accounts)).toBeNull()
    expect(parseImputation('pas de json', accounts)).toBeNull()
  })
  it('relance : objet séparé, modèle sans IA, prompt avec factures', () => {
    expect(splitSubject('Objet : Relance facture F-1\n\nBonjour')).toEqual({ subject: 'Relance facture F-1', body: 'Bonjour' })
    expect(splitSubject('Bonjour')).toEqual({ subject: null, body: 'Bonjour' })
    const inv = [{ number: 'F-1', date: '2026-10-01', dueDate: '2026-11-01', rest: 119, daysLate: 34 }]
    const f = fallbackReminder({ clientId: 'c', tone: 'formal_notice', channel: 'email', lang: 'fr' }, 'Société X', 'Client Y', inv)
    expect(f.subject).toMatch(/^Mise en demeure/)
    expect(f.body).toContain('F-1')
    expect(fallbackReminder({ clientId: 'c', tone: 'cordial', channel: 'sms', lang: 'fr' }, 'X', 'Y', inv).subject).toBeNull()
    expect(reminderPrompt({ clientId: 'c', tone: 'firm', channel: 'email', lang: 'ar' }, 'X', 'Y', inv).user).toContain('119.000 DT')
  })
})
