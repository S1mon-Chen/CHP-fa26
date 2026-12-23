import React, { useState } from 'react';
import { Layout, Menu, Input, Button, Modal, message } from 'antd';
import { SearchOutlined, ShoppingCartOutlined, MenuOutlined } from '@ant-design/icons';
import { useAuth } from '../context/useAuth';
import { useCart } from '../context/useCart';
import { useBooks } from '../context/useBooks';

const { Header: AntHeader } = Layout;

const Header = ({ currentPage, setCurrentPage, setShowDetail }) => {
  const [messageApi, contextHolder] = message.useMessage();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const { currentUser, setIsLoginModalOpen, setIsRegisterModalOpen, handleLogout, rename } = useAuth();
  const { cart, setIsCartModalOpen } = useCart();
  const { searchKeyword, setSearchKeyword } = useBooks();
  const [nickname, setNickname] = useState(null);
  const editNickname = () => setNickname(currentUser.nickname || currentUser.username);
  const saveNickname = async () => {
    try { await rename(nickname.trim()); setNickname(null); }
    catch (error) { messageApi.error(error.message); }
  };
  const logout = async () => {
    const result = await handleLogout();
    if (!result.success) messageApi.error(result.message);
  };

  // 打开购物车
  const openCart = () => {
    setIsCartModalOpen(true);
  };
  const recommendations = {
    key: 'recommendations', label: '好友在读',
    onClick: () => { setCurrentPage('recommendations'); setShowDetail(false); setIsMenuOpen(false); }
  };
  const semanticSearch = {
    key: 'semantic', label: 'AI 语义搜书',
    onClick: () => { setCurrentPage('semantic'); setShowDetail(false); setIsMenuOpen(false); }
  };

  return (
    <AntHeader className="app-header">
      {contextHolder}
      <Modal title="修改昵称" open={nickname !== null} onCancel={() => setNickname(null)} onOk={saveNickname}
        okText="保存" cancelText="取消" okButtonProps={{disabled: !nickname?.trim()}}>
        <Input aria-label="昵称" maxLength={50} value={nickname ?? ''} onChange={e => setNickname(e.target.value)} />
      </Modal>
      <div className="header-content">
        {/* Logo */}
        <div className="logo">
          <h1>BookStore</h1>
        </div>
        
        {/* 搜索框 - 桌面版 */}
        <div className="search-desktop">
          <Input
            placeholder="搜索书名或作者"
            prefix={<SearchOutlined />}
            className="search-input"
            value={searchKeyword}
            onChange={(e) => { setSearchKeyword(e.target.value); setCurrentPage('home'); setShowDetail(false); }}
          />
        </div>
        
        {/* 导航菜单 - 桌面版 */}
        <div className="nav-desktop">
          <Menu 
            mode="horizontal" 
            className="nav-menu" 
            selectedKeys={[currentPage]}
            items={[
              { key: 'home', label: '图书商城', onClick: () => { setCurrentPage('home'); setShowDetail(false); } },
              semanticSearch,
              recommendations,
              { key: 'orders', label: '订单列表', onClick: () => { setCurrentPage('orders'); setShowDetail(false); } },
              ...(currentUser?.role === 'ADMIN' ? [{ key: 'statistics', label: '销量统计', onClick: () => { setCurrentPage('statistics'); setShowDetail(false); } }] : []),
              ...(currentUser && currentUser.role === 'ADMIN' ? [{ key: 'dashboard', label: '管理员Dashboard', onClick: () => { setCurrentPage('dashboard'); setShowDetail(false); } }] : []),
            ]}
          />
        </div>
        
        {/* 购物车按钮 */}
        <div className="cart-button">
          <Button 
            icon={<ShoppingCartOutlined />} 
            onClick={openCart}
            className="cart-btn"
          >
            购物车
            {cart.length > 0 && (
              <span className="cart-badge">{cart.length}</span>
            )}
          </Button>
        </div>
        
        {/* 登录/注册按钮 */}
        <div className="auth-buttons">
          {currentUser ? (
            <div className="user-info">
              <Button type="text" onClick={editNickname} title="修改昵称">{currentUser.nickname || currentUser.username}</Button>
              <Button className="auth-button" onClick={logout}>退出登录</Button>
            </div>
          ) : (
            <>
              <Button className="auth-button" onClick={() => setIsLoginModalOpen(true)}>登录</Button>
              <Button type="primary" className="auth-button" onClick={() => setIsRegisterModalOpen(true)}>注册</Button>
            </>
          )}
        </div>
        
        {/* 移动端菜单按钮 */}
        <div className="mobile-menu-button">
          <Button 
            icon={<MenuOutlined />} 
            onClick={() => setIsMenuOpen(!isMenuOpen)}
          />
        </div>
      </div>
      
      {/* 移动端搜索框 */}
      {isMenuOpen && (
        <div className="search-mobile">
          <Input
            placeholder="搜索书名或作者"
            prefix={<SearchOutlined />}
            className="search-input"
            value={searchKeyword}
            onChange={(e) => { setSearchKeyword(e.target.value); setCurrentPage('home'); setShowDetail(false); }}
          />
        </div>
      )}
      
      {/* 移动端导航菜单 */}
      {isMenuOpen && (
        <Menu 
          mode="inline" 
          className="mobile-nav-menu"
          items={[
            { key: 'home', label: '图书商城', onClick: () => { setCurrentPage('home'); setShowDetail(false); setIsMenuOpen(false); } },
            semanticSearch,
            recommendations,
            { key: 'orders', label: '订单列表', onClick: () => { setCurrentPage('orders'); setShowDetail(false); setIsMenuOpen(false); } },
            ...(currentUser?.role === 'ADMIN' ? [{ key: 'statistics', label: '销量统计', onClick: () => { setCurrentPage('statistics'); setShowDetail(false); setIsMenuOpen(false); } }] : []),
            ...(currentUser && currentUser.role === 'ADMIN' ? [{ key: 'dashboard', label: '管理员Dashboard', onClick: () => { setCurrentPage('dashboard'); setShowDetail(false); setIsMenuOpen(false); } }] : []),
            ...(currentUser ? [{key: 'nickname', label: '修改昵称', onClick: editNickname},
              {key: 'logout', label: '退出登录', onClick: logout}] : [
              {key: 'login', label: '登录', onClick: () => setIsLoginModalOpen(true)},
              {key: 'register', label: '注册', onClick: () => setIsRegisterModalOpen(true)}]),
            { key: 'cart', label: `购物车 ${cart.length > 0 ? `(${cart.length})` : ''}`, onClick: () => { openCart(); setIsMenuOpen(false); } }
          ]}
        />
      )}
    </AntHeader>
  );
};

export default Header;
