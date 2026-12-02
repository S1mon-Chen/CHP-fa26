import { useState, useEffect, useCallback } from 'react'
import { BooksContext } from './useBooks'
import { searchBooks } from '../services/bookService'

const defaults = { keyword: '', category: '', page: 1 }
export const BooksProvider = ({ children }) => {
  const [filters, setFilters] = useState(defaults)
  const [result, setResult] = useState({ items: [], total: 0, pageSize: 12 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [currentBook, setCurrentBook] = useState(null)
  const [revision, setRevision] = useState(0)
  const fetchBooks = useCallback(() => setRevision(n => n + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const data = await searchBooks(filters, { signal: controller.signal })
        if (!controller.signal.aborted) { setResult(data); setError('') }
      } catch (e) { if (!controller.signal.aborted) setError(e.message) }
      finally { if (!controller.signal.aborted) setLoading(false) }
    }, 100)
    return () => { clearTimeout(timer); controller.abort() }
  }, [filters, revision])
  useEffect(() => {
    window.addEventListener('bookstore:stock-changed', fetchBooks)
    return () => window.removeEventListener('bookstore:stock-changed', fetchBooks)
  }, [fetchBooks])
  const update = changes => setFilters(old => ({ ...old, page: 1, ...changes }))
  return <BooksContext.Provider value={{ result, filters, update, loading, error, fetchBooks,
    currentBook, showDetail: !!currentBook, viewBookDetail: setCurrentBook, backToHome: () => setCurrentBook(null),
    searchKeyword: filters.keyword, setSearchKeyword: keyword => update({ keyword }) }}>
    {children}
  </BooksContext.Provider>
}
