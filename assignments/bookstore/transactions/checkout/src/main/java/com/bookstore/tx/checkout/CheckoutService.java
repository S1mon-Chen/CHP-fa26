package com.bookstore.tx.checkout;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.bookstore.tx.common.BusinessException;
import feign.FeignException;
import org.apache.seata.core.context.RootContext;
import org.apache.seata.spring.annotation.GlobalTransactional;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import static com.bookstore.tx.common.Contracts.*;

@Service
public class CheckoutService {
    private static final Logger log = LoggerFactory.getLogger(CheckoutService.class);
    private final InventoryClient inventory;
    private final OrdersClient orders;
    private final ObjectMapper mapper;
    private final boolean failureEnabled;
    public CheckoutService(InventoryClient inventory, OrdersClient orders, ObjectMapper mapper,
                           @Value("${demo.failure-enabled:false}") boolean failureEnabled) {
        this.inventory = inventory; this.orders = orders; this.mapper = mapper; this.failureEnabled = failureEnabled;
    }

    @GlobalTransactional(name = "bookstore-cart", rollbackFor = Exception.class, timeoutMills = 30000)
    public Confirmation checkout(Cart cart) {
        String xid = RootContext.getXID();
        if (cart.failOrder() && !failureEnabled) {
            throw new BusinessException(400, "DEMO_DISABLED", "故障模拟未开启", xid, cart.requestId());
        }
        var quantities = new java.util.LinkedHashMap<Long, Integer>();
        for (Line item : cart.items()) quantities.merge(item.bookId(), item.quantity(), Math::addExact);
        var deductions = new java.util.HashMap<Long, Deduction>();
        try {
            var previous = orders.findReceipt(cart.requestId());
            if (previous != null) return previous; // The queue ID identifies one immutable, server-owned event.
            for (long bookId : new java.util.TreeSet<>(quantities.keySet())) {
                var line = new PlaceOrder(cart.requestId(), bookId, quantities.get(bookId), false, 0);
                deductions.put(bookId, inventory.deduct(line));
            }
            var lines = quantities.keySet().stream().map(deductions::get).toList();
            return orders.receipt(new Receipt(cart.requestId(), cart.userId(), lines, cart.failOrder()));
        } catch (FeignException error) {
            ApiError body;
            try { body = mapper.readValue(error.contentUTF8(), ApiError.class); }
            catch (Exception transportFailure) { throw error; }
            String message = body.message();
            if ("SIMULATED_ORDER_FAILURE".equals(body.code())) {
                var first = deductions.get(quantities.keySet().iterator().next());
                message += "；《" + first.title() + "》库存已从 " + first.beforeStock() + " 扣至 " + first.afterStock();
            }
            log.warn("GLOBAL_ROLLBACK_TRIGGER requestId={} xid={} cause={}", cart.requestId(), xid, body.code());
            throw new BusinessException(error.status(), body.code(), message, xid, cart.requestId());
        }
    }

    @GlobalTransactional(name = "bookstore-place-order", rollbackFor = Exception.class, timeoutMills = 30000)
    public OrderResult place(PlaceOrder request) {
        String xid = RootContext.getXID();
        log.info("GLOBAL_BEGIN requestId={} xid={}", request.requestId(), xid);
        if (!failureEnabled && (request.failOrder() || request.pauseAfterInventoryMs() != 0)) {
            throw new BusinessException(400, "DEMO_DISABLED", "故障注入未启用", xid, request.requestId());
        }
        try {
            OrderLookup existing = orders.lookup(request.requestId());
            if (existing.found()) {
                OrderResult old = existing.order();
                if (old.bookId() != request.bookId() || old.quantity() != request.quantity()) {
                    throw new BusinessException(409, "IDEMPOTENCY_CONFLICT", "同一 requestId 的购买内容不能更改", xid, request.requestId());
                }
                return new OrderResult(old.orderId(),old.requestId(),old.bookId(),old.quantity(),old.xid(),true);
            }
            Deduction deduction = inventory.deduct(request);
            log.info("INVENTORY_RPC_RETURNED requestId={} xid={} stock={}->{}", request.requestId(), xid,
                    deduction.beforeStock(), deduction.afterStock());
            if (request.pauseAfterInventoryMs() > 0) {
                try { Thread.sleep(request.pauseAfterInventoryMs()); }
                catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new BusinessException(503,"INTERRUPTED","下单被中断",xid,request.requestId());
                }
            }
            return orders.create(request);
        } catch (FeignException e) {
            ApiError downstream = null;
            try { downstream = mapper.readValue(e.contentUTF8(), ApiError.class); } catch (Exception ignored) { /* Transport error. */ }
            int status = e.status() >= 400 && e.status() <= 599 ? e.status() : 503;
            String code = downstream == null ? "RPC_FAILURE" : downstream.code();
            String message = downstream == null ? "下游服务调用失败" : downstream.message();
            log.error("GLOBAL_ROLLBACK_TRIGGER requestId={} xid={} cause={}", request.requestId(), xid, code);
            throw new BusinessException(status, code, message, xid, request.requestId());
        }
    }
}
