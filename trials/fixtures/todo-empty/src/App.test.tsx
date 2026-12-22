import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import App from './App'

afterEach(cleanup)

test('제목을 보여 준다', () => {
  render(<App />)
  expect(screen.getByRole('heading', { name: '할 일' })).toBeTruthy()
})
