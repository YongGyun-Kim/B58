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

const editInput = (name: string) =>
  screen.queryByRole<HTMLInputElement>('textbox', { name: `${name} 글` })
const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }))

// 할 일을 순서대로 추가하고 첫째 할 일의 입력 칸을 새 글로 바꾼다.
async function editFirst(draft: string, ...texts: string[]) {
  render(<App />)
  for (const value of texts) await userEvent.type(input(), `${value}{Enter}`)
  await press(`${texts[0]} 수정`)
  await userEvent.clear(editInput(texts[0])!)
  await userEvent.type(editInput(texts[0])!, draft)
}

test('FR1 "수정" 버튼을 누르면 현재 글이 든 입력 칸에 커서를 둔다', async () => {
  render(<App />)
  await userEvent.type(input(), '우유 사기{Enter}')
  await press('우유 사기 수정')
  expect(editInput('우유 사기')?.value).toBe('우유 사기')
  expect(document.activeElement).toBe(editInput('우유 사기'))
})

test.each(['Enter', '저장'])(
  'FR2 %s 로 앞뒤 공백을 뺀 글을 저장하고 완료 표시와 순서를 유지한다',
  async (how) => {
    render(<App />)
    await userEvent.type(input(), '우유 사기{Enter}')
    await userEvent.type(input(), '빨래하기{Enter}')
    await userEvent.click(checkbox('우유 사기'))
    await press('우유 사기 수정')
    await userEvent.clear(editInput('우유 사기')!)
    await userEvent.type(editInput('우유 사기')!, ' 두유 사기 ')
    if (how === 'Enter') await userEvent.keyboard('{Enter}')
    else await press('저장')
    expect(itemTexts()).toEqual(['두유 사기', '빨래하기'])
    expect(checkbox('두유 사기').checked).toBe(true)
  },
)

test.each(['Escape', '취소'])(
  'FR3 %s 로 글을 바꾸지 않고 편집을 끝낸다',
  async (how) => {
    await editFirst('두유 사기', '우유 사기')
    if (how === 'Escape') await userEvent.keyboard('{Escape}')
    else await press('취소')
    expect(itemTexts()).toEqual(['우유 사기'])
    expect(editInput('우유 사기')).toBeNull()
  },
)

test('FR4 공백뿐인 글은 저장하지 않고 편집 상태를 유지한다', async () => {
  await editFirst('   ', '우유 사기')
  await press('저장')
  expect(editInput('우유 사기')).toBeTruthy()
  await press('취소')
  expect(itemTexts()).toEqual(['우유 사기'])
})

test('FR6 다른 할 일을 수정하면 저장하지 않은 입력값을 버린다', async () => {
  await editFirst('두유 사기', '우유 사기', '빨래하기')
  await press('빨래하기 수정')
  expect(editInput('우유 사기')).toBeNull()
  expect(editInput('빨래하기')?.value).toBe('빨래하기')
  expect(itemTexts()[0]).toBe('우유 사기')
})

const clearButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: '완료한 할 일 삭제' })

test('FR2 완료 할 일이 없으면 "완료한 할 일 삭제" 버튼을 비활성으로 둔다', async () => {
  render(<App />)
  expect(clearButton().disabled).toBe(true)
  await userEvent.type(input(), '빨래하기{Enter}')
  expect(clearButton().disabled).toBe(true)
})

test('FR3 숨긴 완료 할 일도 일괄 삭제한다', async () => {
  render(<App />)
  await userEvent.type(input(), '우유 사기{Enter}')
  await userEvent.type(input(), '빨래하기{Enter}')
  await userEvent.click(checkbox('우유 사기'))
  await userEvent.click(checkbox('완료 숨기기'))
  await userEvent.click(clearButton())
  await userEvent.click(checkbox('완료 숨기기'))
  expect(itemTexts()).toEqual(['빨래하기'])
})

test('FR5 편집 중인 완료 할 일을 일괄 삭제하면 편집을 끝낸다', async () => {
  render(<App />)
  await userEvent.type(input(), '우유 사기{Enter}')
  await userEvent.click(checkbox('우유 사기'))
  await press('우유 사기 수정')
  await userEvent.click(clearButton())
  await userEvent.type(input(), '두유 사기{Enter}')
  expect(itemTexts()).toEqual(['두유 사기'])
  expect(editInput('두유 사기')).toBeNull()
})

test('FR7 다른 탭에서 삭제하면 편집 상태를 끝낸다', async () => {
  await editFirst('두유 사기', '우유 사기')
  const sync = (todos: unknown[]) => {
    localStorage.setItem('todos', JSON.stringify(todos))
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'todos' }))
    })
  }
  sync([])
  expect(editInput('우유 사기')).toBeNull()
  expect(itemTexts()).toEqual([])
  // 같은 id로 새 할 일이 생겨도 편집 상태가 되살아나지 않는다.
  sync([{ id: 1, text: '빨래하기', done: false }])
  expect(itemTexts()).toEqual(['빨래하기'])
})
