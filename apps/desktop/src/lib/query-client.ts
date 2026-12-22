import { QueryClient } from '@tanstack/react-query'

/**
 * Queries and mutations read and write the LOCAL database, so they must run without
 * internet. React Query's default network mode ('online') pauses them while the OS reports
 * no connection: every page stayed blank and the login didn't load offline.
 */
export const crearQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { refetchOnWindowFocus: false, retry: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  })
