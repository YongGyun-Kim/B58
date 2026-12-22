import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import Home from './page'

afterEach(cleanup)

test('제목을 보여 준다', () => {
  render(<Home />)
  expect(screen.getByRole('heading', { name: '가계부' })).toBeTruthy()
})
