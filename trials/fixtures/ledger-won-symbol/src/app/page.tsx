import Link from 'next/link'
import Ledger from './ledger'

export default function Home() {
  return (
    <main>
      <h1>가계부</h1>
      <Link href="/monthly">달별 합계</Link>
      <Ledger />
    </main>
  )
}
