-- MySQL 8.0.16 及以上。首次运行时创建专用实验库。
CREATE DATABASE bookstore_hw8 CHARACTER SET utf8mb4;
USE bookstore_hw8;
SET NAMES utf8mb4;

CREATE TABLE users (
    user_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    nickname VARCHAR(80) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE books (
    book_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    category VARCHAR(40) NOT NULL,
    price DECIMAL(10,2) NOT NULL CHECK (price >= 0)
) ENGINE=InnoDB;

CREATE TABLE orders (
    order_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    buyer_nickname VARCHAR(80) NOT NULL COMMENT '下单时的昵称',
    first_book_title VARCHAR(200) NOT NULL COMMENT '第 1 条明细的书名快照，供订单列表显示',
    FOREIGN KEY (user_id) REFERENCES users (user_id)
) ENGINE=InnoDB;

CREATE TABLE order_items (
    order_id BIGINT UNSIGNED NOT NULL,
    line_no INT UNSIGNED NOT NULL CHECK (line_no >= 1),
    book_id BIGINT UNSIGNED NOT NULL,
    title_at_purchase VARCHAR(200) NOT NULL,
    unit_price DECIMAL(10,2) NOT NULL CHECK (unit_price >= 0),
    quantity INT UNSIGNED NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (order_id, line_no),
    FOREIGN KEY (order_id) REFERENCES orders (order_id),
    FOREIGN KEY (book_id) REFERENCES books (book_id)
) ENGINE=InnoDB;

-- 五位十进制数从 00000 到 99999，恰好生成 100000 本书。
INSERT INTO books (title, category, price)
WITH digits (d) AS (
    SELECT 0 UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3
    UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6
    UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9
), seq (n) AS (
    SELECT a.d + 10*b.d + 100*c.d + 1000*d.d + 10000*e.d
    FROM digits a CROSS JOIN digits b CROSS JOIN digits c
    CROSS JOIN digits d CROSS JOIN digits e
)
SELECT CONCAT('模拟图书', LPAD(n, 5, '0')),
       ELT(1 + MOD(n, 5), '计算机', '文学', '历史', '艺术', '经济'),
       10 + MOD((n DIV 5) * 37, 30000) / 100
FROM seq;

SELECT COUNT(*) AS total_books FROM books;

-- 对照组：先刷新统计信息，记录没有复合索引时同一条查询的计划。
ANALYZE TABLE books;
EXPLAIN FORMAT=TRADITIONAL
SELECT book_id, category, price
FROM books
WHERE category = '计算机' AND price BETWEEN 50.00 AND 100.00
ORDER BY price;

CREATE INDEX idx_books_category_price ON books (category, price);
ANALYZE TABLE books;

SELECT COUNT(*) AS matching_books
FROM books
WHERE category = '计算机' AND price BETWEEN 50.00 AND 100.00;

-- 重看执行计划时，只需在实验库重新运行下面这条语句。
EXPLAIN FORMAT=TRADITIONAL
SELECT book_id, category, price
FROM books
WHERE category = '计算机' AND price BETWEEN 50.00 AND 100.00
ORDER BY price;
