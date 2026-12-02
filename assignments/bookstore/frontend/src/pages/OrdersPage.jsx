import React, { useEffect, useState } from 'react';
import orderService from '../services/orderService';

import { Table } from 'antd';
import { useOrders } from '../context/useOrders';
import { useAuth } from '../context/useAuth';

function OrderLines({ order, columns }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    orderService.detail(order.id).then(data => { if (active) setItems(data.orderItems); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [order.id]);
  return <><p>成交快照 · 全局事务 {order.xid}</p>
    {error ? <p role="alert">{error}</p> : <Table columns={columns} dataSource={items ?? []}
      loading={items === null} pagination={false} rowKey="id" size="small" />}</>;
}

const OrdersPage = () => {
  const { orders, fetchOrders } = useOrders();
  const { currentUser } = useAuth();

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // 订单表格列定义
  const orderColumns = [
    {
      title: '订单ID',
      dataIndex: 'id',
      key: 'id'
    },
    {
      title: '购买人（下单时）',
      dataIndex: 'buyerNickname',
      key: 'buyerNickname'
    },
    {
      title: '首本图书',
      dataIndex: 'firstBookTitle',
      key: 'firstBookTitle'
    },
    {
      title: '总金额',
      dataIndex: 'totalAmount',
      key: 'totalAmount',
      render: (amount) => `¥${parseFloat(amount).toFixed(2)}`
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      render: (status) => {
        const statusMap = {
          'PENDING': '待支付',
          'PAID': '已支付',
          'DELIVERED': '已发货',
          'CANCELLED': '已取消'
        };
        return statusMap[status] || status;
      }
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (date) => new Date(date).toLocaleString()
    }
  ];

  // 订单项表格列定义
  const orderItemColumns = [
    {
      title: '书籍ID',
      dataIndex: 'bookId',
      key: 'bookId'
    },
    {
      title: '书名',
      dataIndex: 'titleAtPurchase',
      key: 'bookTitle'
    },
    {
      title: '数量',
      dataIndex: 'quantity',
      key: 'quantity'
    },
    {
      title: '价格',
      dataIndex: 'price',
      key: 'price',
      render: (price) => `¥${parseFloat(price).toFixed(2)}`
    },
    {
      title: '小计',
      key: 'subtotal',
      render: (_, record) => `¥${(record.price * record.quantity).toFixed(2)}`
    }
  ];

  return (
    <div className="orders-page">
      <h2>订单列表</h2>
      {!currentUser ? (
        <p>请先登录查看订单</p>
      ) : (
        <Table 
          columns={orderColumns}
          dataSource={orders}
          rowKey="id"
          expandable={{
            expandedRowRender: record => <OrderLines order={record} columns={orderItemColumns} />
          }}
          pagination={{
            pageSize: 10,
            showSizeChanger: true,
            showQuickJumper: true,
            showTotal: (total) => `共 ${total} 条订单`
          }}
        />
      )}
    </div>
  );
};

export default OrdersPage;