#!/usr/bin/env python3
"""Index the 12 real titles from the running bookshop. No pip packages required."""
import json
import math
import os
from pathlib import Path
import subprocess
import time
from urllib.request import ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
OLLAMA = os.environ.get('OLLAMA_URL', 'http://127.0.0.1:11434')
MILVUS = os.environ.get('MILVUS_URL', 'http://127.0.0.1:19530')
COLLECTION = 'book_vectors'
INDEX = 'embedding_hnsw'
MODEL = 'bge-m3'
DIM = 1024
client = build_opener(ProxyHandler({}))


def post(url, payload):
    req = Request(url, json.dumps(payload, allow_nan=False).encode(),
                  {'Content-Type': 'application/json', 'Accept-Type-Allow-Int64': 'true'})
    with client.open(req, timeout=120) as res:
        return json.load(res)


def milvus(operation, **args):
    res = post(f'{MILVUS}/v2/vectordb/{operation}', {'collectionName': COLLECTION, **args})
    if res.get('code') != 0:
        raise RuntimeError(f'{operation}: {res}')
    return res.get('data')


def read_shelf():
    sql = """
        SELECT JSON_OBJECT('book_id',id,'title',title,'author',author,'category',category,
                           'price',price,'description',description)
        FROM inventory_db.books WHERE id BETWEEN 1 AND 12 ORDER BY id;
    """
    output = subprocess.check_output([
        'docker', 'compose', 'exec', '-T', 'mysql', 'sh', '-c',
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --default-character-set=utf8mb4 -NBr'
    ], input=sql, text=True, cwd=ROOT)
    books = [json.loads(line) for line in output.splitlines()]
    if len(books) != 12 or any(not (b['description'] or '').strip() for b in books):
        raise RuntimeError('书目或简介不完整，请先执行书城的 infra/migrations/*.sql')
    return books


def ensure_collection():
    if not milvus('collections/has')['has']:
        fields = [
            {'fieldName': 'book_id', 'dataType': 'Int64', 'isPrimary': True},
            {'fieldName': 'title', 'dataType': 'VarChar', 'elementTypeParams': {'max_length': '800'}},
            {'fieldName': 'category', 'dataType': 'VarChar', 'elementTypeParams': {'max_length': '160'}},
            {'fieldName': 'price', 'dataType': 'Double'},
            {'fieldName': 'embedding', 'dataType': 'FloatVector', 'elementTypeParams': {'dim': str(DIM)}}
        ]
        milvus('collections/create', schema={'autoId': False, 'enableDynamicField': False, 'fields': fields},
               params={'consistencyLevel': 'Strong'})
    if INDEX not in milvus('indexes/list'):
        milvus('indexes/create', indexParams=[{
            'fieldName': 'embedding', 'indexName': INDEX, 'metricType': 'COSINE',
            'indexType': 'HNSW', 'params': {'M': '16', 'efConstruction': '200'}
        }])
    index = milvus('indexes/describe', indexName=INDEX)[0]
    if (index['fieldName'], index['indexType'], index['metricType']) != ('embedding', 'HNSW', 'COSINE'):
        raise RuntimeError(f'已存在的 {INDEX} 配置不匹配，停止写入')
    milvus('collections/load')
    for _ in range(60):
        if milvus('collections/get_load_state')['loadState'] == 'LoadStateLoaded':
            return
        time.sleep(1)
    raise TimeoutError('等待 book_vectors 加载超时')


def embed(books):
    texts = ['\n'.join(b[k] for k in ('title', 'author', 'category', 'description')) for b in books]
    vectors = post(f'{OLLAMA}/api/embed', {'model': MODEL, 'input': texts})['embeddings']
    if len(vectors) != len(books) or any(len(v) != DIM or not 0 < math.hypot(*v) < math.inf for v in vectors):
        raise ValueError('Ollama 返回的向量数量、维度或数值异常')
    return [dict(book_id=b['book_id'], title=b['title'], category=b['category'],
                 price=b['price'], embedding=v) for b, v in zip(books, vectors)]


def indexed_books():
    rows = milvus('entities/query', filter='book_id >= 1 and book_id <= 12',
                  outputFields=['book_id', 'title', 'category', 'price', 'embedding'],
                  consistencyLevel='Strong')
    return {int(row['book_id']): row for row in rows}


def differs(row, old):
    return (not old or any(row[k] != old[k] for k in ('title', 'category', 'price'))
            or math.dist(row['embedding'], old['embedding']) > 1e-5)


def main():
    books = read_shelf()
    ensure_collection()
    rows = embed(books)
    previous = indexed_books()
    # Skip unchanged rows so a restart does not produce another sealed segment.
    batch = [row for row in rows if differs(row, previous.get(row['book_id']))]
    if batch:
        result = milvus('entities/upsert', data=batch)
        if result['upsertCount'] != len(batch):
            raise RuntimeError(f'写入条数不符 {result}')
        milvus('collections/flush')
    for _ in range(90):
        index = milvus('indexes/describe', indexName=INDEX)[0]
        if (index['indexState'] == 'Finished' and int(index['indexedRows']) >= len(rows)
                and int(index['pendingRows']) == 0):
            stored = indexed_books()
            if all(not differs(row, stored.get(row['book_id'])) for row in rows):
                print(f"{COLLECTION} · {len(stored)} 本 · {len(batch)} 条 Upsert · {MODEL} {DIM} 维")
                print(json.dumps(index, ensure_ascii=False))
                return
        time.sleep(1)
    raise TimeoutError(f'索引构建或回读失败 {index}')


if __name__ == '__main__':
    main()
