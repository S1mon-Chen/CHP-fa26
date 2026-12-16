import { useEffect, useState } from 'react'
import { Button } from 'antd'
import { ArrowRightOutlined, ReloadOutlined, TeamOutlined } from '@ant-design/icons'
import { useAuth } from '../context/useAuth'
import { useBooks } from '../context/useBooks'
import { useCart } from '../context/useCart'
import { recommendedBooks } from '../services/bookService'
import './RecommendationsPage.css'

function CoverArt({ category }) {
  return <svg viewBox="0 0 240 155" aria-hidden="true">
    {category === '文学' ? <>
      <circle cx="150" cy="64" r="47" fill="#ffe4a4" />
      <path d="M0 121 Q93 62 240 90 V155 H0Z" fill="#b4351f" />
      <path d="M0 95 Q140 101 240 153 V155 H0Z" fill="#632824" />
    </> : category === '艺术' ? <>
      <path d="M45 155V91a82 82 0 0 1 164 0v64" fill="#f5bb62" />
      <path d="M91 155V93a59 59 0 0 1 118 0v62" fill="#ce623d" />
      <path d="M129 155V98a40 40 0 0 1 80 0v57" fill="#fbeed4" />
      <path d="M129 155h80l-80-34z" fill="#223956" />
    </> : category === '经济' ? <>
      <path d="M0 108h45V82h45V56h45V30h45V4h60v151H0" fill="#f4dc9d" />
      <path d="M0 108l45 24V82l45 24V56l45 24V30l45 24V4l60 32v119H0" fill="#a75b2e" />
      <path d="M0 131l240-36v60H0" fill="#753b2d" />
    </> : <>
      <circle cx="72" cy="47" r="22" fill="#f6cf8d" />
      <path d="M0 118Q41 99 121 41T240 49V155H0Z" fill="#a4be9f" />
      <path d="M0 90Q72 48 240 145V155H0Z" fill="#60907b" />
      <path d="M0 154Q170 61 240 71V155H0Z" fill="#133f39" />
    </>}
  </svg>
}

function ReadingList() {
  const { viewBookDetail } = useBooks()
  const [books, setBooks] = useState(null)
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    recommendedBooks({ signal }).then(data => {
      if (!signal.aborted) setBooks(data)
    }).catch(() => { if (!signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [revision])

  function reload() {
    setBooks(null)
    setFailed(false)
    setRevision(n => n + 1)
  }

  return <>
    <div className="reading-intro">
      <p>按一、二度好友的购买人数排序，已排除你买过的书。</p>
      <Button icon={<ReloadOutlined />} loading={!books && !failed} onClick={reload}>
        {failed ? '重试' : '刷新书单'}
      </Button>
    </div>
    {failed ? <p role="alert">暂时无法获取推荐，请稍后重试。</p>
      : !books ? <p role="status">正在获取推荐…</p>
      : !books.length ? <p role="status">暂无好友推荐，去图书商城逛逛吧。</p>
      : <ol className="reading-list">
        {books.map(({ bookId, title, author, category, friendCount }) =>
          <li key={bookId}>
            <button className="reading-book" onClick={() => viewBookDetail({ id: bookId, title, category })}
              aria-label={`查看《${title}》详情，${friendCount} 位好友买过`}>
              <span className="reading-cover" data-category={category}>
                <small>{category}</small>
                <strong>{title}</strong>
                <span>{author}</span>
                <CoverArt category={category} />
              </span>
              <span className="reading-count">
                <TeamOutlined />{friendCount} 位好友买过<ArrowRightOutlined />
              </span>
            </button>
          </li>)}
      </ol>}
  </>
}

export default function RecommendationsPage() {
  const { currentUser, setIsLoginModalOpen } = useAuth()
  const { lastOrder } = useCart()
  return <section className="reading">
    <h2>好友在读</h2>
    {currentUser ? <ReadingList key={`${currentUser.id}-${lastOrder?.id}`} /> : <>
      <p>登录后，看看好友买过哪些你还没买的书。</p>
      <Button type="primary" onClick={() => setIsLoginModalOpen(true)}>登录查看推荐</Button>
    </>}
  </section>
}
