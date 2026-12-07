/**
 * E-mails de la validation des entreprises (meilleur effort : sans fournisseur e-mail, rien n'est envoyé).
 * Destinataires super admin : utilisateurs SUPER_ADMIN actifs en base, plus SUPER_ADMIN_NOTIFY_EMAIL (liste séparée par des virgules).
 */
import { prisma } from './db'
import { sendMail } from './mailer'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://bellosuite.vercel.app').replace(/\/$/, '')

export async function notifyNewTenantRequest(r: { company: string; subdomain: string; email: string; modules: string[] }) {
  const admins = await prisma.user.findMany({ where: { role: 'SUPER_ADMIN', isActive: true }, select: { email: true } })
  const extra = (process.env.SUPER_ADMIN_NOTIFY_EMAIL || '').split(',').map(s => s.trim()).filter(Boolean)
  const to = [...new Set([...admins.map(a => a.email), ...extra])]
  if (!to.length) return
  const link = `${appUrl()}/fr/super-admin`
  await sendMail({
    to,
    subject: `Nouvelle entreprise à valider : ${r.company}`,
    text: `${r.company} (${r.subdomain}) demande un espace BelloSuite.\nCompte : ${r.email}\nModules demandés : ${r.modules.join(', ') || 'aucun'}\nValider : ${link}`,
    html: `<p><b>${esc(r.company)}</b> (${esc(r.subdomain)}) demande un espace BelloSuite.</p><p>Compte : ${esc(r.email)}<br>Modules demandés : ${esc(r.modules.join(', ') || 'aucun')}</p><p><a href="${link}">Ouvrir le tableau super admin</a></p>`,
  })
}

export async function notifyTenantApproved(tenantId: string) {
  const [tenant, users] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    prisma.user.findMany({ where: { tenantId, role: 'ADMIN', isActive: true }, select: { email: true } }),
  ])
  if (!tenant || !users.length) return
  const link = `${appUrl()}/fr/login`
  await sendMail({
    to: users.map(u => u.email),
    subject: 'Votre espace BelloSuite est activé',
    text: `Bonne nouvelle : l'espace ${tenant.name} est activé. Votre essai gratuit de 14 jours commence aujourd'hui.\nConnexion : ${link}`,
    html: `<p>Bonne nouvelle : l'espace <b>${esc(tenant.name)}</b> est activé. Votre essai gratuit de 14 jours commence aujourd'hui.</p><p><a href="${link}">Se connecter</a></p>`,
  })
}
