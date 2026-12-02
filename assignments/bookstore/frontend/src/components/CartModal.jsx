import React from 'react';
import { Modal, Button, message, Alert } from 'antd';
import { MinusOutlined, PlusOutlined } from '@ant-design/icons';
import { useCart } from '../context/useCart';

const CartModal = () => {
  const [messageApi, contextHolder] = message.useMessage();
  const {
    cart,
    isCartModalOpen,
    setIsCartModalOpen,
    removeFromCart,
    updateQuantity,
    calculateTotal,
    handleCheckout,
    loading,
    queueStatus
  } = useCart();

  const [failOrder, setFailOrder] = React.useState(false);

  const submitOrder = async () => {
    const result = await handleCheckout(failOrder);
    setFailOrder(false);
    if (!result.success && !result.pending) messageApi.error(result.message);
  };

  return (
    <>
    {contextHolder}
    <Modal
      title="购物车"
      open={isCartModalOpen}
      onCancel={() => setIsCartModalOpen(false)}
      footer={[
        <Button key="close" onClick={() => setIsCartModalOpen(false)}>
          继续购物
        </Button>,
        <Button 
          key="checkout" 
          type="primary" 
          onClick={submitOrder}
          loading={loading}
          disabled={loading || cart.length === 0}
        >
          {queueStatus?.status === 'QUEUED' ? '连接排队结果' : '一键购买'}
        </Button>
      ]}
      width={600}
    >
      {cart.length > 0 && <details className="shop-inspect"><summary>本次结算的事务验证</summary>
        <label><input type="checkbox" checked={failOrder} disabled={loading}
          onChange={e => setFailOrder(e.target.checked)} /> 模拟本次订单写入失败</label>
        <p>勾选后照常购买，可在处理结果里查看回滚事务号，再刷新图书详情核对库存。</p>
      </details>}
      {queueStatus?.status === 'QUEUED' && <p>HTTP 202 · 已受理，正在等待库存处理结果</p>}
      {queueStatus && <Alert style={{ marginBottom: 16 }}
        type={queueStatus.status === 'FAILED' ? 'error' : queueStatus.status === 'SUCCEEDED' ? 'success' : 'info'}
        title={queueStatus.message}
        description={`排队号：${queueStatus.queueId}`} showIcon />}
      {cart.length === 0 ? (
        <div className="empty-cart">
          <p>购物车为空</p>
        </div>
      ) : (
        <div className="cart-content">
          {cart.map(item => (
            <div key={item.id} className="cart-item">
              <div className="cart-item-info">
                {item.coverImage ? (
                  item.coverImage.startsWith('http') ? (
                    <img 
                      src={item.coverImage} 
                      alt={item.title} 
                      className="cart-item-cover"
                    />
                  ) : (
                    <img 
                      src={`data:image/svg+xml;base64,${item.coverImage}`} 
                      alt={item.title} 
                      className="cart-item-cover"
                    />
                  )
                ) : (
                  <div className="cart-item-cover-placeholder">无封面</div>
                )}
                <div className="cart-item-details">
                  <h4>{item.title}</h4>
                  <p>{item.author}</p>
                  <p className="cart-item-price">¥{item.price.toFixed(2)}</p>
                </div>
              </div>
              <div className="cart-item-quantity">
                <Button 
                  disabled={loading}
                  icon={<MinusOutlined />} 
                  onClick={() => updateQuantity(item.id, item.quantity - 1)}
                />
                <span className="quantity">{item.quantity}</span>
                <Button 
                  disabled={loading}
                  icon={<PlusOutlined />} 
                  onClick={() => updateQuantity(item.id, item.quantity + 1)}
                />
                <Button 
                  danger 
                  onClick={() => removeFromCart(item.id)}
                >
                  删除
                </Button>
              </div>
            </div>
          ))}
          <div className="cart-total">
            <h3>总计: ¥{calculateTotal()}</h3>
          </div>
        </div>
      )}
    </Modal>
    </>
  );
};

export default CartModal;
