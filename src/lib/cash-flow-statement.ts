/**
 * État de flux de trésorerie (NC 01, modèle de référence, méthode directe), pur et testable sans base.
 *
 * Principe : pour chaque écriture validée, la variation de trésorerie (comptes 53 à 58, débit − crédit)
 * est ventilée au prorata des contreparties de même sens (crédit − débit pour un encaissement) : une retenue
 * à la source subie ou une remise réduit le flux principal au lieu de créer un flux fictif. Une écriture entre
 * deux comptes de trésorerie (virement interne) ne produit aucun flux.
 *
 * Classement par compte de contrepartie :
 *  - investissement : classe 2 hors amortissements et provisions (28, 29), fournisseurs d'immobilisations 404 ;
 *  - financement : classe 1 (capital, réserves, emprunts), comptes d'associés 455 et dividendes 457 ;
 *  - exploitation : tout le reste (clients, fournisseurs, personnel, État, charges et produits).
 */
export const r3 = (x: number) => { const v = Math.round(x * 1000) / 1000; return Object.is(v, -0) ? 0 : v }
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const sw = (a: string, ...p: string[]) => p.some(x => a.startsWith(x))

export const isCashAccount = (acc: string) => sw(String(acc).trim(), '53', '54', '55', '56', '57', '58')

export interface CfLine { accountNumber: string; debit: unknown; credit: unknown }
export interface CfEntry { lines: CfLine[] }

export type CfKey =
  | 'encaissements_clients' | 'paiements_fournisseurs' | 'paiements_personnel' | 'interets_payes'
  | 'impots_taxes' | 'autres_exploitation'
  | 'acquisitions_immobilisations' | 'cessions_immobilisations'
  | 'augmentation_capital' | 'dividendes' | 'emprunts_encaisses' | 'emprunts_rembourses' | 'autres_financement'

export const CF_LABELS: Record<CfKey, string> = {
  encaissements_clients: 'Encaissements reçus des clients',
  paiements_fournisseurs: 'Sommes versées aux fournisseurs',
  paiements_personnel: 'Sommes versées au personnel',
  interets_payes: 'Intérêts payés',
  impots_taxes: 'Impôts et taxes payés',
  autres_exploitation: "Autres flux d'exploitation",
  acquisitions_immobilisations: "Décaissements pour l'acquisition d'immobilisations",
  cessions_immobilisations: "Encaissements provenant de la cession d'immobilisations",
  augmentation_capital: "Encaissements suite à l'émission d'actions",
  dividendes: 'Dividendes et autres distributions',
  emprunts_encaisses: 'Encaissements provenant des emprunts',
  emprunts_rembourses: 'Remboursements d\u2019emprunts',
  autres_financement: 'Autres flux de financement',
}

const OPERATING: CfKey[] = ['encaissements_clients', 'paiements_fournisseurs', 'paiements_personnel', 'interets_payes', 'impots_taxes', 'autres_exploitation']
const INVESTING: CfKey[] = ['acquisitions_immobilisations', 'cessions_immobilisations']
const FINANCING: CfKey[] = ['augmentation_capital', 'dividendes', 'emprunts_encaisses', 'emprunts_rembourses', 'autres_financement']

/** Rubrique d'un flux selon le compte de contrepartie et le sens (positif = encaissement). */
export function classify(account: string, amount: number): CfKey {
  const a = String(account).trim()
  if ((sw(a, '2') && !sw(a, '28', '29')) || sw(a, '404')) return amount >= 0 ? 'cessions_immobilisations' : 'acquisitions_immobilisations'
  if (sw(a, '16')) return amount >= 0 ? 'emprunts_encaisses' : 'emprunts_rembourses'
  if (sw(a, '10')) return amount >= 0 ? 'augmentation_capital' : 'autres_financement'
  if (sw(a, '457', '11', '12')) return 'dividendes'
  if (sw(a, '1', '455')) return 'autres_financement'
  if (sw(a, '41', '70', '71', '72', '73', '74', '75', '76', '77', '79')) return 'encaissements_clients'
  if (sw(a, '42', '64')) return 'paiements_personnel'
  if (sw(a, '65')) return 'interets_payes'
  if (sw(a, '43', '44', '66', '69')) return 'impots_taxes'
  if (sw(a, '40', '60', '61', '62', '63')) return 'paiements_fournisseurs'
  return 'autres_exploitation'
}

export interface CashFlowStatement {
  exploitation: { key: CfKey; label: string; amount: number }[]
  totalExploitation: number
  investissement: { key: CfKey; label: string; amount: number }[]
  totalInvestissement: number
  financement: { key: CfKey; label: string; amount: number }[]
  totalFinancement: number
  variation: number
  tresorerieDebut: number
  tresorerieFin: number
  /** Écart entre (début + variation) et la trésorerie de fin calculée sur les soldes : 0 si tout est cohérent. */
  ecart: number
}

export function buildCashFlowStatement(entries: CfEntry[], openingLines: CfLine[]): CashFlowStatement {
  const sums = new Map<CfKey, number>()
  let variation = 0
  for (const e of entries) {
    let cash = 0
    const other: { acc: string; w: number }[] = []
    for (const l of e.lines) {
      const d = n(l.debit), c = n(l.credit)
      if (isCashAccount(l.accountNumber)) cash += d - c
      else other.push({ acc: String(l.accountNumber), w: c - d })
    }
    if (Math.abs(cash) < 0.0005) continue
    variation += cash
    // On ventile sur les contreparties de même sens que le flux (une RS subie ou une remise vient en déduction)
    const same = other.filter(o => Math.sign(o.w) === Math.sign(cash) && Math.abs(o.w) >= 0.0005)
    const totalW = same.reduce((s, o) => s + o.w, 0)
    if (!same.length || Math.abs(totalW) < 0.0005) {
      sums.set('autres_exploitation', (sums.get('autres_exploitation') ?? 0) + cash)
      continue
    }
    const k = cash / totalW
    for (const o of same) {
      const amount = o.w * k
      const key = classify(o.acc, amount)
      sums.set(key, (sums.get(key) ?? 0) + amount)
    }
  }
  const pick = (keys: CfKey[]) => keys.map(key => ({ key, label: CF_LABELS[key], amount: r3(sums.get(key) ?? 0) }))
  const exploitation = pick(OPERATING), investissement = pick(INVESTING), financement = pick(FINANCING)
  const tot = (xs: { amount: number }[]) => r3(xs.reduce((s, x) => s + x.amount, 0))
  const tresorerieDebut = r3(openingLines.filter(l => isCashAccount(l.accountNumber)).reduce((s, l) => s + n(l.debit) - n(l.credit), 0))
  const v = r3(variation)
  const totalExploitation = tot(exploitation), totalInvestissement = tot(investissement), totalFinancement = tot(financement)
  return {
    exploitation, totalExploitation, investissement, totalInvestissement, financement, totalFinancement,
    variation: v, tresorerieDebut, tresorerieFin: r3(tresorerieDebut + v),
    ecart: r3(v - (totalExploitation + totalInvestissement + totalFinancement)),
  }
}
