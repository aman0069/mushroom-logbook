import { localISO, utcISO } from '../../utilities/time'

export const periods = {
  today: 'Today', week: 'Last 7 days', recent: 'Last 30 days', month: 'Current month',
  previous: 'Previous month', year: 'Current year', all: 'All dates', custom: 'Custom dates',
}
export type Period = keyof typeof periods

// Step through calendar dates first. Convert both midnights separately, since
// the UTC offsets can differ within a date range that crosses a DST boundary.
export function reportDates(period: Period, timezone: string, from: string, through: string, now = new Date()): { from?: string; to?: string } {
  const today = localISO(now, timezone).slice(0, 10)
  const [year, month, day] = today.split('-').map(Number)
  const date = (m: number, d: number) => new Date(Date.UTC(year, m - 1, d)).toISOString().slice(0, 10)
  const range = (start: string, end: string) => ({ from: utcISO(start, timezone), to: utcISO(end, timezone) })
  switch (period) {
    case 'today': return range(today, date(month, day + 1))
    case 'week': return range(date(month, day - 6), date(month, day + 1))
    case 'recent': return range(date(month, day - 29), date(month, day + 1))
    case 'month': return range(date(month, 1), date(month + 1, 1))
    case 'previous': return range(date(month - 1, 1), date(month, 1))
    case 'year': return range(date(1, 1), date(13, 1))
    case 'all': return {}
    case 'custom': {
      if (!from || !through) throw Error('Choose the first and last day to include.')
      if (through < from) throw Error('The last day must be on or after the first day.')
      const end = new Date(through + 'T00:00Z')
      end.setUTCDate(end.getUTCDate() + 1)
      return range(from, end.toISOString().slice(0, 10))
    }
  }
}
