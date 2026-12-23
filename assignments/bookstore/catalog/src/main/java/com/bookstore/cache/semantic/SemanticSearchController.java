package com.bookstore.cache.semantic;

import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestClientException;

@RestController
@Validated
public class SemanticSearchController {
    private final SemanticSearchService service;

    public SemanticSearchController(SemanticSearchService service) {
        this.service = service;
    }

    @GetMapping("/api/books/semantic-search")
    public List<SemanticSearchService.Match> search(
            @RequestParam @NotBlank @Size(max = 300) String q,
            @RequestParam(defaultValue = "") @Pattern(regexp = "(计算机|文学|历史|艺术|经济)?") String category,
            @RequestParam(required = false) @PositiveOrZero @Digits(integer = 8, fraction = 2) BigDecimal maxPrice,
            @RequestParam(defaultValue = "3") @Min(1) @Max(12) int topK) {
        return service.search(q.strip(), category, maxPrice, topK);
    }

    @ExceptionHandler(RestClientException.class)
    public ResponseEntity<?> unavailable(RestClientException error) {
        LoggerFactory.getLogger(getClass()).warn("Semantic search failed", error);
        return ResponseEntity.status(503).body(Map.of("code", "SEARCH_UNAVAILABLE",
                "message", "语义检索暂时不可用，请稍后重试或使用普通搜索。"));
    }
}
