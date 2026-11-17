import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { createHashRouter, Navigate, RouterProvider } from 'react-router'
import { Toaster } from '@/components/ui/sonner'
import { Arranque } from '@/features/arranque/arranque'
import { CajaPage } from '@/features/caja/caja-page'
import { LoginPage } from '@/features/login/login-page'
import { SesionLayout } from '@/features/sesion/sesion-layout'
import { SetupPage } from '@/features/setup/setup-page'

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } },
})

// Hash history: Tauri serves a static bundle, and a reload must land on a valid file.
const router = createHashRouter([
  {
    element: <Arranque />,
    children: [
      { index: true, element: null },
      { path: 'setup', element: <SetupPage /> },
      { path: 'login', element: <LoginPage /> },
      {
        element: <SesionLayout />,
        children: [{ path: 'caja', element: <CajaPage /> }],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])

export default function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <QueryClientProvider client={queryClient}>
        <div className="min-h-screen bg-background text-foreground">
          <RouterProvider router={router} />
        </div>
        <Toaster />
      </QueryClientProvider>
    </ThemeProvider>
  )
}
