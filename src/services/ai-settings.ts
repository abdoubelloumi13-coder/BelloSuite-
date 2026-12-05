/**
 * Fournisseurs LLM de l'entreprise (Tenant.settings.ai) : lecture masquée, enregistrement (clés chiffrées
 * avec ASP_ENCRYPTION_KEY), test de connexion et résolution de la liste d'essai utilisée par toutes les
 * fonctions IA (scan de factures, dictée de devis, assistant fiscal, assistant de gestion).
 */
import { randomUUID } from 'crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { aiProviders } from '@/lib/ai-invoice'
import { chat, listModels, type LlmProvider } from '@/lib/llm/client'
import { readAiSettings, tenantProviders, mergeProviders, MAX_TENANT_PROVIDERS, providerKind, type TenantAiSettings, type TenantLlmEntry } from '@/lib/llm/config'
import { presetById, LLM_PRESETS } from '@/lib/llm/presets'
import { checkUrl } from '@/lib/llm/url-guard'
import { encryptSecret, decryptSecret } from '@/lib/secret-crypto'

const mask = (k: string) => (k ? '••••' : '')

async function loadAi(tenantId: string) {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
  return readAiSettings(t?.settings)
}

/** Liste d'essai complète pour une entreprise (plateforme + entreprise, dans l'ordre choisi). */
export async function resolveAiProviders(tenantId: string | null | undefined): Promise<LlmProvider[]> {
  const platform = aiProviders()
  if (!tenantId) return platform
  try {
    const ai = await loadAi(tenantId)
    if (!ai.providers.length && ai.usePlatform) return platform
    return mergeProviders(platform, tenantProviders(ai, v => decryptSecret(v) ?? ''), ai)
  } catch (e) {
    console.warn('[llm] paramètres IA illisibles', (e as Error)?.message)
    return platform
  }
}

export async function getAiSettingsView(tenantId: string) {
  const ai = await loadAi(tenantId)
  return {
    usePlatform: ai.usePlatform,
    priority: ai.priority,
    providers: ai.providers.map(p => ({ ...p, key: mask(p.key), hasKey: !!p.key })),
    platform: aiProviders().map(p => ({ name: p.name, kind: providerKind(p), model: p.model })),
    presets: LLM_PRESETS,
  }
}

export interface ProviderInput { id?: string; preset: string; label?: string; baseUrl: string; model: string; key?: string | null; vision?: boolean; enabled?: boolean }

/** Enregistre la liste complète. Une clé vide ou « •••• » conserve la clé déjà enregistrée. */
export async function saveAiSettings(tenantId: string, input: { usePlatform: boolean; priority: 'platform' | 'tenant'; providers: ProviderInput[] }) {
  if (input.providers.length > MAX_TENANT_PROVIDERS) throw new BusinessError(`${MAX_TENANT_PROVIDERS} fournisseurs au maximum`, 400)
  const current = await loadAi(tenantId)
  const byId = new Map(current.providers.map(p => [p.id, p]))
  const providers: TenantLlmEntry[] = []
  for (const p of input.providers) {
    const preset = presetById(p.preset)
    const baseUrl = p.baseUrl.trim().replace(/\/+$/, '')
    const bad = await checkUrl(baseUrl)
    if (bad) throw new BusinessError(`${p.label || preset.label} : ${bad}`, 400)
    if (!p.model.trim()) throw new BusinessError(`${p.label || preset.label} : modèle obligatoire`, 400)
    const prev = p.id ? byId.get(p.id) : undefined
    const newKey = (p.key ?? '').trim()
    let key = prev?.key ?? ''
    if (newKey && !/^•+$/.test(newKey)) key = String(encryptSecret(newKey))
    if (p.key === null) key = ''
    if (preset.needsKey && !key) throw new BusinessError(`${p.label || preset.label} : clé API obligatoire`, 400)
    providers.push({ id: prev?.id ?? randomUUID(), preset: preset.id, label: (p.label || preset.label).slice(0, 60), baseUrl, model: p.model.trim().slice(0, 120), key, vision: !!p.vision, enabled: p.enabled !== false })
  }
  const next: TenantAiSettings = { usePlatform: input.usePlatform, priority: input.priority, providers }
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR UPDATE`
    const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
    const s = (t?.settings && typeof t.settings === 'object' ? t.settings : {}) as Record<string, unknown>
    await tx.tenant.update({ where: { id: tenantId }, data: { settings: { ...s, ai: next } as unknown as Prisma.InputJsonValue } })
  })
  return getAiSettingsView(tenantId)
}

/** Teste un fournisseur (saisi ou enregistré) : petite question, temps de réponse, et liste des modèles si possible. */
export async function testProvider(tenantId: string, p: ProviderInput) {
  const preset = presetById(p.preset)
  const baseUrl = p.baseUrl.trim().replace(/\/+$/, '')
  const bad = await checkUrl(baseUrl)
  if (bad) return { ok: false, error: bad }
  let key = (p.key ?? '').trim()
  if ((!key || /^•+$/.test(key)) && p.id) {
    const saved = (await loadAi(tenantId)).providers.find(x => x.id === p.id)
    key = saved?.key ? (decryptSecret(saved.key) ?? '') : ''
  }
  const provider: LlmProvider = { name: preset.id, kind: preset.kind, key, model: p.model.trim(), baseUrl, vision: !!p.vision }
  const models = await listModels(provider)
  if (!provider.model) return { ok: false, error: 'Modèle obligatoire', models }
  const t0 = Date.now()
  const r = await chat(provider, { user: 'Réponds uniquement par le mot OK.', maxTokens: 20, timeoutMs: 20_000 })
  const ms = Date.now() - t0
  if (!r.ok) {
    const why = r.status === 401 || r.status === 403 ? 'clé refusée' : r.status === 404 ? 'modèle ou adresse introuvable' : r.status === 429 ? 'quota atteint' : r.status === 0 ? 'serveur injoignable ou trop lent' : `erreur HTTP ${r.status}`
    return { ok: false, error: why, status: r.status, models }
  }
  return { ok: true, ms, reply: r.text.slice(0, 80), models }
}
