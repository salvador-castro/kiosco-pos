'use client'

import { ToastContainer } from 'react-toastify'
import 'react-toastify/dist/ReactToastify.css'

/**
 * Single toast host for the whole panel (mounted once in the root layout). Every success or
 * error message in the web goes through lib/toast.ts → react-toastify → here.
 */
export function Toaster() {
  return (
    <ToastContainer
      position="top-right"
      autoClose={4500}
      newestOnTop
      closeOnClick
      pauseOnHover
      draggable
      theme="colored"
      aria-label="Avisos"
    />
  )
}
