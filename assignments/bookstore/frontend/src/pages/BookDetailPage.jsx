import { useState, useEffect, useCallback } from 'react'
import { Button } from 'antd'
import { useBooks } from '../context/useBooks'
import { useCart } from '../context/useCart'
import { useAuth } from '../context/useAuth'
import { readBook } from '../services/bookService'

export default function BookDetailPage({ backLabel = '返回书架' }) {
  const { currentBook, backToHome } = useBooks()
  const { currentUser, setIsLoginModalOpen } = useAuth()
  const { addToCart } = useCart()
  const [reply, setReply] = useState(null)
  const [probe, setProbe] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(n => n + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    readBook(currentBook.id, { signal: controller.signal }).then(r => {
      if (!controller.signal.aborted) setReply(r)
    }).catch(() => { if (!controller.signal.aborted) setReply({ status: 503 }) })
    window.addEventListener('bookstore:stock-changed', refresh)
    return () => { controller.abort(); window.removeEventListener('bookstore:stock-changed', refresh) }
  }, [currentBook.id, revision, refresh])
  async function inspect(missing) {
    setBusy(true); setProbe('正在读取…')
    try {
      const pause = () => new Promise(resolve => setTimeout(resolve, 1300))
      await pause()
      if (missing) {
        const id = Date.now()
        const a = await readBook(id), b = await readBook(id)
        setProbe('书号 ' + id + '　' + [a,b].map(r => 'HTTP ' + r.status + ' / ' + (r.source ?? '—')).join(' → '))
      } else {
        await readBook(currentBook.id); await pause()
        const results = await Promise.all(Array.from({length:50}, () => readBook(currentBook.id)))
        const count = status => results.filter(r => r.status === status).length
        setProbe('50 次详情请求　HTTP 200 × ' + count(200) + '　HTTP 429 × ' + count(429)
          + '　其他 × ' + (50-count(200)-count(429)) + '　缓存命中 ' + results.filter(r=>r.source==='HIT').length + ' 次')
      }
    } catch (e) { setProbe('读取失败：' + e.message) }
    finally { setBusy(false) }
  }
  const book = reply?.status === 200 ? reply.body : null
  return <section className="product">
    <Button onClick={backToHome}>{backLabel}</Button>
    <h2>{currentBook.title}</h2>
    {book ? <><p>{book.author} · {currentBook.category}</p>
      {currentBook.description && <p>{currentBook.description}</p>}
      <p className="product-price">¥{Number(book.price).toFixed(2)}</p><p>库存 <b>{book.stock}</b> 本</p>
      <Button type="primary" disabled={!book.stock} onClick={() => currentUser ? addToCart(book) : setIsLoginModalOpen(true)}>加入购物车</Button>
    </> : <p role="status">{!reply ? '正在读取详情…' : reply.status === 429 ? '访问频繁，请稍后刷新。' : '图书详情暂时不可用。'}</p>}
    <Button disabled={busy} onClick={refresh}>刷新详情</Button>
    <details className="shop-inspect"><summary>详情访问记录</summary>
      <p aria-live="polite">本次读取 · HTTP {reply?.status ?? '…'} · X-Cache {reply?.source ?? '—'}</p>
      <Button disabled={busy} onClick={() => inspect(false)}>并发读取本书 50 次</Button>
      <Button disabled={busy} onClick={() => inspect(true)}>检查缺失书号</Button>
      <p role="status">{probe}</p>
    </details>
  </section>
}
