// 每本书使用书城 inventory_db.books 的原始编号。重复执行时只更新书目信息。
CREATE CONSTRAINT user_username_unique IF NOT EXISTS
FOR (u:User) REQUIRE u.username IS UNIQUE;

CREATE CONSTRAINT book_id_unique IF NOT EXISTS
FOR (b:Book) REQUIRE b.bookId IS UNIQUE;

UNWIND ['student', 'alice', 'bob', 'carol', 'david', 'eva'] AS name
MERGE (:User {username: name});

UNWIND [
  {id: 4,  title: '活着',       author: '余华',     category: '文学'},
  {id: 6,  title: '艺术的故事', author: '贡布里希', category: '艺术'},
  {id: 7,  title: '经济学原理', author: '曼昆',     category: '经济'},
  {id: 9,  title: '围城',       author: '钱锺书',   category: '文学'},
  {id: 10, title: '乡土中国',   author: '费孝通',   category: '历史'},
  {id: 12, title: '置身事内',   author: '兰小欢',   category: '经济'}
] AS row
MERGE (b:Book {bookId: row.id})
SET b.title = row.title, b.author = row.author, b.category = row.category;

// 好友关系每对只存一条边。carol 可经 alice 或 bob 到达，eva 距 student 三跳。
UNWIND [
  ['student', 'alice'], ['bob', 'student'],
  ['alice', 'carol'], ['bob', 'carol'], ['bob', 'david'], ['carol', 'eva']
] AS pair
MATCH (a:User {username: pair[0]}), (b:User {username: pair[1]})
MERGE (a)-[:FRIEND_OF]-(b);

// student 已买过 7，只有三度好友 eva 买过 9。两本都不应出现在 student 的书单中。
UNWIND [
  {name: 'student', ids: [7]},
  {name: 'alice',   ids: [4, 6, 7]},
  {name: 'bob',     ids: [4, 12]},
  {name: 'carol',   ids: [4, 10, 12]},
  {name: 'david',   ids: [6]},
  {name: 'eva',     ids: [9]}
] AS row
MATCH (u:User {username: row.name})
UNWIND row.ids AS id
MATCH (b:Book {bookId: id})
MERGE (u)-[:PURCHASED]->(b);
