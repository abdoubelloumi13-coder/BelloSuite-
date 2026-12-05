/**
 * Fournisseurs LLM proposés dans l'interface. Tous sauf Gemini parlent le format OpenAI
 * (POST {baseUrl}/chat/completions) : il suffit de l'adresse, de la clé et du nom du modèle.
 * Offres gratuites vérifiées fin novembre 2026 ; les modèles changent souvent, le champ reste libre
 * et le bouton « Lister les modèles » interroge {baseUrl}/models.
 */
export type LlmKind = 'gemini' | 'openai'

export interface LlmPreset {
  id: string
  label: string
  kind: LlmKind
  baseUrl: string
  model: string
  /** Clé obligatoire (false pour un serveur local). */
  needsKey: boolean
  /** Accepte les images (scan de factures). */
  vision: boolean
  /** Serveur sur le réseau de l'entreprise : doit être joignable depuis Internet. */
  local?: boolean
  note: string
  keyUrl?: string
}

export const LLM_PRESETS: LlmPreset[] = [
  { id: 'gemini', label: 'Google Gemini (AI Studio)', kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.5-flash-lite', needsKey: true, vision: true, note: 'Palier gratuit avec quotas par minute et par jour.', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'groq', label: 'Groq', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', model: 'qwen/qwen3.8-27b', needsKey: true, vision: false, note: 'Gratuit sans carte, très rapide (environ 1 000 requêtes par jour et par modèle).', keyUrl: 'https://console.groq.com/keys' },
  { id: 'openrouter', label: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'openrouter/free', needsKey: true, vision: false, note: 'Modèles « :free » ou routeur openrouter/free ; 50 requêtes par jour sans crédit acheté.', keyUrl: 'https://openrouter.ai/keys' },
  { id: 'mistral', label: 'Mistral AI', kind: 'openai', baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', needsKey: true, vision: false, note: 'Plan gratuit sans carte (numéro de téléphone demandé), bon en français.', keyUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'nvidia', label: 'NVIDIA (build.nvidia.com)', kind: 'openai', baseUrl: 'https://integrate.api.nvidia.com/v1', model: 'openai/gpt-oss-120b', needsKey: true, vision: false, note: 'Catalogue de modèles ouverts, gratuit pour le prototypage.', keyUrl: 'https://build.nvidia.com' },
  { id: 'cohere', label: 'Cohere', kind: 'openai', baseUrl: 'https://api.cohere.ai/compatibility/v1', model: 'command-a-03-2025', needsKey: true, vision: false, note: 'Clé d\u2019essai : environ 1 000 appels par mois.', keyUrl: 'https://dashboard.cohere.com/api-keys' },
  { id: 'ollama', label: 'Ollama (local)', kind: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b', needsKey: false, vision: false, local: true, note: 'Modèle sur votre machine. Exposez-le par une adresse publique (tunnel) pour que BelloSuite l\u2019atteigne.' },
  { id: 'lmstudio', label: 'LM Studio (local)', kind: 'openai', baseUrl: 'http://localhost:1234/v1', model: 'local-model', needsKey: false, vision: false, local: true, note: 'Serveur local compatible OpenAI, à exposer par une adresse publique.' },
  { id: 'custom', label: 'Autre (compatible OpenAI)', kind: 'openai', baseUrl: 'https://', model: '', needsKey: false, vision: false, note: 'Toute API au format OpenAI : adresse de base se terminant en général par /v1.' },
]

export const presetById = (id: string) => LLM_PRESETS.find(p => p.id === id) ?? LLM_PRESETS[LLM_PRESETS.length - 1]
