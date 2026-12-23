#!/usr/bin/env python3
"""Read-only checks against the running storefront, Ollama and Milvus."""
import json
import math
import os
from urllib.error import HTTPError
from urllib.parse import urlencode

from init_vectors import DIM, INDEX, MODEL, OLLAMA, client, indexed_books, milvus, post


def check(condition, message):
    if not condition:
        raise AssertionError(message)
    print('PASS', message)


def get(path, **params):
    url = os.environ.get('BOOKSTORE_URL', 'http://127.0.0.1:5173') + '/api/books' + path
    if params:
        url += '?' + urlencode(params)
    with client.open(url, timeout=70) as r:
        return json.load(r)


def search(**params):
    return get('/semantic-search', **params)


def cosine(u, v):
    return sum(x*y for x, y in zip(u, v)) / (math.hypot(*u) * math.hypot(*v))


index = milvus('indexes/describe', indexName=INDEX)[0]
check(index['fieldName'] == 'embedding' and index['indexType'] == 'HNSW'
      and index['metricType'] == 'COSINE' and index['indexState'] == 'Finished'
      and index['indexedRows'] >= 12 and index['pendingRows'] == 0, 'HNSW / COSINE 索引已完成')
shelf = indexed_books()
check(set(shelf) == set(range(1, 13)) and all(len(b['embedding']) == DIM for b in shelf.values()),
      '按书号读回 12 条 1024 维向量')
question = '两台服务器同时修改订单，怎样避免互相覆盖？'
check(get('', keyword=question)['total'] == 0, '普通搜索同句返回 0 本')
results = search(q=question)
best = results[0]
check(len(results) == 3 and best['id'] == 2 and best['title'] == '设计数据密集型应用',
      f"默认 Top-3 首位《{best['title']}》，得分 {best['score']:.4f}")
text = ''.join(best[k] for k in ['title', 'author', 'category', 'description'])
check(not any(c.isalnum() and c in text for c in question), '查询与第一名的四项入库文本没有相同汉字或字母')

# Independent reference on this small collection. Production searches stay inside Milvus.
vector = post(f'{OLLAMA}/api/embed', {'model': MODEL, 'input': question})['embeddings'][0]
exact = {i: cosine(vector, row['embedding']) for i, row in shelf.items()}
ranking = sorted(exact, key=exact.get, reverse=True)
check([b['id'] for b in results] == ranking[:3]
      and all(abs(exact[b['id']] - b['score']) < 1e-5 for b in results),
      'Top-3 顺序与逐本计算的余弦相似度一致，得分误差小于 0.00001')
detail = get('/2')
check(all(best[k] == detail[k] for k in ('id', 'title', 'price', 'author')), '首位图书与商城详情一致')
for category, price, k in [('', 100, 3), ('计算机', None, 3), ('计算机', 128, 3), ('计算机', 100, 3),
                           ('计算机', 100, 1), ('文学', 28, 3), ('', 0, 3), ('', None, 12)]:
    filters = {'category': category, 'topK': k}
    if price is not None:
        filters['maxPrice'] = price
    eligible = [i for i in ranking if (not category or shelf[i]['category'] == category)
                and (price is None or shelf[i]['price'] <= price)]
    hits = search(q=question, **filters)
    ids = [b['id'] for b in hits]
    check(ids == eligible[:k], f'{filters} → {ids}')
for q, wanted in [('缓存塞满后该踢掉哪些旧条目？', 3), ('为什么单身时渴望结婚，成家后却想逃走？', 9),
                  ('想读一本关于失去挚爱后仍旧坚强活下去的故事', 4), ('想了解农村熟人社会中的人际关系', 10)]:
    hit = search(q=q, topK=1)[0]
    check(hit['id'] == wanted, f"{q} → 《{hit['title']}》 {hit['score']:.4f}")
for params in [{}, {'q': '  '}, {'q': '书' * 301}, {'q': '书', 'topK': 0}, {'q': '书', 'topK': 13},
               {'q': '书', 'maxPrice': -1}, {'q': '书', 'maxPrice': '1.001'}, {'q': '书', 'category': '未知'}]:
    try:
        search(**params)
    except HTTPError as e:
        label = '超过 300 字' if len(params.get('q', '')) > 300 else params
        check(e.code == 400, f'拒绝无效参数 {label}')
    else:
        raise AssertionError(f'未拒绝 {params}')
