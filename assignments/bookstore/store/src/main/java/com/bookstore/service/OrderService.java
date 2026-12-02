package com.bookstore.service;

import com.bookstore.dto.*;
import com.bookstore.entity.*;
import com.bookstore.repository.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.math.BigDecimal;
import java.util.*;

@Service
@Transactional(readOnly = true)
public class OrderService {
    private final OrderRepository orders;
    private final BookRepository books;
    private final OrderPlacementService placement;
    private final CurrentUser currentUser;
    private final org.springframework.context.ApplicationEventPublisher events;
    public record Restocked(List<Long> ids) {}

    public OrderService(OrderRepository orders, BookRepository books, OrderPlacementService placement, CurrentUser currentUser,
                        org.springframework.context.ApplicationEventPublisher events) {
        this.events = events;
        this.orders = orders;
        this.books = books;
        this.placement = placement;
        this.currentUser = currentUser;
    }

    @Transactional(rollbackFor = Exception.class)
    public Order submitOrder(OrderSubmitRequestDTO request, Long userId) throws Exception {
        currentUser.requireOwnerOrAdmin(userId);
        return placement.place(request, userId);
    }

    public List<OrderRepository.Summary> history() {
        User buyer = currentUser.require();
        return orders.summaries(buyer.getRole() == User.Role.ADMIN ? null : buyer.getId());
    }

    public List<Order> getUserOrders(Long userId) {
        currentUser.requireOwnerOrAdmin(userId);
        return orders.findByUserIdWithOrderItems(userId);
    }

    public List<Order> getUserOrdersWithItems(Long userId) { return getUserOrders(userId); }

    public Order getOrderById(Long orderId) {
        currentUser.require();
        Order order = orders.findById(orderId).orElseThrow(() -> new IllegalArgumentException("订单不存在"));
        currentUser.requireOwnerOrAdmin(order.getUserId());
        return order;
    }

    @Transactional(rollbackFor = Exception.class)
    public Order cancelOrder(Long orderId) {
        currentUser.require();
        Order order = orders.findByIdForUpdate(orderId).orElseThrow(() -> new IllegalArgumentException("订单不存在"));
        currentUser.requireOwnerOrAdmin(order.getUserId());
        cancelPendingOrder(order);
        return order;
    }

    private void cancelPendingOrder(Order order) {
        if (order.getStatus() != Order.Status.PENDING) throw new IllegalArgumentException("只有待支付的订单可以取消");
        Map<Long, Integer> quantities = new TreeMap<>();
        for (var item : order.getOrderItems()) quantities.merge(item.getBookId(), item.getQuantity(), Math::addExact);
        for (var entry : quantities.entrySet()) {
            Book book = books.findByIdForUpdate(entry.getKey()).orElseThrow(() -> new IllegalArgumentException("书籍不存在"));
            book.setStock(Math.addExact(book.getStock(), entry.getValue()));
        }
        order.setStatus(Order.Status.CANCELLED);
        events.publishEvent(new Restocked(List.copyOf(quantities.keySet())));
    }

    @Transactional(rollbackFor = Exception.class)
    public Order updateOrderStatus(Long orderId, Order.Status status) {
        currentUser.requireAdmin();
        Order order = orders.findByIdForUpdate(orderId).orElseThrow(() -> new IllegalArgumentException("订单不存在"));
        if (order.getStatus() == status) return order;
        if (status == Order.Status.CANCELLED) {
            cancelPendingOrder(order);
        } else if ((order.getStatus() == Order.Status.PENDING && status == Order.Status.PAID)
                || (order.getStatus() == Order.Status.PAID && status == Order.Status.DELIVERED)) {
            order.setStatus(status);
        } else {
            throw new IllegalArgumentException("不允许该订单状态变更");
        }
        return order;
    }

    public List<Order> getAllOrders() { return getAllOrdersWithItems(); }

    public List<Order> getAllOrdersWithItems() {
        currentUser.requireAdmin();
        return orders.findAllWithOrderItems();
    }

    public List<Order> getOrdersByStatus(Order.Status status) {
        currentUser.requireAdmin();
        return orders.findByStatus(status);
    }

    private List<Order> completedSales() {
        currentUser.requireAdmin();
        return orders.findSalesWithItems(List.of(Order.Status.PAID, Order.Status.DELIVERED));
    }

    public List<BookSalesDTO> getBookSalesStatistics() {
        Map<Long, BookSalesDTO> sales = new HashMap<>();
        for (Order order : completedSales()) {
            for (OrderItem item : order.getOrderItems()) {
                Book book = item.getBook();
                BookSalesDTO row = sales.computeIfAbsent(book.getId(), id ->
                        new BookSalesDTO(id, book.getTitle(), book.getAuthor(), 0, BigDecimal.ZERO));
                row.setTotalQuantity(row.getTotalQuantity() + item.getQuantity());
                row.setTotalAmount(row.getTotalAmount().add(item.getSubtotal()));
            }
        }
        return sales.values().stream().sorted(Comparator.comparing(BookSalesDTO::getTotalQuantity).reversed()).toList();
    }

    public List<UserSalesDTO> getUserSalesStatistics() {
        Map<Long, UserSalesDTO> sales = new HashMap<>();
        for (Order order : completedSales()) {
            User user = order.getUser();
            UserSalesDTO row = sales.computeIfAbsent(user.getId(), id -> new UserSalesDTO(id, user.getUsername(), 0, BigDecimal.ZERO));
            row.setTotalOrders(row.getTotalOrders() + 1);
            row.setTotalAmount(row.getTotalAmount().add(order.getTotalAmount()));
        }
        return sales.values().stream().sorted(Comparator.comparing(UserSalesDTO::getTotalAmount).reversed()).toList();
    }
}
