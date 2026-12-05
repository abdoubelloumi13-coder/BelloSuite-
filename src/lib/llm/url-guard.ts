/**
 * Contrôle des adresses de fournisseurs saisies par un administrateur (protection SSRF) :
 * https obligatoire et hôte public, sauf si AI_ALLOW_PRIVATE_URLS=1 (installation auto-hébergée
 * où le modèle local tourne sur le même réseau que BelloSuite).
 */
import { lookup } from 'dns/promises'
import { isIP } from 'net'

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase()
    if (v === '::1' || v === '::') return true
    if (v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) return true
    const m = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    return m ? isPrivateAddress(m[1]) : false
  }
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some(x => !(x >= 0 && x <= 255))) return true
  const [a, b] = p
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
}

export const allowPrivate = (env: Record<string, string | undefined> = process.env) => env.AI_ALLOW_PRIVATE_URLS === '1'

/** Erreur lisible si l'adresse est refusée, null sinon. Format seulement (pas de DNS). */
export function checkUrlFormat(raw: string, env: Record<string, string | undefined> = process.env): string | null {
  let u: URL
  try { u = new URL(raw) } catch { return 'Adresse invalide' }
  if (u.username || u.password) return 'L\u2019adresse ne doit pas contenir d\u2019identifiants'
  if (allowPrivate(env)) return ['http:', 'https:'].includes(u.protocol) ? null : 'Adresse http(s) attendue'
  if (u.protocol !== 'https:') return 'Adresse https obligatoire (un modèle local doit être exposé par une adresse publique https, par exemple via un tunnel)'
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return 'Adresse locale non joignable depuis le serveur : exposez le modèle par une adresse publique'
  if (isIP(host) && isPrivateAddress(host)) return 'Adresse privée refusée'
  return null
}

/** Vérification complète, avec résolution DNS (l'hôte ne doit pas pointer vers une adresse privée). */
export async function checkUrl(raw: string, env: Record<string, string | undefined> = process.env): Promise<string | null> {
  const f = checkUrlFormat(raw, env)
  if (f || allowPrivate(env)) return f
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, '')
  if (isIP(host)) return null
  try {
    const addrs = await lookup(host, { all: true })
    if (!addrs.length) return 'Hôte introuvable'
    if (addrs.some(a => isPrivateAddress(a.address))) return 'L\u2019hôte pointe vers une adresse privée'
    return null
  } catch {
    return 'Hôte introuvable'
  }
}
