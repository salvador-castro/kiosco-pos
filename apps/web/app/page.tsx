import { APP_NAME } from '@kiosco/shared'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 p-6">
      <Card>
        <CardHeader>
          <CardTitle>{APP_NAME} — Panel de administración</CardTitle>
          <CardDescription>
            Fase 0: esqueleto. El login y el panel llegan en la Fase 2.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-2 text-sm">
          <Badge variant="secondary">API</Badge>
          <code>GET /api/health</code>
        </CardContent>
      </Card>
    </main>
  )
}
