import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { BooksContext } from '../context/useBooks'
import SemanticSearchPage from '../pages/SemanticSearchPage'

const book = {
  id: 3, title: 'Redis 设计与实现', author: '黄健宏', category: '计算机',
  price: 79, description: '讨论键值数据库的淘汰策略。', score: 0.53877956,
}
const open = vi.fn()
const reply = (books, status = 200) => new Response(JSON.stringify(books), { status })
const submit = () => fireEvent.click(screen.getByRole('button', { name: '语义搜索' }))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  render(<BooksContext.Provider value={{ viewBookDetail: open }}><SemanticSearchPage /></BooksContext.Provider>)
})
afterEach(() => vi.unstubAllGlobals())

it('submits the description with filters and opens the ranked catalogue item', async () => {
  fetch.mockResolvedValue(reply([book]))
  fireEvent.change(screen.getByLabelText('找书描述'), { target: { value: ' 缓存 & 淘汰？ ' } })
  fireEvent.change(screen.getByLabelText('分类'), { target: { value: '计算机' } })
  fireEvent.change(screen.getByLabelText('最高价（元）'), { target: { value: '79' } })
  fireEvent.change(screen.getByLabelText('最多显示'), { target: { value: '1' } })
  expect(fetch).not.toHaveBeenCalled()
  submit()
  expect(await screen.findByText('0.5388')).toBeTruthy()
  const url = new URL(fetch.mock.calls[0][0], 'http://localhost')
  expect(url.pathname).toBe('/api/books/semantic-search')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    q: '缓存 & 淘汰？', topK: '1', maxPrice: '79', category: '计算机',
  })
  expect(screen.getByText('¥79.00')).toBeTruthy()
  expect(screen.getByText(book.description)).toBeTruthy()
  fireEvent.click(screen.getByText(book.title))
  expect(open).toHaveBeenCalledWith(book)
})

it('disables blank queries and distinguishes an outage from a valid empty result', async () => {
  fetch.mockResolvedValueOnce(reply({}, 503)).mockResolvedValueOnce(reply([]))
  expect(screen.getByText('语义搜索').disabled).toBe(true)
  fireEvent.click(screen.getByText(/缓存塞满/))
  expect((await screen.findByRole('alert')).textContent).toContain('暂时不可用')
  fireEvent.change(screen.getByLabelText('最高价（元）'), { target: { value: '0' } })
  submit()
  expect(await screen.findByText(/没有符合条件的书/)).toBeTruthy()
  expect(fetch.mock.calls[1][0]).toContain('maxPrice=0')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('cancels the pending search when the reader changes the description', async () => {
  fetch.mockImplementation(() => new Promise(() => {}))
  fireEvent.click(screen.getByText(/两台服务器/))
  const { signal } = fetch.mock.calls[0][1]
  expect(signal.aborted).toBe(false)
  fireEvent.change(screen.getByLabelText('找书描述'), { target: { value: '想读文学' } })
  expect(signal.aborted).toBe(true)
  expect(screen.getByText('语义搜索').disabled).toBe(false)
})
