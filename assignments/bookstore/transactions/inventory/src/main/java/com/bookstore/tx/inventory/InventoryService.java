package com.bookstore.tx.inventory;

import org.apache.seata.core.context.RootContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import com.bookstore.tx.common.BusinessException;
import static com.bookstore.tx.common.Contracts.*;

@Service
public class InventoryService {
    private final JdbcTemplate jdbc;
    public InventoryService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional(rollbackFor = Exception.class)
    public Deduction deduct(PlaceOrder request) {
        var books = jdbc.query("SELECT id,title,price,stock FROM books WHERE id=? FOR UPDATE",
                (rs, n) -> new Deduction(rs.getLong(1), rs.getString(2), rs.getBigDecimal(3), request.quantity(),
                        rs.getInt(4), rs.getInt(4) - request.quantity(), RootContext.getXID()), request.bookId());
        String xid = RootContext.getXID();
        if (books.isEmpty()) throw new BusinessException(404, "BOOK_NOT_FOUND", "图书不存在", xid, request.requestId());
        Deduction deduction = books.getFirst();
        if (jdbc.update("UPDATE books SET stock=stock-? WHERE id=? AND stock>=?",
                request.quantity(), request.bookId(), request.quantity()) != 1) {
            throw new BusinessException(409, "INSUFFICIENT_STOCK", "库存不足", xid, request.requestId());
        }
        return deduction;
    }

    public java.util.List<Book> books() {
        return jdbc.query("SELECT id,title,stock FROM books ORDER BY id LIMIT 100",
                (rs,n) -> new Book(rs.getLong(1),rs.getString(2),rs.getInt(3)));
    }
}
