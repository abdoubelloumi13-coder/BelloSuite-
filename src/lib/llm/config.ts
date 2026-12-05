/**
 * Configuration des fournisseurs LLM.
 *  - Plateforme : GEMINI_API_KEY, GROQ_API_KEY (historiques) et AI_PROVIDERS, JSON d'une liste
 *    [{ "name": "openrouter", "baseUrl": "https://openrouter.ai/api/v1", "keyEnv": "OPENROUTER_API_KEY", "model": "openrouter/free" }]
 *    (clé directe « key » acceptée, « keyEnv » préférable ; « kind » = "openai" par défaut, ou "gemini").
 *  - Entreprise : Tenant.settings.ai, saisi par un administrateur (clés chiffrées, voir services/ai-settings).
 */
import type { LlmProvider } from './client'
import { presetById, type LlmKind } from './presets'

export function providerKind(p: Pick<LlmProvider, 'name' | 'kind'>): LlmKind | 'parseflow' {
  if (p.kind) return p.kind
  return p.name === 'gemini' ? 'gemini' : p.name === 'parseflow' ? 'parseflow' : 'openai'
}

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'llm'

export function envExtraProviders(env: Record<string, string | undefined> = process.env): LlmProvider[] {
  if (!env.AI_PROVIDERS) return []
  try {
    const list = JSON.parse(env.AI_PROVIDERS)
    if (!Array.isArray(list)) return []
    return list.flatMap((x: Record<string, unknown>): LlmProvider[] => {
      const baseUrl = typeof x.baseUrl === 'string' ? x.baseUrl : ''
      const model = typeof x.model === 'string' ? x.model : ''
      const key = typeof x.keyEnv === 'string' ? env[x.keyEnv] ?? '' : typeof x.key === 'string' ? x.key : ''
      if (!model || (!baseUrl && x.kind !== 'gemini')) return []
      if (typeof x.keyEnv === 'string' && !key) return []
      return [{ name: slug(String(x.name ?? baseUrl)), kind: x.kind === 'gemini' ? 'gemini' : 'openai', baseUrl: baseUrl || undefined, key, model, vision: x.vision === true, source: 'env' }]
    })
  } catch {
    console.warn('[llm] AI_PROVIDERS illisible (JSON attendu)')
    return []
  }
}

// ─── Paramètres d'entreprise ──────────────────────────────────────────────────

export interface TenantLlmEntry {
  id: string
  preset: string
  label: string
  baseUrl: string
  model: string
  /** Clé chiffrée (enc:v1:…) ou vide. */
  key: string
  vision: boolean
  enabled: boolean
}

export interface TenantAiSettings {
  /** Utiliser aussi les fournisseurs de la plateforme (Gemini…). */
  usePlatform: boolean
  /** 'platform' : plateforme d'abord, vos fournisseurs en relais ; 'tenant' : vos fournisseurs d'abord. */
  priority: 'platform' | 'tenant'
  providers: TenantLlmEntry[]
}

export const DEFAULT_AI_SETTINGS: TenantAiSettings = { usePlatform: true, priority: 'platform', providers: [] }
export const MAX_TENANT_PROVIDERS = 8

export function readAiSettings(settings: unknown): TenantAiSettings {
  const s = (settings && typeof settings === 'object' ? (settings as Record<string, unknown>).ai : null) as Record<string, unknown> | null
  if (!s || typeof s !== 'object') return { ...DEFAULT_AI_SETTINGS, providers: [] }
  const providers = Array.isArray(s.providers) ? s.providers : []
  return {
    usePlatform: s.usePlatform !== false,
    priority: s.priority === 'tenant' ? 'tenant' : 'platform',
    providers: providers.slice(0, MAX_TENANT_PROVIDERS).flatMap((x: Record<string, unknown>): TenantLlmEntry[] => {
      if (!x || typeof x !== 'object' || typeof x.id !== 'string') return []
      const preset = presetById(String(x.preset ?? 'custom'))
      return [{
        id: x.id, preset: preset.id,
        label: String(x.label ?? preset.label).slice(0, 60),
        baseUrl: String(x.baseUrl ?? preset.baseUrl).slice(0, 300),
        model: String(x.model ?? '').slice(0, 120),
        key: typeof x.key === 'string' ? x.key : '',
        vision: x.vision === true,
        enabled: x.enabled !== false,
      }]
    }),
  }
}

/** Fournisseurs de l'entreprise utilisables (la clé est déchiffrée par l'appelant). */
export function tenantProviders(ai: TenantAiSettings, decrypt: (v: string) => string): LlmProvider[] {
  return ai.providers.filter(e => e.enabled && e.model && e.baseUrl).flatMap((e): LlmProvider[] => {
    let key = ''
    try { key = e.key ? decrypt(e.key) : '' } catch { console.warn('[llm] clé illisible pour', e.id); return [] }
    const preset = presetById(e.preset)
    if (preset.needsKey && !key) return []
    return [{ name: `${preset.id === 'custom' ? slug(e.label) : preset.id}`, label: e.label, kind: preset.kind, key, model: e.model, baseUrl: e.baseUrl, vision: e.vision, source: 'tenant' }]
  })
}

/** Ordre final : plateforme puis entreprise (ou l'inverse), sans doublon fournisseur + modèle. */
export function mergeProviders(platform: LlmProvider[], tenant: LlmProvider[], ai: TenantAiSettings): LlmProvider[] {
  const p = ai.usePlatform ? platform : platform.filter(x => providerKind(x) === 'parseflow')
  const ordered = ai.priority === 'tenant' ? [...tenant, ...p] : [...p, ...tenant]
  const seen = new Set<string>()
  return ordered.filter(x => {
    const k = `${providerKind(x)}|${x.baseUrl ?? ''}|${x.model}|${x.key.slice(-6)}`
    if (seen.has(k)) return false
    seen.add(k); return true
  })
}
