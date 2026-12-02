package com.bookstore.queue;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.util.Map;
import java.util.Set;

@Service
@Profile("storefront")
public class CartCheckout {
    private final RestClient checkout;
    private final RestClient catalog;
    private final ObjectMapper json;
    private final com.bookstore.repository.BookRepository books;

    public CartCheckout(RestClient.Builder builder, @Value("${shop.checkout-url}") String url,
                        @Value("${shop.catalog-url:http://127.0.0.1:18087}") String catalogUrl, ObjectMapper json,
                        com.bookstore.repository.BookRepository books) {
        this.books = books;
        var requests = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        requests.setConnectTimeout(2000);
        requests.setReadTimeout(35000);
        this.checkout = builder.requestFactory(requests).baseUrl(url).build();
        this.catalog = builder.baseUrl(catalogUrl).build();
        this.json = json;
    }

    record Confirmation(long orderId, String xid) {}
    private static final Set<String> REJECTIONS = Set.of("INSUFFICIENT_STOCK", "BOOK_NOT_FOUND",
            "SIMULATED_ORDER_FAILURE", "BUYER_INACTIVE", "INVALID_REQUEST", "DEMO_DISABLED");

    Confirmation place(OrderEvent event) throws Exception {
        var body = Map.of("requestId", event.queueId(), "userId", event.userId(), "items", event.order().getItems(),
                          "failOrder", event.order().isFailOrder());
        Confirmation result;
        try {
            result = checkout.post().uri("/cart").body(body).retrieve().body(Confirmation.class);
        } catch (RestClientResponseException error) {
            var cause = json.readTree(error.getResponseBodyAsByteArray());
            if (!REJECTIONS.contains(cause.path("code").asText())) throw error;
            invalidate(event);
            String xid = cause.path("xid").asText("");
            String message = cause.path("message").asText();
            if ("SIMULATED_ORDER_FAILURE".equals(cause.path("code").asText())) {
                long firstId = event.order().getItems().getFirst().getBookId();
                int stock = books.findById(firstId).orElseThrow().getStock();
                message += "；回滚后实查 " + stock + " 本";
            }
            throw new IllegalArgumentException(message +
                    (xid.isBlank() ? "" : "；事务回滚 · XID " + xid));
        }
        invalidate(event);
        return result;
    }

    @org.springframework.transaction.event.TransactionalEventListener
    public void afterCancellation(com.bookstore.service.OrderService.Restocked returned) {
        try {
            catalog.post().uri("/internal/cache/invalidate").body(returned.ids()).retrieve().toBodilessEntity();
        } catch (org.springframework.web.client.RestClientException unavailable) {
            org.slf4j.LoggerFactory.getLogger(CartCheckout.class).warn("Order cancelled; cached stock will expire by TTL", unavailable);
        }
    }

    private void invalidate(OrderEvent event) {
        var ids = event.order().getItems().stream().map(item -> item.getBookId()).distinct().toList();
        catalog.post().uri("/internal/cache/invalidate").body(ids).retrieve().toBodilessEntity();
    }
}
