import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { addExpense } from '../expenses'
import MonthlyPage from './page'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const add = (date: string, amount: number) =>
  addExpense({ date, description: '점심', amount })
const lines = () =>
  screen.queryAllByRole('listitem').map((item) => item.textContent)

test('FR1 지출이 있는 달마다 합계를 한 줄로 보여 준다', () => {
  add('2025-12-31', 500)
  add('2026-11-30', 1000)
  add('2026-12-01', 2000)
  add('2026-12-31', 3000)
  render(<MonthlyPage />)
  expect(lines()).toHaveLength(3)
  expect(lines()).toEqual(
    expect.arrayContaining([
      '2025년 12월 500원',
      '2026년 11월 1,000원',
      '2026년 12월 5,000원',
    ]),
  )
})

test('FR2 늦은 달을 위에 보여 준다', () => {
  add('2026-11-30', 1)
  add('2025-12-31', 1)
  add('2026-12-01', 1)
  render(<MonthlyPage />)
  expect(lines()).toEqual([
    '2026년 12월 1원',
    '2026년 11월 1원',
    '2025년 12월 1원',
  ])
})

test('FR3 지출이 없으면 안내 문구를 보여 준다', () => {
  render(<MonthlyPage />)
  expect(screen.getByText('아직 적은 지출이 없어요.')).toBeTruthy()
  expect(lines()).toHaveLength(0)
})
