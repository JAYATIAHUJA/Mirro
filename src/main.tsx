import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import './index.css'
const router = createBrowserRouter([
  {
    path: '/shared/:boardId?',
    async lazy() {
      const { default: SharedBoard } = await import('./features/discussions/SharedBoard')
      return { Component: SharedBoard }
    },
  },
  {
    path: '*',
    async lazy() {
      const { default: App } = await import('./App')
      return { Component: App }
    },
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
