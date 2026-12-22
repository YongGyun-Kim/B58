'use client'

import { useSyncExternalStore } from 'react'
import { monthlyTotals, parseExpenses, readRaw, subscribe } from '../expenses'
import { won } from '../won'

export default function Monthly() {
  // 서버에는 localStorage가 없어서 브라우저에서만 그린다.
  const raw = useSyncExternalStore(subscribe, readRaw, () => null)
  if (raw === null) return null

  const totals = monthlyTotals(parseExpenses(raw))
  if (totals.length === 0) return <p>아직 적은 지출이 없어요.</p>

  return (
    <ul>
      {totals.map(([month, total]) => {
        const [year, number] = month.split('-')
        return (
          <li key={month}>
            {year}년 {Number(number)}월 <strong>{won(total)}</strong>
          </li>
        )
      })}
    </ul>
  )
}
