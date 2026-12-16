package com.bookstore.recommendation;

import org.springframework.data.neo4j.core.schema.Id;
import org.springframework.data.neo4j.core.schema.Node;
import org.springframework.data.neo4j.core.schema.Relationship;
import java.util.Set;

@Node("User")
public class GraphUser {
    @Id
    private String username;

    // One stored edge per pair. The recommendation query traverses both directions.
    @Relationship(type = "FRIEND_OF")
    private Set<GraphUser> friends;

    @Relationship(type = "PURCHASED", direction = Relationship.Direction.OUTGOING)
    private Set<GraphBook> purchases;
}
