'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useCallback } from 'react'

interface SwipeNavigationProps {
  children: React.ReactNode
  /** Full URL path to older post (e.g., "/de/posts/slug") */
  olderPostSlug?: string | null
  /** Full URL path to newer post (e.g., "/de/posts/slug") */
  newerPostSlug?: string | null
  /** Home URL (defaults to "/") */
  homeUrl?: string
}

export function SwipeNavigation({
  children,
  olderPostSlug,
  newerPostSlug,
  homeUrl = '/'
}: SwipeNavigationProps) {
  const router = useRouter()

  // Touch tracking refs (no re-renders)
  const touchStartX = useRef(0)
  const touchStartY = useRef(0)
  const touchStartTime = useRef(0)
  const currentDeltaX = useRef(0)
  const isTracking = useRef(false)

  const navigate = useCallback((direction: 'left' | 'right') => {
    if (direction === 'right') {
      if (newerPostSlug) {
        // newerPostSlug is now expected to be a full URL path
        router.push(newerPostSlug)
      } else {
        router.push(homeUrl)
      }
    } else {
      if (olderPostSlug) {
        // olderPostSlug is now expected to be a full URL path
        router.push(olderPostSlug)
      }
    }
  }, [olderPostSlug, newerPostSlug, homeUrl, router])

  useEffect(() => {
    // Only enable swipe navigation on mobile (viewport < 768px)
    const isMobile = window.matchMedia('(max-width: 767px)').matches
    if (!isMobile) return

    const minSwipeDistance = 50
    const maxVerticalRatio = 2
    const minVelocity = 0.3

    const handleTouchStart = (e: TouchEvent) => {
      touchStartX.current = e.touches[0].clientX
      touchStartY.current = e.touches[0].clientY
      touchStartTime.current = Date.now()
      currentDeltaX.current = 0
      isTracking.current = true
    }

    const handleTouchMove = (e: TouchEvent) => {
      if (!isTracking.current) return

      const deltaX = e.touches[0].clientX - touchStartX.current
      const deltaY = e.touches[0].clientY - touchStartY.current
      currentDeltaX.current = deltaX

      // Cancel if moving too vertically
      if (Math.abs(deltaY) > Math.abs(deltaX) * maxVerticalRatio && Math.abs(deltaY) > 20) {
        isTracking.current = false
      }
    }

    const handleTouchEnd = () => {
      if (!isTracking.current) return
      isTracking.current = false

      const deltaX = currentDeltaX.current
      const elapsed = Date.now() - touchStartTime.current
      const velocity = Math.abs(deltaX) / elapsed
      const absDistance = Math.abs(deltaX)

      const shouldNavigate = absDistance >= minSwipeDistance ||
        (velocity >= minVelocity && absDistance >= 25)

      if (shouldNavigate) navigate(deltaX > 0 ? 'right' : 'left')
    }

    // Window-level events to catch all touches
    window.addEventListener('touchstart', handleTouchStart, { passive: true })
    window.addEventListener('touchmove', handleTouchMove, { passive: true })
    window.addEventListener('touchend', handleTouchEnd, { passive: true })

    return () => {
      window.removeEventListener('touchstart', handleTouchStart)
      window.removeEventListener('touchmove', handleTouchMove)
      window.removeEventListener('touchend', handleTouchEnd)
    }
  }, [olderPostSlug, newerPostSlug, navigate])

  return <div style={{ minHeight: '100vh' }}>{children}</div>
}
