import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InstaWorldBooking } from '@/components/admin/InstaWorldBooking'
const props = { orderId: '1', status: 'processing', paymentMethod: 'cod', city: 'Lahore', itemLabels: ['QA-M × 2'] }
const response = (data: unknown) => new Response(JSON.stringify(data))
beforeEach(() => {
  vi.spyOn(window, 'confirm').mockReturnValue(false)
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/references')) return response({ locations: [{ id: 812, name: 'Warehouse', city: 'LAHORE' }], cities: ['LAHORE'] })
    if (options?.method === 'POST') return response({ configured: true, bookingState: 'booked', tracking: { trackingNumber: 'IW123', status: 'BOOKED', checkedAt: '2026-11-11T00:00:00Z', events: [] } })
    return response({ configured: true, bookingState: null, tracking: null })
  }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('manual InstaWorld admin booking panel', () => {
  it.each([{ status: 'confirmed' }, { paymentMethod: 'bank_transfer' }])('does not offer booking for ineligible order %j', async change => {
    render(React.createElement(InstaWorldBooking, { ...props, ...change }))
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    expect(screen.queryByRole('button', { name: 'Book with InstaWorld' })).toBeNull()
  })
  it('requires reference loading, item weights and real-shipment confirmation before booking', async () => {
    render(React.createElement(InstaWorldBooking, props))
    const load = await screen.findByRole('button', { name: /Load pickup/ })
    fireEvent.click(load)
    const weight = await screen.findByLabelText('Item 1 weight kg')
    const book = screen.getByRole('button', { name: 'Book with InstaWorld' }) as HTMLButtonElement
    expect(book.disabled).toBe(true)
    fireEvent.change(weight, { target: { value: '0.5' } })
    expect(book.disabled).toBe(false)
    fireEvent.click(book)
    expect(screen.getByRole('region', { name: 'Confirm InstaWorld booking' })).toBeTruthy()
    expect(vi.mocked(fetch).mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }))
    expect(screen.queryByRole('region', { name: 'Confirm InstaWorld booking' })).toBeNull()
    fireEvent.click(book)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm InstaWorld booking' }))
    expect(await screen.findByText('IW123')).toBeTruthy()
    expect(window.confirm).not.toHaveBeenCalled()
    const options = vi.mocked(fetch).mock.calls.find(([, o]) => o?.method === 'POST')![1]!
    expect(JSON.parse(options.body as string)).toMatchObject({ action: 'book', confirm: true, locationId: 812, city: 'LAHORE', weightsKg: [0.5] })
    expect(screen.getByRole('button', { name: 'Refresh shipping status' })).toBeTruthy()
  })
  it('prevents duplicate submissions while a real booking is in progress', async () => {
    render(React.createElement(InstaWorldBooking, props))
    fireEvent.click(await screen.findByRole('button', { name: /Load pickup/ }))
    fireEvent.change(await screen.findByLabelText('Item 1 weight kg'), { target: { value: '0.6' } })
    fireEvent.click(screen.getByRole('button', { name: 'Book with InstaWorld' }))
    let finish!: (value: Response) => void
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
    const confirm = screen.getByRole('button', { name: 'Confirm InstaWorld booking' })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    expect(vi.mocked(fetch).mock.calls.filter(([, o]) => o?.method === 'POST')).toHaveLength(1)
    expect((screen.getByRole('button', { name: 'Please wait…' }) as HTMLButtonElement).disabled).toBe(true)
    finish(response({ configured: true, bookingState: 'uncertain', tracking: null }))
    expect(await screen.findByText(/Saved attempt: uncertain/)).toBeTruthy()
  })
  it('shows booking errors and reconciles a lost response without creating another shipment', async () => {
    render(React.createElement(InstaWorldBooking, props))
    fireEvent.click(await screen.findByRole('button', { name: /Load pickup/ }))
    fireEvent.change(await screen.findByLabelText('Item 1 weight kg'), { target: { value: '0.6' } })
    fireEvent.click(screen.getByRole('button', { name: 'Book with InstaWorld' }))
    vi.mocked(fetch).mockRejectedValueOnce(new Error('Connection interrupted.'))
    vi.mocked(fetch).mockResolvedValueOnce(response({ configured: true, bookingState: 'uncertain', tracking: null }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm InstaWorld booking' }))
    expect(await screen.findByText('Connection interrupted.')).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Reconcile / retry saved booking' })).toBeTruthy()
    expect(vi.mocked(fetch).mock.calls.filter(([, o]) => o?.method === 'POST')).toHaveLength(1)
  })
  it('explains missing environment configuration without sending a booking', async () => {
    vi.mocked(fetch).mockResolvedValue(response({ configured: false, bookingState: null, tracking: null }))
    render(React.createElement(InstaWorldBooking, props))
    expect(await screen.findByText(/INSTAWORLD_API_KEY/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Book with InstaWorld' })).toBeNull()
  })
})
