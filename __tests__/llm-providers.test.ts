import { chat, chatWithFallback, listModels, type LlmProvider } from '@/lib/llm/client'
import { envExtraProviders, mergeProviders, readAiSettings, tenantProviders, providerKind } from '@/lib/llm/config'
import { checkUrlFormat, isPrivateAddress } from '@/lib/llm/url-guard'
import { LLM_PRESETS, presetById } from '@/lib/llm/presets'
import { aiProviders } from '@/lib/ai-invoice'

const ok = (json: unknown) => Promise.resolve(new Response(JSON.stringify(json), { status: 200 }))
const fail = (status: number) => Promise.resolve(new Response('{}', { status }))

describe('llm presets', () => {
  it('ids uniques, adresses https sauf local, repli custom', () => {
    expect(new Set(LLM_PRESETS.map(p => p.id)).size).toBe(LLM_PRESETS.length)
    for (const p of LLM_PRESETS.filter(x => !x.local && x.id !== 'custom')) expect(p.baseUrl.startsWith('https://')).toBe(true)
    expect(presetById('inconnu').id).toBe('custom')
  })
})

describe('llm client', () => {
  const groq: LlmProvider = { name: 'groq', kind: 'openai', key: 'k', model: 'm', baseUrl: 'https://api.groq.com/openai/v1/' }
  it('format OpenAI : URL, en-tête, système, <think> retiré', async () => {
    const f = jest.fn((url: string, init?: RequestInit) => {
      expect(url).toBe('https://api.groq.com/openai/v1/chat/completions')
      expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer k')
      const b = JSON.parse(String(init!.body))
      expect(b.messages[0]).toEqual({ role: 'system', content: 'S' })
      return ok({ choices: [{ message: { content: '<think>x</think> Bonjour' } }] })
    })
    expect(await chat(groq, { system: 'S', user: 'U' }, f)).toEqual({ ok: true, text: 'Bonjour' })
  })
  it('serveur local sans clé : pas d\u2019en-tête Authorization ; mode JSON refusé → nouvelle tentative', async () => {
    const calls: Array<Record<string, unknown>> = []
    const f = jest.fn((_u: string, init?: RequestInit) => {
      expect((init!.headers as Record<string, string>).Authorization).toBeUndefined()
      calls.push(JSON.parse(String(init!.body)))
      return calls.length === 1 ? fail(400) : ok({ choices: [{ message: { content: '{"a":1}' } }] })
    })
    const r = await chat({ name: 'ollama', kind: 'openai', key: '', model: 'q', baseUrl: 'https://llm.exemple.tn/v1' }, { user: 'U', json: true }, f)
    expect(r).toEqual({ ok: true, text: '{"a":1}' })
    expect(calls[0].response_format).toBeDefined()
    expect(calls[1].response_format).toBeUndefined()
  })
  it('Gemini : API native, image seulement si vision', async () => {
    const f = jest.fn((url: string, init?: RequestInit) => {
      expect(url).toContain('/models/g%2Fm:generateContent')
      expect(JSON.parse(String(init!.body)).contents[0].parts).toHaveLength(2)
      return ok({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })
    })
    expect(await chat({ name: 'gemini', kind: 'gemini', key: 'k', model: 'g/m', vision: true }, { user: 'U', image: 'data:image/png;base64,AAAA' }, f)).toEqual({ ok: true, text: 'ok' })
    const g = jest.fn((_u: string, init?: RequestInit) => {
      expect(JSON.parse(String(init!.body)).messages[0].content).toBe('U')
      return ok({ choices: [{ message: { content: 'x' } }] })
    })
    await chat({ ...groq, vision: false }, { user: 'U', image: 'data:image/png;base64,AAAA' }, g)
  })
  it('relais : 429 chez Gemini → Groq ; réponse refusée par accept → suivant', async () => {
    const f = jest.fn((url: string) => url.includes('googleapis') ? fail(429) : ok({ choices: [{ message: { content: 'réponse' } }] }))
    const r = await chatWithFallback([{ name: 'gemini', kind: 'gemini', key: 'k', model: 'g' }, groq], { user: 'U' }, t => t, f)
    expect(r).toEqual({ provider: 'groq', value: 'réponse', tried: ['gemini', 'groq'] })
    const none = await chatWithFallback([groq], { user: 'U' }, () => null, f)
    expect(none).toBeNull()
  })
  it('kind déduit du nom (rétro-compatibilité)', () => {
    expect(providerKind({ name: 'gemini' })).toBe('gemini')
    expect(providerKind({ name: 'groq' })).toBe('openai')
    expect(providerKind({ name: 'parseflow' })).toBe('parseflow')
  })
  it('listModels : format OpenAI et Gemini', async () => {
    expect(await listModels(groq, () => ok({ data: [{ id: 'b' }, { id: 'a' }] }))).toEqual(['a', 'b'])
    expect(await listModels({ name: 'gemini', kind: 'gemini', key: 'k', model: '' }, () => ok({ models: [{ name: 'models/x', supportedGenerationMethods: ['generateContent'] }, { name: 'models/e', supportedGenerationMethods: ['embedContent'] }] }))).toEqual(['x'])
    expect(await listModels(groq, () => fail(401))).toBeNull()
  })
})

describe('llm config', () => {
  it('AI_PROVIDERS : keyEnv, clé absente ignorée, JSON invalide ignoré', () => {
    const env = { AI_PROVIDERS: JSON.stringify([{ name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyEnv: 'OR', model: 'openrouter/free' }, { name: 'x', baseUrl: 'https://a/v1', keyEnv: 'ABSENT', model: 'm' }]), OR: 'sk' }
    expect(envExtraProviders(env)).toEqual([expect.objectContaining({ name: 'openrouter', key: 'sk', kind: 'openai' })])
    expect(envExtraProviders({ AI_PROVIDERS: '{cassé' })).toEqual([])
    expect(aiProviders({ GEMINI_API_KEY: 'g', ...env }).map(p => p.name)).toEqual(['gemini', 'openrouter'])
  })
  it('paramètres entreprise : lecture tolérante, désactivé ignoré, clé obligatoire', () => {
    const ai = readAiSettings({ ai: { priority: 'tenant', providers: [
      { id: '1', preset: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'm', key: 'enc' },
      { id: '2', preset: 'mistral', baseUrl: 'https://api.mistral.ai/v1', model: 'm', key: '' },
      { id: '3', preset: 'ollama', baseUrl: 'https://llm.ex/v1', model: 'q', key: '' },
      { id: '4', preset: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'm', key: 'enc', enabled: false },
    ] } })
    expect(ai.priority).toBe('tenant')
    const list = tenantProviders(ai, () => 'clair')
    expect(list.map(p => p.name)).toEqual(['groq', 'ollama'])
    expect(readAiSettings(null)).toEqual({ usePlatform: true, priority: 'platform', providers: [] })
  })
  it('fusion : ordre selon la priorité, sans doublon, plateforme coupée', () => {
    const plat: LlmProvider[] = [{ name: 'gemini', kind: 'gemini', key: 'g', model: 'x' }]
    const ten: LlmProvider[] = [{ name: 'groq', kind: 'openai', key: 'k', model: 'm', baseUrl: 'u' }]
    expect(mergeProviders(plat, ten, { usePlatform: true, priority: 'platform', providers: [] }).map(p => p.name)).toEqual(['gemini', 'groq'])
    expect(mergeProviders(plat, ten, { usePlatform: true, priority: 'tenant', providers: [] }).map(p => p.name)).toEqual(['groq', 'gemini'])
    expect(mergeProviders(plat, ten, { usePlatform: false, priority: 'platform', providers: [] }).map(p => p.name)).toEqual(['groq'])
    expect(mergeProviders(plat, [...ten, ...ten], { usePlatform: false, priority: 'platform', providers: [] })).toHaveLength(1)
  })
})

describe('url-guard', () => {
  it('adresses privées', () => {
    for (const ip of ['10.0.0.1', '127.0.0.1', '192.168.1.5', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1']) expect(isPrivateAddress(ip)).toBe(true)
    for (const ip of ['8.8.8.8', '172.32.0.1', '2001:4860::8888']) expect(isPrivateAddress(ip)).toBe(false)
  })
  it('format : https public exigé, sauf AI_ALLOW_PRIVATE_URLS=1', () => {
    expect(checkUrlFormat('https://api.groq.com/openai/v1', {})).toBeNull()
    expect(checkUrlFormat('http://api.groq.com/v1', {})).toMatch(/https/)
    expect(checkUrlFormat('https://localhost:11434/v1', {})).toMatch(/locale/)
    expect(checkUrlFormat('https://10.1.2.3/v1', {})).toMatch(/privée/)
    expect(checkUrlFormat('https://u:p@x.com/v1', {})).toMatch(/identifiants/)
    expect(checkUrlFormat('http://localhost:11434/v1', { AI_ALLOW_PRIVATE_URLS: '1' })).toBeNull()
  })
})
