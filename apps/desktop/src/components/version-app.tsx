import { getVersion } from '@tauri-apps/api/app'
import { useQuery } from '@tanstack/react-query'
import { cn } from '@/lib/utils'

/** Current app version, read from the Tauri bundle. Renders `v{version}`. */
export function VersionApp({ className }: { className?: string }) {
  const { data } = useQuery({
    queryKey: ['app', 'version'],
    queryFn: () => getVersion(),
    staleTime: Infinity,
  })
  if (!data) return null
  return <span className={cn('font-mono text-xs text-muted-foreground', className)}>v{data}</span>
}
