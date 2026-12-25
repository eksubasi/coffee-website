import type { ReactElement } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'

import { ProtectedRoute, RoleRoute } from '@/components/auth/ProtectedRoute'
import { StaffRoute } from '@/components/auth/StaffRoute'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Layout } from '@/components/layout/Layout'
import { ManageLayout } from '@/components/manage/ManageLayout'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthProvider } from '@/context/AuthProvider'
import { MANAGE_SECTIONS } from '@/lib/manage-nav'
import { CartPage } from '@/pages/CartPage'
import { CategoryPage } from '@/pages/CategoryPage'
import { CheckoutPage } from '@/pages/CheckoutPage'
import { HomePage } from '@/pages/HomePage'
import { ErrorPage } from '@/pages/ErrorPage'
import { LoginPage } from '@/pages/LoginPage'
import { CategoriesStockPage } from '@/pages/manage/CategoriesStockPage'
import { CommentsPage } from '@/pages/manage/CommentsPage'
import { ComingSoonPage } from '@/pages/manage/ComingSoonPage'
import { DeliveriesPage } from '@/pages/manage/DeliveriesPage'
import { InvoicesPage } from '@/pages/manage/InvoicesPage'
import { ManageHomePage } from '@/pages/manage/ManageHomePage'
import { ManageProductsPage } from '@/pages/manage/ManageProductsPage'
import { ProductFormPage } from '@/pages/manage/ProductFormPage'
import { RevenuePage } from '@/pages/manage/RevenuePage'
import { RefundsPage } from '@/pages/manage/sales/RefundsPage'
import { SalesDashboardPage } from '@/pages/manage/sales/SalesDashboardPage'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { OrderConfirmationPage } from '@/pages/OrderConfirmationPage'
import { OrderDetailPage } from '@/pages/OrderDetailPage'
import { OrdersPage } from '@/pages/OrdersPage'
import { ProductPage } from '@/pages/ProductPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { RegisterPage } from '@/pages/RegisterPage'
import { SearchPage } from '@/pages/SearchPage'
import { StyleGuidePage } from '@/pages/StyleGuidePage'
import { WishlistPage } from '@/pages/WishlistPage'
import { SupportConversationPage, SupportListPage } from '@/pages/manage/SupportPages'

/** Manager pages that exist so far; every other section in MANAGE_SECTIONS shows a placeholder. */
const MANAGE_PAGES: Partial<Record<string, ReactElement>> = {
  products: <ManageProductsPage />,
  categories: <CategoriesStockPage />,
  support: <SupportListPage />,
  deliveries: <DeliveriesPage />,
  comments: <CommentsPage />,
  invoices: <InvoicesPage />,
  sales: <SalesDashboardPage />,
  revenue: <RevenuePage />,
  refunds: <RefundsPage />,
}

/** Extra pages under a section, with the same role check as the section (e.g. /manage/products/new). */
const MANAGE_SUBPAGES: Partial<Record<string, { path: string; element: ReactElement }[]>> = {
  products: [
    { path: 'new', element: <ProductFormPage /> },
    { path: ':id/edit', element: <ProductFormPage /> },
  ],
  support: [
    { path: ':id', element: <SupportConversationPage /> },
  ],
}

const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <ErrorPage />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'category/:id', element: <CategoryPage /> },
      { path: 'product/:id', element: <ProductPage /> },
      { path: 'search', element: <SearchPage /> },
      { path: 'cart', element: <CartPage /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'register', element: <RegisterPage /> },
      {
        // Logged in AND a customer: checkout and order history are customer features.
        element: <ProtectedRoute />,
        children: [
          {
            element: <RoleRoute roles={['customer']} />,
            children: [
              { path: 'checkout', element: <CheckoutPage /> },
              { path: 'checkout/success/:id', element: <OrderConfirmationPage /> },
              { path: 'orders', element: <OrdersPage /> },
              { path: 'wishlist', element: <WishlistPage /> },
              { path: 'orders/:id', element: <OrderDetailPage /> },
            ],
          },
          // Any logged-in user, staff included, can see their own profile (KAN-64).
          { path: 'profile', element: <ProfilePage /> },
        ],
      },
      // Dev-only design system reference (KAN-30); not part of the production build's routes.
      ...(import.meta.env.DEV ? [{ path: 'styleguide', element: <StyleGuidePage /> }] : []),
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    // Manager area (KAN-49): staff only, own layout with a role-based sidebar.
    path: '/manage',
    element: <StaffRoute />,
    errorElement: <ErrorPage />,
    children: [
      {
        element: <ManageLayout />,
        children: [
          { index: true, element: <ManageHomePage /> },
          ...MANAGE_SECTIONS.map((section) => ({
            path: section.path,
            element: <StaffRoute roles={section.roles} />,
            children: [
              { index: true, element: MANAGE_PAGES[section.path] ?? <ComingSoonPage section={section} /> },
              ...(MANAGE_SUBPAGES[section.path] ?? []),
            ],
          })),
          { path: '*', element: <Navigate to="/manage" replace /> },
        ],
      },
    ],
  },
])

export default function App() {
  return (
    <ErrorBoundary>
      <TooltipProvider delayDuration={150}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </TooltipProvider>
    </ErrorBoundary>
  )
}
