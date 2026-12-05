/** Validation des paramètres IA saisis dans l'interface. */
import { z } from 'zod'

export const providerSchema = z.object({
  id: z.string().max(60).optional(),
  preset: z.string().max(30),
  label: z.string().trim().max(60).optional(),
  baseUrl: z.string().trim().min(8).max(300),
  model: z.string().trim().max(120),
  key: z.string().max(500).nullable().optional(),
  vision: z.boolean().optional(),
  enabled: z.boolean().optional(),
})
export const aiSettingsSchema = z.object({ usePlatform: z.boolean(), priority: z.enum(['platform', 'tenant']), providers: z.array(providerSchema).max(8) })

