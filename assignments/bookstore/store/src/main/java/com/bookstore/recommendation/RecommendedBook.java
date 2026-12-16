package com.bookstore.recommendation;

public record RecommendedBook(Long bookId, String title, String author, String category, long friendCount) {}
