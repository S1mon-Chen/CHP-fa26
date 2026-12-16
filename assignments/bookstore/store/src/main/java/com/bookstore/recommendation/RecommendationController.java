package com.bookstore.recommendation;

import com.bookstore.entity.Order;
import com.bookstore.repository.OrderItemRepository;
import com.bookstore.service.CurrentUser;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import java.util.List;

@RestController
public class RecommendationController {
    private final CurrentUser currentUser;
    private final OrderItemRepository items;
    private final RecommendationRepository recommendations;

    public RecommendationController(CurrentUser currentUser, OrderItemRepository items,
                                    RecommendationRepository recommendations) {
        this.currentUser = currentUser;
        this.items = items;
        this.recommendations = recommendations;
    }

    @GetMapping("/api/recommend/books")
    public List<RecommendedBook> books() {
        var user = currentUser.require();
        // Also exclude real orders placed in the store after the graph was seeded.
        var orderedIds = items.orderedBookIds(user.getId(), Order.Status.CANCELLED);
        return recommendations.recommend(user.getUsername(), orderedIds);
    }
}
