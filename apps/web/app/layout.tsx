import type { Metadata } from 'next'
import { Geist_Mono, Inter } from 'next/font/google'
import { GridOverlay } from '@/components/panel/grid-overlay'
import { TEMA_SCRIPT } from '@/components/panel/tema'
import { Toaster } from '@/components/panel/toaster'
import './globals.css'

const inter = Inter({ variable: '--font-inter', subsets: ['latin'], weight: ['400', '500', '600'] })
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] })

export const metadata: Metadata = {
  title: 'Albert — Panel',
  description: 'Panel de administración de Albert',
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="es" className={`${inter.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: TEMA_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col bg-background text-foreground">
        {children}
        <Toaster />
        <GridOverlay />
      </body>
    </html>
  )
}
