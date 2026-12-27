import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider, useLoaderData, useLocation, useParams } from 'react-router-dom'
import './index.css'
import './features/workspace/workspace.css'
import { Loading, MissingBoard, RouteError } from './features/workspace/WorkspaceRouteStates'
import WorkspaceDashboard from './features/workspace/WorkspaceDashboard'
import { initializeWorkspace, listWorkspaceBoards, loadWorkspaceBoard } from './features/workspace/workspaceStorage'

const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    children: [
      {
        path: '/',
        async loader() {
          const migration = await initializeWorkspace()
          return { migration, boards: await listWorkspaceBoards() }
        },
        Component: WorkspaceDashboard,
        HydrateFallback: Loading,
      },
      {
        path: '/shared/:boardId?',
        async lazy() {
          const { default: SharedBoard } = await import('./features/discussions/SharedBoard')
          return { Component: SharedBoard }
        },
        HydrateFallback: Loading,
      },
      {
        path: '/boards/:boardId',
        async loader({ params }) {
          await initializeWorkspace()
          return loadWorkspaceBoard(params.boardId ?? '')
        },
        async lazy() {
          const { default: BoardEditor } = await import('./App')
          return {
            Component() {
              const document = useLoaderData<typeof loadWorkspaceBoard>()
              const { boardId } = useParams()
              const { search, hash } = useLocation()
              if (document) return <BoardEditor key={document.id} document={document} />
              if (boardId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(boardId)) {
                return <Navigate to={`/shared/${boardId}${search}${hash}`} replace />
              }
              return <MissingBoard />
            },
          }
        },
        HydrateFallback: Loading,
      },
      ...['/b/:boardId', '/board/:boardId'].map(path => ({
        path,
        async lazy() {
          return {
            Component() {
              const { boardId } = useParams()
              const { search, hash } = useLocation()
              return <Navigate to={`/shared/${boardId}${search}${hash}`} replace />
            },
          }
        },
      })),
      { path: '*', Component: MissingBoard },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode><RouterProvider router={router} /></StrictMode>,
)
