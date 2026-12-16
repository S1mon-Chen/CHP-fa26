package com.bookstore.recommendation;

import org.springframework.data.neo4j.repository.Neo4jRepository;
import org.springframework.data.neo4j.repository.query.Query;
import org.springframework.data.repository.query.Param;
import java.util.List;

public interface RecommendationRepository extends Neo4jRepository<GraphBook, Long> {
    @Query("""
        MATCH (me:User {username: $username})-[:FRIEND_OF*1..2]-(friend:User)
        WHERE friend <> me
        WITH DISTINCT me, friend
        MATCH (friend)-[:PURCHASED]->(book:Book)
        WHERE NOT (me)-[:PURCHASED]->(book)
          AND NOT book.bookId IN $orderedIds
        RETURN book, count(DISTINCT friend) AS friendCount
        ORDER BY friendCount DESC, book.bookId ASC
        """)
    List<RecommendedBook> recommend(@Param("username") String username,
                                    @Param("orderedIds") List<Long> orderedIds);
}
