package com.bookstore.cache.semantic;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

@Service
class MilvusService {
    private final RestClient client;
    private final String collection;

    MilvusService(@Value("${semantic.milvus-url}") String url,
                  @Value("${semantic.collection}") String collection) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(Duration.ofSeconds(10));
        client = RestClient.builder().baseUrl(url).requestFactory(factory).build();
        this.collection = collection;
    }

    record Hit(@JsonProperty("book_id") Long bookId, @JsonProperty("distance") Double score) {}
    private record Result(Integer code, List<Hit> data) {}

    List<Hit> search(float[] vector, String category, BigDecimal maxPrice, int topK) {
        // Category is restricted to the shelf's five labels by the controller.
        var conditions = new ArrayList<String>();
        if (!category.isEmpty()) conditions.add("category == \"" + category + "\"");
        if (maxPrice != null) conditions.add("price <= " + maxPrice.toPlainString());
        var payload = Map.of(
                "collectionName", collection,
                "annsField", "embedding", "data", List.of(vector),
                "filter", String.join(" and ", conditions), "limit", topK,
                "searchParams", Map.of("metricType", "COSINE", "params", Map.of("ef", 64)),
                "outputFields", List.of("book_id"));
        Result result = client.post().uri("/v2/vectordb/entities/search")
                .body(payload).retrieve().body(Result.class);
        // The REST API can report a Milvus error in an HTTP 200 response.
        if (result == null || !Integer.valueOf(0).equals(result.code()) || result.data() == null
                || result.data().stream().anyMatch(h -> h == null || h.bookId() == null
                        || h.score() == null || !Double.isFinite(h.score()))) {
            throw new RestClientException("Invalid Milvus search response");
        }
        return result.data();
    }
}
