import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSession } from '@/lib/auth/session'
import { parseIntParam } from '@/lib/validation/query-params'

// GET: List all subscribers
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const status = searchParams.get('status')
  const search = searchParams.get('search')
  const page = parseIntParam(searchParams.get('page'), 1, 1)
  const limit = parseIntParam(searchParams.get('limit'), 50, 1, 500)
  const offset = (page - 1) * limit

  try {
    const supabase = createAdminClient()

    // For the unsubscribed filter, sort by unsubscribed_at (newest first) so
    // recent opt-outs surface at the top. Other filters sort by created_at.
    const orderColumn = status === 'unsubscribed' ? 'unsubscribed_at' : 'created_at'

    let query = supabase
      .from('subscribers')
      .select('*', { count: 'exact' })
      .order(orderColumn, { ascending: false, nullsFirst: false })
      .range(offset, offset + limit - 1)

    if (status && status !== 'all') {
      query = query.eq('status', status)
    }

    if (search) {
      query = query.ilike('email', `%${search}%`)
    }

    // Growth stats cutoffs for day/week/month
    const now = new Date()
    const cutoffs = {
      day: new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString(),
      week: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
      month: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    }

    // Run list query, 5 status counts (HEAD), and 6 growth counts (HEAD) in a single Promise.all
    const [
      { data, error, count },
      allCount,
      pendingCount,
      activeCount,
      unsubscribedCount,
      bouncedCount,
      dayNew,
      weekNew,
      monthNew,
      dayChurned,
      weekChurned,
      monthChurned,
    ] = await Promise.all([
      query,
      supabase.from('subscribers').select('id', { count: 'exact', head: true }),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).eq('status', 'active'),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).eq('status', 'unsubscribed'),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).eq('status', 'bounced'),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).gte('created_at', cutoffs.day),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).gte('created_at', cutoffs.week),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).gte('created_at', cutoffs.month),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).eq('status', 'unsubscribed').gte('unsubscribed_at', cutoffs.day),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).eq('status', 'unsubscribed').gte('unsubscribed_at', cutoffs.week),
      supabase.from('subscribers').select('id', { count: 'exact', head: true }).eq('status', 'unsubscribed').gte('unsubscribed_at', cutoffs.month),
    ])

    if (error) {
      console.error('Fetch subscribers error:', error)
      return NextResponse.json({ error: 'Failed to fetch subscribers' }, { status: 500 })
    }

    const counts = {
      all: allCount.count || 0,
      pending: pendingCount.count || 0,
      active: activeCount.count || 0,
      unsubscribed: unsubscribedCount.count || 0,
      bounced: bouncedCount.count || 0,
    }

    function calcGrowth(newCount: number, churnedCount: number, activeTotal: number) {
      const net = newCount - churnedCount
      const base = activeTotal - net
      const percent = base > 0 ? Math.round((net / base) * 1000) / 10 : 0
      return { new: newCount, churned: churnedCount, net, percent }
    }

    const growth = {
      day: calcGrowth(dayNew.count || 0, dayChurned.count || 0, counts.active),
      week: calcGrowth(weekNew.count || 0, weekChurned.count || 0, counts.active),
      month: calcGrowth(monthNew.count || 0, monthChurned.count || 0, counts.active),
    }

    return NextResponse.json({
      subscribers: data,
      total: count,
      page,
      limit,
      counts,
      growth,
    })
  } catch (error) {
    console.error('Subscribers GET error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// PATCH: Update subscriber (activate, deactivate, or edit email)
export async function PATCH(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { id, status, email } = body

    if (!id || typeof id !== 'string') {
      return NextResponse.json({ error: 'Subscriber ID required' }, { status: 400 })
    }

    const supabase = createAdminClient()

    // Verify subscriber exists
    const { data: existing, error: fetchError } = await supabase
      .from('subscribers')
      .select('id, status, email')
      .eq('id', id)
      .single()

    if (fetchError || !existing) {
      return NextResponse.json({ error: 'Subscriber not found' }, { status: 404 })
    }

    // Email update
    if (email && typeof email === 'string') {
      const trimmed = email.trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
        return NextResponse.json({ error: 'Ungültige E-Mail-Adresse' }, { status: 400 })
      }

      // Check for duplicate
      const { data: dup } = await supabase
        .from('subscribers')
        .select('id')
        .eq('email', trimmed)
        .neq('id', id)
        .maybeSingle()

      if (dup) {
        return NextResponse.json({ error: 'E-Mail-Adresse bereits vergeben' }, { status: 409 })
      }

      const { error: updateError } = await supabase
        .from('subscribers')
        .update({ email: trimmed, updated_at: new Date().toISOString() })
        .eq('id', id)

      if (updateError) {
        console.error('Update email error:', updateError)
        return NextResponse.json({ error: 'Failed to update email' }, { status: 500 })
      }

      console.log(`[Admin] Updated subscriber email: ${existing.email} → ${trimmed}`)
      return NextResponse.json({ success: true, email: trimmed })
    }

    // Status activation
    if (status === 'active') {
      if (existing.status !== 'pending') {
        return NextResponse.json({ error: 'Subscriber is not pending' }, { status: 400 })
      }

      const { error: updateError } = await supabase
        .from('subscribers')
        .update({
          status: 'active',
          confirmed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)

      // Any outstanding confirm token is now moot - drop it so the mailed
      // link stops working once an admin activated the subscriber by hand.
      await supabase
        .from('subscriber_action_tokens')
        .delete()
        .eq('subscriber_id', id)
        .eq('purpose', 'confirm')

      if (updateError) {
        console.error('Activate subscriber error:', updateError)
        return NextResponse.json({ error: 'Failed to activate subscriber' }, { status: 500 })
      }

      console.log(`[Admin] Manually activated subscriber: ${existing.email}`)
      return NextResponse.json({ success: true, email: existing.email })
    }

    // Status deactivation (back to pending / Ausstehend)
    if (status === 'pending') {
      if (existing.status !== 'active') {
        return NextResponse.json({ error: 'Subscriber is not active' }, { status: 400 })
      }

      const { error: updateError } = await supabase
        .from('subscribers')
        .update({
          status: 'pending',
          confirmed_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)

      if (updateError) {
        console.error('Deactivate subscriber error:', updateError)
        return NextResponse.json({ error: 'Failed to deactivate subscriber' }, { status: 500 })
      }

      console.log(`[Admin] Deactivated subscriber to pending: ${existing.email}`)
      return NextResponse.json({ success: true, email: existing.email, status: 'pending' })
    }

    return NextResponse.json({ error: 'No valid update field provided' }, { status: 400 })
  } catch (error) {
    console.error('Subscribers PATCH error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// DELETE: Remove a subscriber
export async function DELETE(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const id = searchParams.get('id')

  if (!id) {
    return NextResponse.json({ error: 'Subscriber ID required' }, { status: 400 })
  }

  try {
    const supabase = createAdminClient()

    const { error } = await supabase
      .from('subscribers')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('Delete subscriber error:', error)
      return NextResponse.json({ error: 'Failed to delete subscriber' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Subscribers DELETE error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
