import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'
import App from './App'

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

const input = () =>
  screen.getByRole<HTMLInputElement>('textbox', { name: '할 일' })
const checkbox = (name: string) =>
  screen.getByRole<HTMLInputElement>('checkbox', { name })
const itemTexts = () =>
  screen
    .queryAllByRole('listitem')
    .map((item) => item.querySelector('label')?.textContent)

test('제목을 보여 준다', () => {
  render(<App />)
  expect(screen.getByRole('heading', { name: '할 일' })).toBeTruthy()
})

test('FR1 Enter 키로 할 일을 목록 맨 아래에 미완료로 추가한다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '우유 사기{Enter}')
  await user.type(input(), '빨래하기{Enter}')
  expect(itemTexts()).toEqual(['우유 사기', '빨래하기'])
  expect(checkbox('빨래하기').checked).toBe(false)
})

test('FR1 "추가" 버튼으로 할 일을 추가한다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '빨래하기')
  await user.click(screen.getByRole('button', { name: '추가' }))
  expect(itemTexts()).toEqual(['빨래하기'])
})

test('FR2 할 일을 추가하면 입력 칸을 비운다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '빨래하기')
  await user.click(screen.getByRole('button', { name: '추가' }))
  expect(input().value).toBe('')
})

test('FR3 빈 글과 공백만 있는 글은 추가하지 않는다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '{Enter}')
  expect(itemTexts()).toEqual([])
  await user.type(input(), '   {Enter}')
  expect(itemTexts()).toEqual([])
})

test('FR4 앞뒤 공백을 뺀 글을 추가한다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '  빨래하기  {Enter}')
  expect(itemTexts()).toEqual(['빨래하기'])
})

test('FR6 완료 할 일의 체크박스를 누르면 미완료로 바꾼다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '우유 사기{Enter}')
  await user.click(checkbox('우유 사기'))
  expect(checkbox('우유 사기').checked).toBe(true)
  await user.click(checkbox('우유 사기'))
  expect(checkbox('우유 사기').checked).toBe(false)
})

test('FR9 다른 탭에서 바뀐 목록을 보여 준다', () => {
  render(<App />)
  localStorage.setItem(
    'todos',
    JSON.stringify([{ id: 1, text: '우유 사기', done: false }]),
  )
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'todos' }))
  })
  expect(itemTexts()).toEqual(['우유 사기'])
})

test('FR1 할 일마다 "삭제" 버튼을 1개씩 보여 준다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '우유 사기{Enter}')
  await user.type(input(), '빨래하기{Enter}')
  expect(
    screen.getAllByRole('button', { name: '우유 사기 삭제' }),
  ).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: '빨래하기 삭제' })).toHaveLength(
    1,
  )
})

test('FR3 완료 할 일의 "삭제" 버튼을 누르면 삭제한다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '우유 사기{Enter}')
  await user.click(checkbox('우유 사기'))
  await user.click(screen.getByRole('button', { name: '우유 사기 삭제' }))
  expect(itemTexts()).toEqual([])
})

test('FR2 숨기기를 해제하면 숨긴 할 일을 원래 순서로 보여 준다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '우유 사기{Enter}')
  await user.type(input(), '빨래하기{Enter}')
  await user.click(checkbox('우유 사기'))
  await user.click(checkbox('완료 숨기기'))
  expect(itemTexts()).toEqual(['빨래하기'])
  await user.click(checkbox('완료 숨기기'))
  expect(itemTexts()).toEqual(['우유 사기', '빨래하기'])
  expect(checkbox('우유 사기').checked).toBe(true)
  expect(checkbox('빨래하기').checked).toBe(false)
})

test('FR3 숨기기 상태에서 완료로 바꾼 할 일을 숨긴다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '빨래하기{Enter}')
  await user.click(checkbox('완료 숨기기'))
  await user.click(checkbox('빨래하기'))
  expect(itemTexts()).toEqual([])
})

test('FR2 추가, 완료, 완료 해제, 삭제에 맞춰 남은 할 일의 수를 바꾼다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '빨래하기{Enter}')
  await user.type(input(), '우유 사기{Enter}')
  expect(screen.getByText('남은 할 일 2개')).toBeTruthy()
  await user.click(checkbox('우유 사기'))
  expect(screen.getByText('남은 할 일 1개')).toBeTruthy()
  await user.click(checkbox('우유 사기'))
  expect(screen.getByText('남은 할 일 2개')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '우유 사기 삭제' }))
  expect(screen.getByText('남은 할 일 1개')).toBeTruthy()
})

test('FR3 완료 할 일을 숨겨도 남은 할 일의 수는 같다', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.type(input(), '빨래하기{Enter}')
  await user.type(input(), '우유 사기{Enter}')
  await user.click(checkbox('우유 사기'))
  await user.click(checkbox('완료 숨기기'))
  expect(itemTexts()).toEqual(['빨래하기'])
  expect(screen.getByText('남은 할 일 1개')).toBeTruthy()
})

test('FR4 저장된 할 일이 없으면 남은 할 일을 0개로 보여 준다', () => {
  render(<App />)
  expect(screen.getByText('남은 할 일 0개')).toBeTruthy()
})

test.each(['JSON이 아닌 값', '{"a":1}', '[{"text":1}]', '[null]'])(
  'FR8 저장된 값 %s 은 빈 목록과 입력 칸을 보여 준다',
  (stored) => {
    localStorage.setItem('todos', stored)
    render(<App />)
    expect(input()).toBeTruthy()
    expect(itemTexts()).toEqual([])
  },
)
