import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import Home from './page'

// jsdom에는 showModal이 없다.
HTMLDialogElement.prototype.showModal ??= function () {
  this.open = true
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 14, 12))
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const items = () => screen.queryAllByRole('listitem')
const total = () => screen.getByTestId('total').textContent

function save(amount: string, date = '2026-12-14', description = '점심') {
  fireEvent.change(input('날짜'), { target: { value: date } })
  fireEvent.change(input('내용'), { target: { value: description } })
  fireEvent.change(input('금액(원)'), { target: { value: amount } })
  fireEvent.click(screen.getByRole('button', { name: '저장' }))
}

test('FR1 저장한 지출을 목록에 추가한다', () => {
  render(<Home />)
  save('9000')
  expect(items()).toHaveLength(1)
  expect(items()[0].textContent).toContain('2026-12-14')
  expect(items()[0].textContent).toContain('점심')
  expect(items()[0].textContent).toContain('₩9,000')
})

test('FR2 합계에는 이번 달 1일부터 말일까지의 지출만 더한다', () => {
  render(<Home />)
  save('1000', '2026-11-30')
  save('2000', '2026-12-01')
  save('3000', '2026-12-31')
  save('4000', '2027-01-01')
  expect(total()).toBe('₩5,000')
})

test.each(['날짜', '내용', '금액'])('FR4 %s이 비면 저장하지 않는다', (field) => {
  render(<Home />)
  save(
    field === '금액' ? '' : '9000',
    field === '날짜' ? '' : '2026-12-14',
    field === '내용' ? '   ' : '점심',
  )
  expect(items()).toHaveLength(0)
  expect(screen.getByRole('alert')).toBeTruthy()
})

test.each(['0', '-100', '1.5'])('FR5 금액 %s은 저장하지 않는다', (amount) => {
  render(<Home />)
  save(amount)
  expect(items()).toHaveLength(0)
  expect(screen.getByRole('alert')).toBeTruthy()
})

test('FR6 날짜 입력란에 오늘을 채운다', () => {
  render(<Home />)
  expect(input('날짜').value).toBe('2026-12-14')
})

test('FR7 지출을 날짜의 내림차순으로 보여 준다', () => {
  render(<Home />)
  save('1000', '2026-11-30')
  save('2000', '2026-12-14')
  cleanup()
  render(<Home />)
  expect(items()[0].textContent).toContain('2026-12-14')
  expect(items()[1].textContent).toContain('2026-11-30')
})

test('FR8 삭제한 지출을 목록과 합계에서 뺀다', () => {
  render(<Home />)
  save('2000', '2026-12-14', '커피')
  save('3000', '2026-12-14', '저녁')
  fireEvent.click(screen.getByRole('button', { name: '커피 삭제' }))
  fireEvent.click(screen.getByRole('button', { name: '삭제' }))
  expect(items()).toHaveLength(1)
  expect(items()[0].textContent).toContain('₩3,000')
  expect(total()).toBe('₩3,000')
})

test('FR1 이번 달 지출이 없으면 합계를 ₩0으로 보여 준다', () => {
  render(<Home />)
  expect(total()).toBe('₩0')
})

test('FR2 지출 목록의 금액을 원화 기호 형식으로 보여 준다', () => {
  render(<Home />)
  save('9000')
  expect(items()[0].textContent).toContain('₩9,000')
  expect(items()[0].textContent).not.toContain('9,000원')
})
