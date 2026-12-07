/**
 * Validation des nouvelles entreprises par le super admin.
 * Une entreprise créée en libre-service (onboarding) naît suspendue (Tenant.isActive = false), sans module actif
 * et sans essai : Tenant.settings.approval = { status: 'pending', requestedAt, requestedModules }.
 * Le super admin la valide (activation) : les modules demandés sont activés et l'essai de 14 jours démarre ce jour-là.
 * Les entreprises sans clé « approval » (créées avant, ou par le super admin) ne sont pas concernées.
 */
import { newTrial, writeSubscription } from './subscription'

export type ApprovalStatus = 'pending' | 'approved' | 'rejected'
export interface TenantApproval {
  status: ApprovalStatus
  requestedAt: string
  requestedModules: string[]
  decidedAt?: string
  decidedBy?: string
}

export const PENDING_MESSAGE = 'Votre inscription est en attente de validation par l\u2019équipe BelloSuite. Vous recevrez un e-mail dès l\u2019activation de votre espace.'

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

export function readApproval(settings: unknown): TenantApproval | null {
  const a = obj(obj(settings).approval)
  if (a.status !== 'pending' && a.status !== 'approved' && a.status !== 'rejected') return null
  return {
    status: a.status,
    requestedAt: typeof a.requestedAt === 'string' ? a.requestedAt : '',
    requestedModules: Array.isArray(a.requestedModules) ? a.requestedModules.filter((x): x is string => typeof x === 'string').slice(0, 30) : [],
    ...(typeof a.decidedAt === 'string' ? { decidedAt: a.decidedAt } : {}),
    ...(typeof a.decidedBy === 'string' ? { decidedBy: a.decidedBy } : {}),
  }
}

export const isPendingApproval = (settings: unknown) => readApproval(settings)?.status === 'pending'

export function pendingSettings(requestedModules: string[], now = new Date()): Record<string, unknown> {
  return { approval: { status: 'pending', requestedAt: now.toISOString(), requestedModules } satisfies TenantApproval }
}

/** Réglages après validation : approbation tracée + essai de 14 jours à partir de maintenant. */
export function approvedSettings(settings: unknown, by: string, now = new Date()): Record<string, unknown> {
  const prev = readApproval(settings)
  const base = { ...obj(settings), approval: { ...(prev ?? { requestedAt: now.toISOString(), requestedModules: [] }), status: 'approved', decidedAt: now.toISOString(), decidedBy: by } }
  return writeSubscription(base, newTrial(now)) as Record<string, unknown>
}
