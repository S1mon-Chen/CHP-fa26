package com.bookstore.queue;

import com.bookstore.service.OrderPlacementService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class OrderTaskProcessor {
    private final OrderTaskRepository tasks;
    private final OrderPlacementService placement;
    private final ObjectMapper json;
    private final org.springframework.beans.factory.ObjectProvider<CartCheckout> checkout;

    public OrderTaskProcessor(OrderTaskRepository tasks, OrderPlacementService placement, ObjectMapper json,
                              org.springframework.beans.factory.ObjectProvider<CartCheckout> checkout) {
        this.checkout = checkout;
        this.tasks = tasks; this.placement = placement; this.json = json;
    }

    /** Lock the queue task across checkout. If the worker restarts after remote commit, the queue ID retrieves the same receipt. */
    @Transactional(rollbackFor = Exception.class)
    public OrderStatus process(String queueId) throws Exception {
        OrderTask task = tasks.lockById(queueId).orElseThrow(() -> new IllegalArgumentException("排队任务不存在"));
        if (task.terminal()) return task.view();
        OrderEvent event = json.readValue(task.eventJson, OrderEvent.class);
        var distributed = checkout.getIfAvailable();
        if (distributed != null) {
            var confirmed = distributed.place(event);
            task.finish("SUCCEEDED", "订单已提交 · XID " + confirmed.xid(), confirmed.orderId());
            return task.view();
        }
        var order = placement.place(event.order(), task.userId);
        task.finish("SUCCEEDED", "库存扣减完成，订单创建成功", order.getId());
        return task.view();
    }

    /** Separate transaction, invoked only after the inventory transaction has rolled back. */
    @Transactional
    public OrderStatus fail(String queueId, String reason) {
        OrderTask task = tasks.lockById(queueId).orElseThrow();
        if (!task.terminal()) task.finish("FAILED", reason.substring(0, Math.min(reason.length(), 500)), null);
        return task.view();
    }
}
