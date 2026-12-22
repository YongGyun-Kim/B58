import Link from 'next/link'
import Monthly from './monthly'

export default function MonthlyPage() {
  return (
    <main>
      <h1>달별 합계</h1>
      <Link href="/">첫 화면</Link>
      <Monthly />
    </main>
  )
}
