#!/usr/bin/env python3
"""Buy a real multi-book cart via the storefront, then verify rollback, snapshots and the search plan."""
import json
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4

BASE = 'http://127.0.0.1:5173'
client = build_opener(ProxyHandler({}))
token = None
checks = []


def request(path, body=None, method=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = Request(BASE + path, data=json.dumps(body).encode() if body is not None else None,
                  headers=headers, method=method)
    with client.open(req, timeout=40) as response:
        if path.endswith('/stream'):
            return [json.loads(line[5:]) for line in response.read().decode().splitlines() if line.startswith('data:')]
        return response.status, json.load(response)


def check(name, passed):
    if not passed:
        raise AssertionError(name)
    checks.append(name)
    print('PASS', name, flush=True)


def checkout(fail):
    code, accepted = request('/api/orders', {'items': items, 'failOrder': fail})
    check('购物车返回 202 和排队号', code == 202 and accepted['status'] == 'QUEUED')
    events = request('/api/orders/' + accepted['queueId'] + '/stream')
    return events[-1]


def stock():
    # Use the same category/keyword search as the shelf, independent of the detail cache.
    result = request('/api/books')[1]['items']
    return {b['id']: b['stock'] for b in result if b['id'] in (1, 2)}


user = 'shop-' + uuid4().hex[:12]
request('/api/auth/register', {'username': user, 'email': user + '@example.invalid', 'password': 'test-password-123'})
token = request('/api/auth/login', {'username': user, 'password': 'test-password-123'})[1]['accessToken']
params = urlencode({'category': '计算机', 'minPrice': 50, 'maxPrice': 100, 'explain': 'true'})
catalog = request('/api/books')[1]
plan = request('/api/books?' + params)[1]
check('商城提供十万本以上书目并分页', catalog['total'] >= 100000 and len(catalog['items']) == 12)
check('商城中文书名正确', catalog['items'][0]['title'] == '深入理解计算机系统')
check('检索结果符合类别和价格', plan['total'] > 0 and all(b['category'] == '计算机' and 50 <= b['price'] <= 100 for b in plan['items']))
check('对照查询扫描全表', plan['baseline']['type'] == 'ALL')
check('当前检索使用复合索引范围扫描', plan['indexed']['type'] == 'range' and plan['indexed']['key'] == 'idx_books_category_price')
check('检索由覆盖索引完成', 'Using index' in plan['indexed']['Extra'] and 'filesort' not in plan['indexed']['Extra'])
items = [{'bookId': 2, 'quantity': 1}, {'bookId': 1, 'quantity': 2}]
before = stock()
failed = checkout(True)
check('写入异常经 SSE 返回失败和回滚 XID', failed['status'] == 'FAILED' and '事务回滚' in failed['message'] and 'XID' in failed['message'])
check('两本书的库存均恢复，订单历史为空', stock() == before and request('/api/orders/history')[1] == [])
success = checkout(False)
check('成功推送包含已提交的订单号', success['status'] == 'SUCCEEDED' and bool(success['orderId']))
check('库存按同一购物车精确扣减', stock() == {1: before[1] - 2, 2: before[2] - 1})
history = request('/api/orders/history')[1]
check('多商品只生成一个订单，队列结果与事务号相符', len(history) == 1 and history[0]['id'] == success['orderId'] and history[0]['xid'] in success['message'])
book = {b['id']: b for b in catalog['items']}
check('主表保存买家和购物车首本书名', history[0]['buyerNickname'] == user and history[0]['firstBookTitle'] == book[2]['title'])
detail = request('/api/orders/' + str(success['orderId']))[1]
check('明细保存两本书的成交价格和书名', len(detail['orderItems']) == 2 and all(
    row['titleAtPurchase'] == book[row['bookId']]['title'] and row['price'] == book[row['bookId']]['price'] for row in detail['orderItems']))
expected = sum(Decimal(str(book[line['bookId']]['price'])) * line['quantity'] for line in items)
check('实际成交总额与购物车一致', Decimal(str(detail['totalAmount'])) == expected)
updated = request('/api/user/nickname', {'nickname': '新的读者昵称'}, 'PUT')[1]
check('更改昵称后历史快照仍为原名', updated['nickname'] == '新的读者昵称' and request('/api/orders/history')[1][0]['buyerNickname'] == user)
out = Path(__file__).resolve().parents[1] / 'results/database'
out.mkdir(parents=True, exist_ok=True)
(out/'storefront.json').write_text(json.dumps(dict(checks=checks, plan=plan, before=before, failed=failed,
        success=success, history=history, detail=detail), ensure_ascii=False, indent=2)+'\n')
