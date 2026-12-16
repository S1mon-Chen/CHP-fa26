package com.bookstore.recommendation;

import org.springframework.data.neo4j.core.schema.Id;
import org.springframework.data.neo4j.core.schema.Node;

@Node("Book")
public record GraphBook(@Id Long bookId, String title, String author, String category) {}
