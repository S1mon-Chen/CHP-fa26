package com.bookstore.cache.semantic;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

@Service
class SemanticSearchService {
    private final EmbeddingService embeddings;
    private final MilvusService milvus;
    private final NamedParameterJdbcTemplate db;

    SemanticSearchService(EmbeddingService embeddings, MilvusService milvus, NamedParameterJdbcTemplate db) {
        this.embeddings = embeddings;
        this.milvus = milvus;
        this.db = db;
    }

    record Match(long id, String title, String author, String category, String description,
                 BigDecimal price, double score) {}

    List<Match> search(String query, String category, BigDecimal maxPrice, int topK) {
        var hits = milvus.search(embeddings.embed(query), category, maxPrice, topK);
        if (hits.isEmpty()) return List.of();

        // Read current book details in one query. SQL IN does not preserve the vector ranking.
        var scores = new HashMap<Long, Double>();
        hits.forEach(hit -> scores.put(hit.bookId(), hit.score()));
        var byId = new HashMap<Long, Match>();
        db.query("""
                SELECT id, title, author, category, description, price FROM books
                WHERE id IN (:ids)
                """, Map.of("ids", scores.keySet()), row -> {
            long id = row.getLong("id");
            byId.put(id, new Match(id, row.getString("title"), row.getString("author"),
                    row.getString("category"), row.getString("description"),
                    row.getBigDecimal("price"), scores.get(id)));
        });
        return hits.stream().map(hit -> byId.get(hit.bookId())).filter(Objects::nonNull)
                // A catalog change between indexing and this read must not break the price cap.
                .filter(b -> category.isEmpty() || category.equals(b.category()))
                .filter(b -> maxPrice == null || b.price().compareTo(maxPrice) <= 0)
                .toList();
    }
}
