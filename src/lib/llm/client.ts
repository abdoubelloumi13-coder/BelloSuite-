/**
 * Client LLM commun : Gemini (API native) ou n'importe quel fournisseur au format OpenAI
 * (Groq, OpenRouter, Mistral, NVIDIA, Cohere, Ollama, LM Studio…). Jamais d'exception, jamais de contenu
 * journalisé : seuls le fournisseur et le statut HTTP le sont.
 */
import type { LlmKind } from './presets'

export interface LlmProvider {
  /** Identifiant affiché dans les réponses (ex. « gemini », « groq », « ollama-bureau »). */
  name: string
  /** Déduit du nom quand absent (gemini, parseflow, sinon format OpenAI). */
  kind?: LlmKind | 'parseflow'
  key: string
  model: string
  baseUrl?: string
  vision?: boolean
  label?: string
  /** Origine : variable d'environnement de la plateforme ou paramètres de l'entreprise. */
  source?: 'env' | 'tenant'
}

export interface ChatRequest {
  system?: string
  user: string
  /** data:image/...;base64,... (ignorée par un fournisseur sans vision). */
  image?: string | null
  json?: boolean
  /** Schéma de réponse Gemini (facultatif, ignoré ailleurs). */
  geminiSchema?: unknown
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
}

export type ChatResult = { ok: true; text: string } | { ok: false; status: number }
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta'
export const GROQ_BASE = 'https://api.groq.com/openai/v1'

const trimSlash = (s: string) => s.replace(/\/+$/, '')
export const stripThinking = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/g, '').trim()

async function post(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body: unknown, timeoutMs: number, tag: string) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal, redirect: 'error' })
    if (!res.ok) { console.warn(`[llm] ${tag} HTTP ${res.status}`); return { ok: false as const, status: res.status } }
    return { ok: true as const, json: await res.json() as unknown }
  } catch (e) {
    console.warn(`[llm] ${tag} indisponible :`, (e as Error)?.name)
    return { ok: false as const, status: 0 }
  } finally { clearTimeout(timer) }
}

function splitDataUrl(dataUrl: string) {
  const m = dataUrl.match(/^data:(image\/[a-z]+);base64,(.+)$/)
  return m ? { mime: m[1], data: m[2] } : null
}

export async function chat(p: LlmProvider, req: ChatRequest, fetchImpl: FetchLike = (i, init) => fetch(i, init)): Promise<ChatResult> {
  const timeout = req.timeoutMs ?? 25_000
  const temperature = req.temperature ?? 0
  const image = req.image && p.vision !== false ? req.image : null
  const kind = p.kind ?? (p.name === 'gemini' ? 'gemini' : p.name === 'parseflow' ? 'parseflow' : 'openai')
  if (kind === 'gemini') {
    const base = trimSlash(p.baseUrl || GEMINI_BASE)
    const parts: unknown[] = [{ text: req.user }]
    const img = image ? splitDataUrl(image) : null
    if (img) parts.push({ inline_data: { mime_type: img.mime, data: img.data } })
    const body = (schema: boolean) => ({
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature, ...(req.maxTokens ? { maxOutputTokens: req.maxTokens } : {}),
        ...(req.json ? { responseMimeType: 'application/json' } : {}),
        ...(schema && req.geminiSchema ? { responseSchema: req.geminiSchema } : {}),
      },
    })
    const url = `${base}/models/${encodeURIComponent(p.model)}:generateContent`
    let r = await post(fetchImpl, url, { 'x-goog-api-key': p.key }, body(true), timeout, p.name)
    if (!r.ok && r.status === 400 && req.geminiSchema) r = await post(fetchImpl, url, { 'x-goog-api-key': p.key }, body(false), timeout, p.name)
    if (!r.ok) return r
    const json = r.json as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> } | null
    const text = json?.candidates?.[0]?.content?.parts?.map(x => x.text ?? '').join('').trim() ?? ''
    return text ? { ok: true, text } : { ok: false, status: 204 }
  }
  if (kind !== 'openai') return { ok: false, status: 0 }
  const base = trimSlash(p.baseUrl || GROQ_BASE)
  const userContent = image ? [{ type: 'text', text: req.user }, { type: 'image_url', image_url: { url: image } }] : req.user
  const body = (jsonMode: boolean) => ({
    model: p.model, temperature,
    ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
    ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
    messages: [...(req.system ? [{ role: 'system', content: req.system }] : []), { role: 'user', content: userContent }],
  })
  const headers: Record<string, string> = p.key ? { Authorization: `Bearer ${p.key}` } : {}
  if (base.includes('openrouter.ai')) { headers['HTTP-Referer'] = 'https://bellosuite.vercel.app'; headers['X-Title'] = 'BelloSuite' }
  let r = await post(fetchImpl, `${base}/chat/completions`, headers, body(!!req.json), timeout, p.name)
  // Mode JSON refusé par certains modèles ou serveurs locaux : une nouvelle tentative sans, la réponse est validée de toute façon
  if (!r.ok && req.json && (r.status === 400 || r.status === 422)) r = await post(fetchImpl, `${base}/chat/completions`, headers, body(false), timeout, p.name)
  if (!r.ok) return r
  const json = r.json as { choices?: Array<{ message?: { content?: string | null } }> } | null
  const text = stripThinking(json?.choices?.[0]?.message?.content ?? '')
  return text ? { ok: true, text } : { ok: false, status: 204 }
}

/** Essaie les fournisseurs dans l'ordre ; `accept` peut refuser une réponse (illisible) pour passer au suivant. */
export async function chatWithFallback<T = string>(
  providers: LlmProvider[], req: ChatRequest,
  accept: (text: string) => T | null = (t) => t as unknown as T,
  fetchImpl?: FetchLike,
): Promise<{ provider: string; value: T; tried: string[] } | null> {
  const tried: string[] = []
  for (const p of providers) {
    if (p.kind === 'parseflow' || p.name === 'parseflow') continue
    tried.push(p.name)
    const r = await chat(p, req, fetchImpl)
    if (!r.ok) continue
    const v = accept(r.text)
    if (v !== null && v !== undefined) return { provider: p.name, value: v, tried }
  }
  return null
}

/** Liste des modèles d'un fournisseur (GET {baseUrl}/models), pour l'interface. */
export async function listModels(p: LlmProvider, fetchImpl: FetchLike = (i, init) => fetch(i, init)): Promise<string[] | null> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 10_000)
  try {
    if (p.kind === 'gemini') {
      const res = await fetchImpl(`${trimSlash(p.baseUrl || GEMINI_BASE)}/models?pageSize=200`, { headers: { 'x-goog-api-key': p.key }, signal: ctrl.signal, redirect: 'error' })
      if (!res.ok) return null
      const j = await res.json() as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> }
      return (j.models ?? []).filter(m => m.supportedGenerationMethods?.includes('generateContent')).map(m => String(m.name).replace(/^models\//, ''))
    }
    const res = await fetchImpl(`${trimSlash(p.baseUrl || GROQ_BASE)}/models`, { headers: p.key ? { Authorization: `Bearer ${p.key}` } : {}, signal: ctrl.signal, redirect: 'error' })
    if (!res.ok) return null
    const j = await res.json() as { data?: Array<{ id?: string }> }
    return (j.data ?? []).map(m => String(m.id)).filter(Boolean).sort()
  } catch { return null } finally { clearTimeout(timer) }
}
