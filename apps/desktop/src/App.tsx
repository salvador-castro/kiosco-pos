import { QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { createHashRouter, Navigate, RouterProvider } from 'react-router'
import { Toaster } from '@/components/ui/sonner'
import { AjustesPage } from '@/features/ajustes/ajustes-page'
import { Arranque } from '@/features/arranque/arranque'
import { CajaPage } from '@/features/caja/caja-page'
import { CierreVentana } from '@/features/caja/cierre-ventana'
import { LoginPage } from '@/features/login/login-page'
import { CategoriasPage } from '@/features/catalogo/categorias-page'
import { ProveedoresPage } from '@/features/catalogo/proveedores-page'
import { PendientesRevisionPage } from '@/features/productos/pendientes-page'
import { ProductoPage } from '@/features/productos/producto-page'
import { ProductosPage } from '@/features/productos/productos-page'
import { ReportesPage } from '@/features/reportes/reportes-page'
import { ConPermiso } from '@/features/sesion/con-permiso'
import { SedesPage } from '@/features/sedes/sedes-page'
import { SesionLayout } from '@/features/sesion/sesion-layout'
import { UsuariosPage } from '@/features/usuarios/usuarios-page'
import { SetupPage } from '@/features/setup/setup-page'
import { EnviosPage } from '@/features/stock/envios-page'
import { FacturasPage } from '@/features/caja/facturas-page'
import { StockProductoPage } from '@/features/stock/stock-producto-page'
import { ErroresSyncPage } from '@/features/sync/errores-sync-page'
import { ValesPage } from '@/features/vales/vales-page'
import { VincularPage } from '@/features/vincular/vincular-page'
import { crearQueryClient } from '@/lib/query-client'

const queryClient = crearQueryClient()

// Hash history: Tauri serves a static bundle, and a reload must land on a valid file.
const router = createHashRouter([
  {
    element: <Arranque />,
    children: [
      { index: true, element: null },
      { path: 'vincular', element: <VincularPage /> },
      // Local wizard (own ids, no server): development only, never in the production build.
      ...(import.meta.env.DEV ? [{ path: 'setup', element: <SetupPage /> }] : []),
      { path: 'login', element: <LoginPage /> },
      {
        element: <SesionLayout />,
        children: [
          { path: 'caja', element: <CajaPage /> },
          // Any user can charge a vale (decision of 22/12).
          { path: 'vales', element: <ValesPage /> },
          ...[
            { path: 'productos', element: <ProductosPage /> },
            { path: 'productos/nuevo', element: <ProductoPage /> },
            { path: 'productos/:id', element: <ProductoPage /> },
            { path: 'categorias', element: <CategoriasPage /> },
            { path: 'proveedores', element: <ProveedoresPage /> },
          ].map((r) => ({
            ...r,
            element: <ConPermiso permiso="catalogo.abm">{r.element}</ConPermiso>,
          })),
          {
            path: 'productos/:id/stock',
            element: (
              <ConPermiso permiso="stock.gestionar">
                <StockProductoPage />
              </ConPermiso>
            ),
          },
          {
            path: 'facturas',
            element: (
              <ConPermiso permiso="facturas.ver">
                <FacturasPage />
              </ConPermiso>
            ),
          },
          {
            path: 'envios',
            element: (
              <ConPermiso permiso="envios.recibir">
                <EnviosPage />
              </ConPermiso>
            ),
          },
          {
            path: 'productos/pendientes',
            element: (
              <ConPermiso permiso="productos.revisar">
                <PendientesRevisionPage />
              </ConPermiso>
            ),
          },
          {
            path: 'sedes',
            element: (
              <ConPermiso permiso="sedes.gestionar">
                <SedesPage />
              </ConPermiso>
            ),
          },
          {
            path: 'ajustes',
            element: (
              <ConPermiso permiso="ajustes.impresora">
                <AjustesPage />
              </ConPermiso>
            ),
          },
          {
            path: 'reportes',
            element: (
              <ConPermiso permiso="reportes.ver">
                <ReportesPage />
              </ConPermiso>
            ),
          },
          {
            path: 'usuarios',
            element: (
              <ConPermiso permiso="usuarios.gestionar">
                <UsuariosPage />
              </ConPermiso>
            ),
          },
          {
            path: 'sync/errores',
            element: (
              <ConPermiso permiso="sistema.sync">
                <ErroresSyncPage />
              </ConPermiso>
            ),
          },
        ],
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
        <CierreVentana />
      </QueryClientProvider>
    </ThemeProvider>
  )
}
