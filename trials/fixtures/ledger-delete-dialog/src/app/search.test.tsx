import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { addExpense } from './expenses'
import Home from './page'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 14, 12))
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const add = (description: string, amount = 1000) =>
  addExpense({ date: '2026-12-14', description, amount })
const search = (value: string) =>
  fireEvent.change(screen.getByLabelText('내용 검색'), { target: { value } })
const lines = () =>
  screen.queryAllByRole('listitem').map((item) => item.textContent)

test('FR1 내용에 검색어가 들어 있는 지출만 보여 준다', () => {
  add('점심 김밥')
  add('커피')
  add('저녁')
  render(<Home />)
  search('김밥')
  expect(lines()).toHaveLength(1)
  expect(lines()[0]).toContain('점심 김밥')
})

test('FR2 영문 대소문자를 같은 글자로 본다', () => {
  add('Netflix')
  render(<Home />)
  search('netflix')
  expect(lines()).toHaveLength(1)
  expect(lines()[0]).toContain('Netflix')
})

test('FR3 검색어에 공백만 남기면 모든 지출을 보여 준다', () => {
  add('커피')
  add('저녁')
  render(<Home />)
  search('커피')
  expect(lines()).toHaveLength(1)
  search('   ')
  expect(lines()).toHaveLength(2)
})

test('FR4 맞는 지출이 없으면 안내 문구를 보여 준다', () => {
  add('커피')
  render(<Home />)
  search('택시')
  expect(lines()).toHaveLength(0)
  expect(screen.getByText('찾는 지출이 없어요.')).toBeTruthy()
})

test('FR5 검색해도 이번 달 합계는 바뀌지 않는다', () => {
  add('커피', 2000)
  add('저녁', 3000)
  render(<Home />)
  search('커피')
  expect(screen.getByTestId('total').textContent).toBe('₩5,000')
})
