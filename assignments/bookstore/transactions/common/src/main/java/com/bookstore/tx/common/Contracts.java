package com.bookstore.tx.common;

import jakarta.validation.constraints.*;

public final class Contracts {
    private Contracts() {}

    public record PlaceOrder(
            @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String requestId,
            @NotNull @Positive Long bookId,
            @Min(1) @Max(100000) int quantity,
            boolean failOrder,
            @Min(0) @Max(3000) int pauseAfterInventoryMs) {}

    public record Line(@Positive long bookId, @Min(1) @Max(100000) int quantity) {}
    public record Cart(@NotBlank @Size(max=64) String requestId, @Positive long userId,
                       @NotEmpty @Size(max=100) java.util.List<@NotNull @jakarta.validation.Valid Line> items, boolean failOrder) {}
    public record Receipt(String requestId, long userId, java.util.List<Deduction> items, boolean failOrder) {}
    public record Confirmation(long orderId, String xid) {}
    public record Deduction(long bookId, String title, java.math.BigDecimal price, int quantity,
                            int beforeStock, int afterStock, String xid) {}
    public record OrderResult(long orderId, String requestId, long bookId, int quantity, String xid, boolean replayed) {}
    public record OrderLookup(boolean found, OrderResult order) {}
    public record Book(long bookId, String title, int stock) {}
    public record ApiError(String code, String message, String xid, String requestId) {}
}
