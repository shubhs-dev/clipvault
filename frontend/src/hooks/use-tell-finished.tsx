import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { toast } from 'sonner'
import { notifySettings, playChime, showNotification } from '@/lib/notify'
import { describeFinished, type QueueFinished } from '@/lib/queue-watch'

/** Tell this browser's user that the queue finished, as its settings say: the chime, and a
 * system notification, or a message on the page when they're looking at it already. */
export function useTellFinished(): (finished: QueueFinished) => void {
  const navigate = useNavigate()
  return useCallback(
    (finished) => {
      const { title, body } = describeFinished(finished)
      const open = () => void navigate({ to: '/downloads' })
      if (notifySettings().sound) playChime()
      if (!document.hasFocus() && showNotification(title, body, open)) return
      toast(title, { description: <span className="whitespace-pre-line">{body}</span> })
    },
    [navigate],
  )
}
