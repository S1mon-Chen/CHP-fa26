SET NAMES utf8mb4;
-- Applied on new installations and existing volumes before services start.
USE inventory_db;
CREATE TABLE IF NOT EXISTS books (
  id BIGINT PRIMARY KEY, title VARCHAR(200) NOT NULL, author VARCHAR(100) NOT NULL,
  category VARCHAR(40) NOT NULL DEFAULT '其他', price DECIMAL(10,2) NOT NULL CHECK(price >= 0),
  stock INT NOT NULL CHECK(stock >= 0), isbn VARCHAR(20), description TEXT, cover_image TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_books_category_price(category, price)
) ENGINE=InnoDB;
-- The seed and its marker commit together. Restarting never changes stock or adds fixtures again.
CREATE TABLE IF NOT EXISTS store_migrations (version INT PRIMARY KEY);
START TRANSACTION;
SET @seed = NOT EXISTS (SELECT 1 FROM store_migrations WHERE version=1);
INSERT IGNORE INTO books (id,title,author,price,stock,category)
SELECT id,title,author,price,stock,'计算机' FROM bookstore_cache.books WHERE @seed;
INSERT IGNORE INTO books (id,title,author,category,price,stock)
SELECT id,title,author,category,price,stock FROM (
  SELECT 4 id,'活着' title,'余华' author,'文学' category,28.00 price,68 stock
  UNION ALL SELECT 5,'中国历代政治得失','钱穆','历史',39.00,40
  UNION ALL SELECT 6,'艺术的故事','贡布里希','艺术',158.00,24
  UNION ALL SELECT 7,'经济学原理','曼昆','经济',89.00,32
  UNION ALL SELECT 8,'深入理解 Java 虚拟机','周志明','计算机',89.00,45
  UNION ALL SELECT 9,'围城','钱锺书','文学',36.00,50
  UNION ALL SELECT 10,'乡土中国','费孝通','历史',28.00,37
  UNION ALL SELECT 11,'写给大家看的设计书','Robin Williams','艺术',59.00,42
  UNION ALL SELECT 12,'置身事内','兰小欢','经济',65.00,56
) shelf WHERE @seed;
INSERT IGNORE INTO books (id,title,author,category,price,stock)
WITH digits (d) AS (
    SELECT 0 UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3
    UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6
    UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9
), seq (n) AS (
    SELECT a.d + 10*b.d + 100*c.d + 1000*d.d + 10000*e.d
    FROM digits a CROSS JOIN digits b CROSS JOIN digits c
    CROSS JOIN digits d CROSS JOIN digits e
)
SELECT n+1, CONCAT('模拟图书',LPAD(n,5,'0')), '书店编选',
       ELT(1+MOD(n,5),'计算机','文学','历史','艺术','经济'),
       10+MOD((n DIV 5)*37,30000)/100, 30
FROM seq WHERE @seed AND n >= 12;
INSERT IGNORE INTO store_migrations VALUES (1);
COMMIT;
GRANT SELECT,INSERT,UPDATE,DELETE ON inventory_db.books TO 'bookstore'@'%';

USE order_db;
CREATE TABLE IF NOT EXISTS users (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, username VARCHAR(50) NOT NULL UNIQUE, nickname VARCHAR(50), password VARCHAR(255) NOT NULL,
  email VARCHAR(100) NOT NULL UNIQUE, role VARCHAR(20) NOT NULL, status VARCHAR(20) NOT NULL,
  created_at DATETIME(6), updated_at DATETIME(6)
);
-- The bookstore ORM reads the same catalogue as Redis and the inventory resource manager.
CREATE OR REPLACE VIEW books AS SELECT id,title,author,price,stock,isbn,description,cover_image,created_at,updated_at FROM inventory_db.books;
CREATE TABLE IF NOT EXISTS orders (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, request_id VARCHAR(64) UNIQUE NOT NULL, xid VARCHAR(128) NOT NULL,
  user_id BIGINT NOT NULL, buyer_nickname VARCHAR(50) NOT NULL, first_book_title VARCHAR(200) NOT NULL,
  total_amount DECIMAL(16,2) NOT NULL, status VARCHAR(20) NOT NULL,
  created_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6), updated_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS order_items (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, order_id BIGINT NOT NULL, book_id BIGINT NOT NULL,
  title_at_purchase VARCHAR(200) NOT NULL, price DECIMAL(10,2) NOT NULL, quantity INT NOT NULL CHECK (quantity>0),
  created_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6), FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (book_id) REFERENCES inventory_db.books(id)
);
CREATE TABLE IF NOT EXISTS order_tasks (
  id VARCHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL, event_json LONGTEXT NOT NULL, state VARCHAR(16) NOT NULL,
  message VARCHAR(500) NOT NULL, order_id BIGINT, created_at DATETIME(6) NOT NULL, finished_at DATETIME(6)
);
