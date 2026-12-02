-- Earlier MySQL image initialization could read these three UTF-8 fixtures as latin1.
-- Repair only exact byte-for-byte matches, including receipts made from those fixtures.
SET NAMES utf8mb4;
USE inventory_db;
CREATE TEMPORARY TABLE spellings (id BIGINT PRIMARY KEY, title VARCHAR(200), author VARCHAR(100));
INSERT INTO spellings VALUES (1,'深入理解计算机系统','Randal E. Bryant'),
  (2,'设计数据密集型应用','Martin Kleppmann'),(3,'Redis 设计与实现','黄健宏');
START TRANSACTION;
SET @repair = NOT EXISTS (SELECT 1 FROM store_migrations WHERE version=2);
UPDATE books b JOIN spellings s ON s.id=b.id SET b.title=s.title
WHERE @repair AND BINARY b.title = BINARY CONVERT(CONVERT(CAST(s.title AS BINARY) USING latin1) USING utf8mb4);
UPDATE books b JOIN spellings s ON s.id=b.id SET b.author=s.author
WHERE @repair AND BINARY b.author = BINARY CONVERT(CONVERT(CAST(s.author AS BINARY) USING latin1) USING utf8mb4);
UPDATE order_db.order_items i JOIN spellings s ON i.book_id=s.id SET i.title_at_purchase=s.title
WHERE @repair AND BINARY i.title_at_purchase = BINARY CONVERT(CONVERT(CAST(s.title AS BINARY) USING latin1) USING utf8mb4);
UPDATE order_db.orders o JOIN spellings s
ON BINARY o.first_book_title=BINARY CONVERT(CONVERT(CAST(s.title AS BINARY) USING latin1) USING utf8mb4)
SET o.first_book_title=s.title WHERE @repair;
INSERT IGNORE INTO store_migrations VALUES (2);
COMMIT;
