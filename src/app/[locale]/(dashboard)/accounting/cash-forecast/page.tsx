'use client'

import CashForecastView from '@/components/treasury/CashForecastView'

export default function AccountingCashForecastPage() {
  return (
    <div className="p-4 sm:p-8 max-w-7xl mx-auto">
      <CashForecastView tone="dark" />
    </div>
  )
}
