'use client'
import { useEffect, useRef } from 'react'

export async function ask<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init).catch(() => null)
  if (!r) throw new Error('The site did not answer. Please check that it is running, then try again.')
  const b = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(b.error || 'Something went wrong. Please try again.')
  return b as T
}
export const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** Opens the computer's file window */
export function pickFiles(accept: string, multiple: boolean, then: (files: File[]) => void) {
  const i = document.createElement('input')
  i.type = 'file'; i.accept = accept; i.multiple = multiple
  i.onchange = () => { const f = [...(i.files ?? [])]; if (f.length) then(f) }
  i.click()
}

/** A question over the page (the browser's own dialog: Esc closes it, the focus stays in) */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal() }, [])
  return <dialog ref={ref} className="rt-dlg" aria-labelledby="rt-dlg-title" onClose={onClose}><h2 id="rt-dlg-title">{title}</h2>{children}</dialog>
}
