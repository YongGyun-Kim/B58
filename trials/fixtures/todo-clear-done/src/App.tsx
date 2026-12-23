import { useEffect, useState, type SubmitEvent } from 'react'

type Todo = { id: number; text: string; done: boolean }

const STORAGE_KEY = 'todos'

function isTodo(value: unknown): value is Todo {
  const todo = value as Partial<Todo> | null
  return (
    typeof todo?.id === 'number' &&
    typeof todo.text === 'string' &&
    typeof todo.done === 'boolean'
  )
}

// 저장된 값을 할 일 목록으로 읽을 수 없으면 빈 목록으로 시작한다.
function loadTodos(): Todo[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(value) && value.every(isTodo) ? value : []
  } catch {
    return []
  }
}

function App() {
  const [todos, setTodos] = useState(loadTodos)
  const [text, setText] = useState('')
  const [editing, setEditing] = useState<{ id: number; draft: string } | null>(
    null,
  )
  const [hideDone, setHideDoneState] = useState(
    () => sessionStorage.getItem('hideDone') === '1',
  )
  const setHideDone = (value: boolean) => {
    sessionStorage.setItem('hideDone', value ? '1' : '0')
    setHideDoneState(value)
  }

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(todos))
  }, [todos])

  // 다른 탭의 변경을 반영하지 않으면 다음 저장 때 그 변경을 덮어쓴다.
  // storage 이벤트의 key가 null이면 저장소 전체를 비운 것이다.
  useEffect(() => {
    function syncTodos(event: StorageEvent) {
      if (event.key === STORAGE_KEY || event.key === null) {
        const next = loadTodos()
        setTodos(next)
        // 지워진 할 일의 편집을 남기면 같은 id의 새 할 일이 편집 상태가 된다.
        setEditing((current) =>
          next.some((todo) => todo.id === current?.id) ? current : null,
        )
      }
    }
    window.addEventListener('storage', syncTodos)
    return () => window.removeEventListener('storage', syncTodos)
  }, [])

  function addTodo(event: SubmitEvent) {
    event.preventDefault()
    const trimmed = text.trim()
    if (!trimmed) return
    const id = Math.max(0, ...todos.map((todo) => todo.id)) + 1
    setTodos([...todos, { id, text: trimmed, done: false }])
    setText('')
  }

  function toggleTodo(id: number) {
    setTodos(
      todos.map((todo) =>
        todo.id === id ? { ...todo, done: !todo.done } : todo,
      ),
    )
  }

  function deleteTodo(id: number) {
    setTodos(todos.filter((todo) => todo.id !== id))
  }

  function deleteDoneTodos() {
    setTodos(todos.filter((todo) => !todo.done))
    // 지워진 할 일의 편집을 남기면 같은 id의 새 할 일이 편집 상태가 된다.
    if (todos.some((todo) => todo.done && todo.id === editing?.id))
      setEditing(null)
  }

  function saveTodo(event: SubmitEvent) {
    event.preventDefault()
    const trimmed = editing?.draft.trim()
    if (!trimmed) return
    setTodos(
      todos.map((todo) =>
        todo.id === editing?.id ? { ...todo, text: trimmed } : todo,
      ),
    )
    setEditing(null)
  }

  const visibleTodos = hideDone ? todos.filter((todo) => !todo.done) : todos

  return (
    <main>
      <h1>할 일</h1>
      <form className="todo-form" onSubmit={addTodo}>
        <input
          aria-label="할 일"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit">추가</button>
      </form>
      <label>
        <input
          type="checkbox"
          autoComplete="off"
          checked={hideDone}
          onChange={(event) => setHideDone(event.target.checked)}
        />
        완료 숨기기
      </label>
      <p>남은 할 일 {todos.filter((todo) => !todo.done).length}개</p>
      <ul className="todo-list">
        {visibleTodos.map((todo) => (
          <li key={todo.id}>
            {editing?.id === todo.id ? (
              <form
                onSubmit={saveTodo}
                onKeyDown={(event) => {
                  // 한글 조합을 취소하는 Escape는 편집을 끝내지 않는다.
                  if (event.key === 'Escape' && !event.nativeEvent.isComposing)
                    setEditing(null)
                }}
              >
                <input
                  autoFocus
                  aria-label={`${todo.text} 글`}
                  value={editing.draft}
                  onChange={(event) =>
                    setEditing({ id: todo.id, draft: event.target.value })
                  }
                />
                <button type="submit">저장</button>
                <button type="button" onClick={() => setEditing(null)}>
                  취소
                </button>
              </form>
            ) : (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={todo.done}
                    onChange={() => toggleTodo(todo.id)}
                  />
                  <span>{todo.text}</span>
                </label>
                <button
                  type="button"
                  aria-label={`${todo.text} 수정`}
                  onClick={() => setEditing({ id: todo.id, draft: todo.text })}
                >
                  수정
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={`${todo.text} 삭제`}
              onClick={() => deleteTodo(todo.id)}
            >
              삭제
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="clear-done"
        disabled={!todos.some((todo) => todo.done)}
        onClick={deleteDoneTodos}
      >
        완료한 할 일 삭제
      </button>
    </main>
  )
}

export default App
