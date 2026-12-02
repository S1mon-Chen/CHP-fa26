package com.bookstore.cache;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.HashMap;

@RestController
@Validated
public class CatalogSearch {
    private final NamedParameterJdbcTemplate db;
    private static final int PAGE_SIZE = 12;

    public CatalogSearch(NamedParameterJdbcTemplate db) { this.db = db; }

    @GetMapping("/api/books")
    public Map<String,Object> search(@RequestParam(defaultValue="") @Size(max=100) String keyword,
            @RequestParam(defaultValue="") @Size(max=40) String category,
            @RequestParam(required=false) @Min(0) Integer minPrice,
            @RequestParam(required=false) @Min(0) Integer maxPrice,
            @RequestParam(defaultValue="1") @Min(1) @Max(1000000) int page,
            @RequestParam(defaultValue="false") boolean explain) {
        var conditions = new ArrayList<String>();
        var args = new HashMap<String,Object>();
        if (!keyword.isBlank()) {
            conditions.add("(title LIKE :keyword OR author LIKE :keyword)");
            args.put("keyword", "%" + keyword.strip() + "%");
        }
        if (!category.isBlank()) {
            conditions.add("category = :category");
            args.put("category", category);
        }
        if (minPrice != null) { conditions.add("price >= :min"); args.put("min", minPrice); }
        if (maxPrice != null) { conditions.add("price <= :max"); args.put("max", maxPrice); }
        String where = conditions.isEmpty() ? "" : " WHERE " + String.join(" AND ", conditions);
        String sort = category.isBlank() ? " ORDER BY id" : " ORDER BY price, id";
        String select = "SELECT id, category, price FROM books";
        String suffix = where + sort + " LIMIT :limit OFFSET :offset";
        args.put("limit", PAGE_SIZE);
        args.put("offset", (long)(page-1)*PAGE_SIZE);
        // First page over the index, then hydrate only the selected covers and book metadata.
        String query = select + suffix;
        List<Long> ids = db.query(query, args, (row, n) -> row.getLong("id"));
        List<Map<String,Object>> items = List.of();
        if (!ids.isEmpty()) {
            args.put("ids", ids);
            items = db.queryForList("SELECT id,title,author,category,price,stock FROM books WHERE id IN (:ids)" + sort, args);
        }
        var result = new HashMap<String,Object>();
        result.put("items", items);
        result.put("total", db.queryForObject("SELECT COUNT(*) FROM books" + where, args, Long.class));
        result.put("pageSize", PAGE_SIZE);
        if (explain) {
            result.put("indexed", db.queryForMap("EXPLAIN FORMAT=TRADITIONAL " + query, args));
            result.put("baseline", db.queryForMap("EXPLAIN FORMAT=TRADITIONAL " + select +
                    " IGNORE INDEX (idx_books_category_price)" + suffix, args));
            result.put("sql", query);
        }
        return result;
    }
}
