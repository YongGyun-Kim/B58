'use client'

import { type FormEvent, useState, useSyncExternalStore } from 'react'
import {
  addExpense,
  type Expense,
  monthTotal,
  parseExpenses,
  readRaw,
  removeExpense,
  subscribe,
  toLocalDate,
} from './expenses'
import styles from './ledger.module.css'
import { won } from './won'

// 화면에 붙는 즉시 모달로 연다. 첫 버튼인 "취소"가 초점을 받는다.
const openModal = (dialog: HTMLDialogElement | null) => dialog?.showModal()

export default function Ledger() {
  // 서버에는 localStorage와 사용자의 현지 날짜가 없어서 브라우저에서만 그린다.
  const raw = useSyncExternalStore(subscribe, readRaw, () => null)
  return raw === null ? null : <Book raw={raw} />
}

function Book({ raw }: { raw: string }) {
  const [date, setDate] = useState(() => toLocalDate(new Date()))
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState<Expense | null>(null)

  const expenses = parseExpenses(raw)
  const sorted = expenses.toSorted((a, b) => b.date.localeCompare(a.date))
  const keyword = query.trim().toLowerCase()
  const found = sorted.filter((expense) =>
    expense.description.toLowerCase().includes(keyword),
  )
  const total = monthTotal(expenses, toLocalDate(new Date()))

  function save(event: FormEvent) {
    event.preventDefault()
    if (!date || !description.trim() || !amount.trim()) {
      setError('날짜, 내용, 금액을 모두 입력해 주세요.')
      return
    }
    const value = Number(amount)
    if (!/^\d+$/.test(amount.trim()) || !Number.isSafeInteger(value) || !value) {
      setError('금액은 1 이상의 정수로 입력해 주세요.')
      return
    }
    addExpense({ date, description: description.trim(), amount: value })
    setDescription('')
    setAmount('')
    setError('')
  }

  return (
    <>
      <p>
        이번 달 합계 <strong data-testid="total">{won(total)}</strong>
      </p>
      <form className={styles.form} onSubmit={save} noValidate>
        <label>
          날짜
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <label>
          내용
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <label>
          금액(원)
          <input
            inputMode="numeric"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <button type="submit">저장</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <label>
        내용 검색{' '}
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {keyword && found.length === 0 && <p>찾는 지출이 없어요.</p>}
      <ul className={styles.list}>
        {found.map((expense) => (
          <li key={expense.id}>
            <span>{expense.date}</span>
            <span>{expense.description}</span>
            <span>{won(expense.amount)}</span>
            <button
              type="button"
              aria-label={`${expense.description} 삭제`}
              onClick={() => setPending(expense)}
            >
              삭제
            </button>
          </li>
        ))}
      </ul>
      {pending && (
        <dialog
          ref={openModal}
          className={styles.dialog}
          aria-labelledby="confirm-title"
          onClose={() => setPending(null)}
        >
          <p id="confirm-title">이 지출을 삭제할까요?</p>
          <p>
            <span>{pending.date}</span> <span>{pending.description}</span>{' '}
            <span>{won(pending.amount)}</span>
          </p>
          <div className={styles.actions}>
            <button type="button" onClick={() => setPending(null)}>
              취소
            </button>
            <button
              type="button"
              onClick={() => {
                removeExpense(pending.id)
                setPending(null)
              }}
            >
              삭제
            </button>
          </div>
        </dialog>
      )}
    </>
  )
}
