import { useEffect, useRef, useState } from 'react'
import { ArrowRightOutlined, SearchOutlined } from '@ant-design/icons'
import { useBooks } from '../context/useBooks'
import { semanticSearch } from '../services/bookService'
import BookDetailPage from './BookDetailPage'
import './SemanticSearchPage.css'

const suggestions = [
  '两台服务器同时修改订单，怎样避免互相覆盖？',
  '为什么单身时渴望结婚，成家后却想逃走？',
  '缓存塞满后该踢掉哪些旧条目？',
]

function CoverArt({ id, category }) {
  return <svg viewBox="0 0 130 130" aria-hidden="true">
    {id === 8 ? <>
      {[62, 45, 28, 11].map((radius, i) =>
        <circle key={radius} cx="68" cy="66" r={radius}
          fill="none" stroke={i % 2 ? '#f69a62' : '#ffdc96'} strokeWidth="11" />)}
    </> : category === '计算机' ? <>
      {[3, 2, 1, 0].map(i => <g key={i} transform={`translate(0 ${i * 22})`}>
        <path d="M0 30 65 0 130 30 65 60Z" fill={i === 0 ? '#f9cc83' : '#fedfb1'} />
        <path d="M0 30 65 60V74L0 44Z" fill="#dc8052" />
        <path d="M65 60 130 30V44L65 74Z" fill="#feaf70" />
      </g>)}
    </> : category === '文学' || category === '历史' ? <>
      <circle cx="71" cy="47" r="37" fill="#ffd790" />
      <path d="M0 130Q56 51 130 62V130Z" fill="#ed8752" />
      <path d="M0 86Q60 88 130 125V130H0Z" fill="#ffc385" />
    </> : <>
      <path d="M0 130V65a65 65 0 0 1 130 0v65Z" fill="#ffcf91" />
      <path d="M27 130V77a48 48 0 0 1 96 0v53Z" fill="#e87949" />
      <path d="M52 130V88a33 33 0 0 1 66 0v42Z" fill="#ffecca" />
      <path d="M52 130V90l66 40Z" fill="#a7563e" />
    </>}
  </svg>
}

function BookResult({ book, rank, onOpen }) {
  return <li>
    <button className="semantic-book" onClick={() => onOpen(book)}
      aria-label={`查看《${book.title}》详情，相似度 ${book.score.toFixed(4)}`}>
      <span className="semantic-cover" data-color={book.id % 5}>
        <small>{book.category}</small>
        <strong>{book.title}</strong>
        <span>{book.author}</span>
        <CoverArt {...book} />
      </span>
      <span className="semantic-score">
        <span>第 {rank} 名</span>
        <span>余弦相似度 <b>{book.score.toFixed(4)}</b></span>
      </span>
      <span className="semantic-description">{book.description}</span>
      <span className="semantic-price">
        <b>¥{book.price.toFixed(2)}</b><span>查看详情 <ArrowRightOutlined /></span>
      </span>
    </button>
  </li>
}

export default function SemanticSearchPage() {
  const { showDetail, viewBookDetail } = useBooks()
  const [filters, setFilters] = useState({ q: '', category: '', maxPrice: '', topK: '3' })
  const [results, setResults] = useState(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(null)

  useEffect(() => () => request.current?.abort(), [])

  function edit(event) {
    request.current?.abort()
    setFilters({ ...filters, [event.target.name]: event.target.value })
    setResults(null)
    setPending(false)
    setError('')
  }

  async function search(criteria) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    setError('')
    setResults(null)
    setPending(true)
    try {
      const books = await semanticSearch(criteria, { signal })
      if (!signal.aborted) setResults(books)
    } catch (err) {
      if (!signal.aborted) setError(err instanceof TypeError ? '无法连接书城，请检查网络后重试。' : err.message)
    } finally {
      if (!signal.aborted) setPending(false)
    }
  }

  if (showDetail) return <BookDetailPage backLabel="返回语义搜索结果" />
  return <section className="semantic">
    <h2>AI 语义搜书</h2>
    <p>说说想读的故事，或写下一个想弄懂的问题。</p>
    <form onSubmit={e => { e.preventDefault(); search(filters) }}>
      <div className="semantic-query">
        <SearchOutlined />
        <input name="q" type="search" aria-label="找书描述" placeholder="用一句话描述你想读的书"
          required maxLength={300} value={filters.q} onChange={edit} />
        <button type="submit" disabled={pending || !filters.q.trim()}>{pending ? '查找中…' : '语义搜索'}</button>
      </div>
      <div className="semantic-filters">
        <label>分类<select name="category" value={filters.category} onChange={edit}>
          <option value="">全部分类</option>
          {['计算机','文学','历史','艺术','经济'].map(c => <option key={c}>{c}</option>)}
        </select></label>
        <label>最高价（元）<input name="maxPrice" type="number" min="0" max="99999999.99" step="0.01"
          value={filters.maxPrice} placeholder="不限" onChange={edit} /></label>
        <label>最多显示<select name="topK" value={filters.topK} onChange={edit}>
          {[1, 3, 5, 12].map(k => <option value={k} key={k}>{k} 本</option>)}
        </select></label>
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
    {pending && <p role="status">正在查找与描述相近的书…</p>}
    {results === null && !pending && !error && <div className="semantic-examples">
      <h3>试试这样找</h3>
      {suggestions.map(q => <button key={q} onClick={() => {
        const criteria = { ...filters, q }
        setFilters(criteria)
        search(criteria)
      }}>{q}<ArrowRightOutlined /></button>)}
    </div>}
    {results && (results.length === 0
      ? <p role="status">没有符合条件的书，请放宽价格或分类限制。</p>
      : <>
        <div className="semantic-summary">
          <h3>搜索结果</h3>
          <span role="status">{results.length} 本，按相似度从高到低排列</span>
        </div>
        <ol className="semantic-results">{results.map((book, i) =>
          <BookResult key={book.id} book={book} rank={i + 1} onOpen={viewBookDetail} />)}
        </ol>
      </>)}
  </section>
}
