import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { AuthContext } from '../context/useAuth'
import { BooksContext } from '../context/useBooks'
import { CartContext } from '../context/useCart'
import { setAccessToken } from '../services/authToken'
import RecommendationsPage from '../pages/RecommendationsPage'

const viewBookDetail = vi.fn()
const openLogin = vi.fn()
const book = { bookId: 10, title: '乡土中国', category: '历史', author: '费孝通', friendCount: 1 }
const response = data => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })

function page(currentUser, lastOrder) {
  return <AuthContext.Provider value={{ currentUser, setIsLoginModalOpen: openLogin }}>
    <CartContext.Provider value={{ lastOrder }}>
      <BooksContext.Provider value={{ viewBookDetail }}>
        <RecommendationsPage />
      </BooksContext.Provider>
    </CartContext.Provider>
  </AuthContext.Provider>
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear() })

it('prompts visitors to log in without a request', () => {
  render(page(null))
  fireEvent.click(screen.getByText('登录查看推荐'))
  expect(openLogin).toHaveBeenCalledWith(true)
  expect(fetch).not.toHaveBeenCalled()
})

it('loads with the session, opens the matching catalogue book and refreshes after checkout', async () => {
  setAccessToken('reader-token')
  fetch.mockResolvedValueOnce(response([book])).mockResolvedValueOnce(response([]))
  const { rerender } = render(page({ id: 8 }))
  fireEvent.click(await screen.findByRole('button', { name: /乡土中国.*1 位好友买过/ }))
  expect(fetch).toHaveBeenCalledWith('/api/recommend/books', expect.objectContaining({
    method: 'GET', headers: expect.objectContaining({ Authorization: 'Bearer reader-token' }),
  }))
  expect(viewBookDetail).toHaveBeenCalledWith({ id: 10, title: '乡土中国', category: '历史' })
  rerender(page({ id: 8 }, { id: 25 }))
  expect(await screen.findByText(/暂无好友推荐/)).toBeTruthy()
  expect(screen.queryByText('乡土中国')).toBeNull()
})

it('distinguishes service errors from an empty list and retries', async () => {
  fetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response([book]))
  render(page({ id: 8 }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
  expect(await screen.findByText('乡土中国')).toBeTruthy()
})
