import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { addExpense, parseExpenses, readRaw } from './expenses'
import Home from './page'

// jsdom에는 showModal이 없다.
HTMLDialogElement.prototype.showModal ??= function () {
  this.open = true
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const add = (description: string) =>
  addExpense({ date: '2026-12-14', description, amount: 9000 })
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))
const stored = () => parseExpenses(readRaw()).map((e) => e.description)

test('FR1 삭제를 누르면 지우지 않고 확인 대화상자를 띄운다', () => {
  add('점심')
  render(<Home />)
  click('점심 삭제')
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(stored()).toEqual(['점심'])
})

test('FR2 확인 대화상자에 질문과 지출의 날짜, 내용, 금액을 보여 준다', () => {
  add('점심')
  render(<Home />)
  click('점심 삭제')
  const text = screen.getByRole('dialog').textContent
  for (const part of ['이 지출을 삭제할까요?', '2026-12-14', '점심', '₩9,000'])
    expect(text).toContain(part)
})

test('FR3 대화상자의 삭제를 누르면 그 지출만 지우고 닫는다', () => {
  add('점심')
  add('커피')
  render(<Home />)
  click('점심 삭제')
  click('삭제')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(stored()).toEqual(['커피'])
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
})

test('FR4 취소를 누르면 지우지 않고 닫는다', () => {
  add('점심')
  render(<Home />)
  click('점심 삭제')
  click('취소')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(stored()).toEqual(['점심'])
})
