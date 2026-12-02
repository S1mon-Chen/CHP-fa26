import { useState } from 'react'
import { Button, Pagination } from 'antd'
import { useBooks } from '../context/useBooks'
import { useCart } from '../context/useCart'
import { useAuth } from '../context/useAuth'
import { searchBooks } from '../services/bookService'

function QueryPlan({ filters }) {
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState('')
  async function explain() {
    try { setPlan(await searchBooks({ ...filters, explain: true })); setError('') }
    catch (e) { setError(e.message) }
  }
  return <details className="shop-inspect"><summary>查看本次检索的执行计划</summary>
    <Button onClick={explain}>执行 EXPLAIN</Button>
    {error && <p role="alert">{error}</p>}
    {plan && <><p><code>{plan.sql}</code></p><div className="table-wrap"><table>
      <thead><tr>{['查询','type','key','rows（估算）','Extra'].map(c => <th key={c}>{c}</th>)}</tr></thead>
      <tbody>{[['忽略复合索引',plan.baseline],['当前检索',plan.indexed]].map(([name,row]) =>
        <tr key={name}><td>{name}</td><td>{row.type}</td><td>{row.key ?? 'NULL'}</td><td>{row.rows}</td><td>{row.Extra}</td></tr>)}</tbody>
    </table></div></>}
  </details>
}

export default function HomePage() {
  const { result, filters, update, loading, error, fetchBooks, viewBookDetail } = useBooks()
  const { addToCart } = useCart()
  const { currentUser, setIsLoginModalOpen } = useAuth()
  return <section className="shelf">
    <h2>图书商城</h2>
    <div className="shelf-filters">
      <label>类别 <select value={filters.category} onChange={e => update({ category: e.target.value })}>
        <option value="">全部类别</option>{['计算机','文学','历史','艺术','经济'].map(c => <option key={c}>{c}</option>)}
      </select></label>
      <label>价格 <select value={filters.minPrice === undefined ? '' : filters.minPrice} onChange={e => {
        if (e.target.value === '') update({ minPrice: undefined, maxPrice: undefined })
        else update({ minPrice: Number(e.target.value), maxPrice: e.target.selectedOptions[0].dataset.max ? Number(e.target.selectedOptions[0].dataset.max) : undefined })
      }}><option value="">全部价格</option><option value="0" data-max="50">0–50 元</option>
        <option value="50" data-max="100">50–100 元</option><option value="100">100 元及以上</option></select></label>
      <span aria-live="polite">{loading ? '正在检索…' : '共 ' + result.total.toLocaleString('zh-CN') + ' 本'}</span>
    </div>
    {error && <p role="alert">{error} <Button onClick={fetchBooks}>重试</Button></p>}
    <div className="books-grid">{result.items.map(book => <article key={book.id} className="shop-book">
      <button className="jacket" data-category={book.category} onClick={() => viewBookDetail(book)} aria-label={'查看《' + book.title + '》详情'}>
        <small>{book.category}</small><strong>{book.title}</strong><span>{book.author}</span>
      </button>
      <div className="shop-buy"><b>¥{Number(book.price).toFixed(2)}</b>
        <Button disabled={!book.stock} onClick={() => currentUser ? addToCart(book) : setIsLoginModalOpen(true)}>
          {book.stock ? '加入购物车' : '暂时缺货'}</Button></div>
    </article>)}</div>
    {!loading && !error && result.total === 0 && <p>没有找到符合条件的图书。</p>}
    <Pagination current={filters.page} pageSize={result.pageSize} total={result.total} showSizeChanger={false}
      onChange={page => update({ page })} />
    <QueryPlan key={JSON.stringify(filters)} filters={filters}/>
  </section>
}
