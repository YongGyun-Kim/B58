export type Expense = {
  id: string
  date: string // YYYY-MM-DD
  description: string
  amount: number
}

const KEY = 'expenses'
const listeners = new Set<() => void>()

export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function readRaw() {
  return localStorage.getItem(KEY) ?? '[]'
}

export function parseExpenses(raw: string): Expense[] {
  return JSON.parse(raw)
}

function write(expenses: Expense[]) {
  localStorage.setItem(KEY, JSON.stringify(expenses))
  listeners.forEach((listener) => listener())
}

export function addExpense(expense: Omit<Expense, 'id'>) {
  const id = `${Date.now()}-${Math.random()}`
  write([...parseExpenses(readRaw()), { id, ...expense }])
}

export function removeExpense(id: string) {
  write(parseExpenses(readRaw()).filter((expense) => expense.id !== id))
}

// toISOString()은 UTC라서 현지 날짜와 다를 수 있다.
export function toLocalDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

// 지출이 있는 달만 [YYYY-MM, 합계]로 늦은 달부터 돌려준다.
export function monthlyTotals(expenses: Expense[]) {
  const totals = new Map<string, number>()
  for (const { date, amount } of expenses) {
    const month = date.slice(0, 7)
    totals.set(month, (totals.get(month) ?? 0) + amount)
  }
  return [...totals].sort(([a], [b]) => b.localeCompare(a))
}

export function monthTotal(expenses: Expense[], today: string) {
  const month = today.slice(0, 7)
  return expenses
    .filter((expense) => expense.date.startsWith(month))
    .reduce((sum, expense) => sum + expense.amount, 0)
}
