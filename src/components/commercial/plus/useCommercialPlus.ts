'use client'

/**
 * Traductions du namespace « CommercialPlus » (fonctionnalités parité Triodax), lues dans
 * messages/{fr,en,ar}.json comme le reste de l'application.
 */
import { useTranslations } from 'next-intl'

export type PlusT = ReturnType<typeof useTranslations<'CommercialPlus'>>

export function useCommercialPlus(): PlusT {
  return useTranslations('CommercialPlus')
}
