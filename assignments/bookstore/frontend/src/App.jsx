import { useState } from 'react'
import { Layout } from 'antd'
import './App.css'

// 导入Context Provider
import { AuthProvider } from './context/AuthContext'
import { CartProvider } from './context/CartContext'
import { BooksProvider } from './context/BooksContext'
import { OrdersProvider } from './context/OrdersContext'

// 导入组件
import Header from './components/Header'
import CartModal from './components/CartModal'
import LoginModal from './components/LoginModal'
import RegisterModal from './components/RegisterModal'
import SuccessModal from './components/SuccessModal'

// 导入页面
import HomePage from './pages/HomePage'
import SemanticSearchPage from './pages/SemanticSearchPage'
import RecommendationsPage from './pages/RecommendationsPage'
import BookDetailPage from './pages/BookDetailPage'
import OrdersPage from './pages/OrdersPage'
import StatisticsPage from './pages/StatisticsPage'
import DashboardPage from './pages/DashboardPage'

// 导入Context Hooks
import { useBooks } from './context/useBooks';
import { useAuth } from './context/useAuth';

const { Content } = Layout

function AppContent({ currentPage, setCurrentPage }) {
  const { showDetail, backToHome } = useBooks()
  const { currentUser } = useAuth()

  // 根据当前页面和状态渲染不同的内容
  const renderContent = () => {
    // Keep the search state mounted while the reader opens and closes a result.
    if (currentPage === 'semantic') return <SemanticSearchPage />
    if (showDetail) {
      return <BookDetailPage backLabel={currentPage === 'recommendations' ? '返回好友在读' : '返回书架'} />
    }

    switch (currentPage) {
      case 'home':
        return <HomePage />
      case 'recommendations':
        return <RecommendationsPage />
      case 'orders':
        return <OrdersPage />
      case 'statistics':
        return currentUser?.role === 'ADMIN' ? <StatisticsPage /> : <HomePage />
      case 'dashboard':
        return currentUser?.role === 'ADMIN' ? <DashboardPage /> : <HomePage />
      default:
        return <HomePage />
    }
  }

  return (
    <Layout className="app-layout">
      {/* 顶部导航栏 */}
      <Header currentPage={currentPage} setCurrentPage={setCurrentPage} setShowDetail={backToHome} />
      
      {/* 主要内容区域 */}
      <Content className="app-content">
        <div className="content-container">
          {renderContent()}
        </div>
      </Content>
      
      {/* 模态框 */}
      <CartModal />
      <SuccessModal />
    </Layout>
  )
}

function App() {
  return (
    <AuthProvider>
      <AuthenticatedContent />
    </AuthProvider>
  )
}

function AuthenticatedContent() {
  const [currentPage, setCurrentPage] = useState('home')
  const { currentUser } = useAuth()
  return (
      <BooksProvider>
        <CartProvider key={currentUser?.id ?? 'guest'}>
          <LoginModal />
          <RegisterModal />
          <OrdersProvider key={currentUser?.id ?? 'guest'}>
            <AppContent currentPage={currentPage} setCurrentPage={setCurrentPage} />
          </OrdersProvider>
        </CartProvider>
      </BooksProvider>
  )
}

export default App
