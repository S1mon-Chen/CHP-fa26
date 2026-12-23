package com.bookstore.cache.semantic;

import java.time.Duration;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

@Service
class EmbeddingService {
    private final RestClient client;
    private final String model;
    private final int dimension;

    EmbeddingService(@Value("${semantic.ollama-url}") String url,
                     @Value("${semantic.model}") String model,
                     @Value("${semantic.dimension}") int dimension) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(Duration.ofSeconds(60)); // Allow the first request to load the model.
        this.client = RestClient.builder().baseUrl(url).requestFactory(factory).build();
        this.model = model;
        this.dimension = dimension;
    }

    private record Response(float[][] embeddings) {}

    float[] embed(String query) {
        Response response = client.post().uri("/api/embed")
                .body(Map.of("model", model, "input", query))
                .retrieve().body(Response.class);
        if (response == null || response.embeddings() == null || response.embeddings().length != 1) {
            throw new RestClientException("Missing Ollama embedding");
        }
        float[] vector = response.embeddings()[0];
        if (vector == null || vector.length != dimension) {
            throw new RestClientException("Unexpected embedding dimension");
        }
        double norm = 0;
        for (float v : vector) norm += (double) v * v;
        if (!Double.isFinite(norm) || norm == 0) throw new RestClientException("Invalid embedding");
        return vector;
    }
}
