#!/usr/bin/env python3
"""Read-only acceptance checks against the running bookstore and the assignment 10 graph."""
import json
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

client = build_opener(ProxyHandler({}))


def request(path, token=None, body=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    data = json.dumps(body).encode() if body else None
    with client.open(Request('http://127.0.0.1:5173/api/' + path, data, headers), timeout=15) as r:
        return json.load(r)


def login(username, password):
    return request('auth/login', body={'username': username, 'password': password})['accessToken']


def check(condition, message):
    if not condition:
        raise AssertionError(message)
    print('PASS', message)


endpoint = 'recommend/books'
try:
    request(endpoint)
    raise AssertionError('访客不应获得个人书单')
except HTTPError as error:
    check(error.code == 401, '未登录时返回 401')

token = login('student', 'bookstore-demo-2026')
orders = request('orders', token)
ordered = {i['bookId'] for o in orders if o['status'] != 'CANCELLED' for i in o['orderItems']}
books = request(endpoint, token)
# carol is reachable through both alice and bob. She is the only buyer of book 10.
expected = [(4, 3), (6, 2), (12, 2), (10, 1)]
check([(b['bookId'], b['friendCount']) for b in books] == [row for row in expected if row[0] not in ordered],
      '一至二度好友按人去重，人数降序，同分按书号升序')
check(all(b['bookId'] not in ordered | {7, 9} for b in books), '排除本人已购、未取消订单和三度好友独购的书')
catalog = {b['id']: b for b in request('books?page=1')['items']}
for b in books:
    item = catalog[b['bookId']]
    check(all(b[k] == item[k] for k in ('title', 'author', 'category')), f"书号 {b['bookId']} 与商城书目一致")
    detail = request(f"books/{b['bookId']}")
    check(detail['id'] == b['bookId'] and detail['title'] == b['title'], f"详情页可读取《{b['title']}》")

admin = login('admin', 'admin-demo-2026')
check(request(endpoint + '?username=student', admin) == [], '身份取自登录凭证，无好友数据时返回空列表')
