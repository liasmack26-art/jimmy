// Gemeinsame Daten + Laden (alle 60 s; Zusatzdaten seltener). Fehler einzelner Endpunkte stören die anderen nicht.
import { api, AuthError, HttpError } from './api'
import { today, addDays, emit } from './util'

export type Block = { id: number; date: string; start: string; end: string; title: string; category: string; note: string | null; done: boolean }
export type Day = { date: string; blocks: Block[] }
export type Lesson = { period: number; start: string; end: string; subject: string; room?: string; teacher?: string; mark?: string | null; note?: string | null; original?: { subject?: string; teacher?: string; room?: string } | null }
export type SchoolDay = { date: string; holiday: string | null; lessons: Lesson[]; changes?: Lesson[]; homework_due?: Homework[] }
export type Exam = { id: number; date: string; subject: string; days_left: number; readiness: number }
export type Todo = { id: number; text: string; category: string; priority: number; due: string | null; done: boolean }
export type Homework = { id: number; subject: string; text: string; due: string; done: boolean }
export type Session = { id: string; project?: string; question?: string; last_message?: string; status: string; updated?: string; reply?: { status: string } | null }
export type Weather = { temp: number | null; min: number | null; max: number | null; text: string; icon: string; rain: number | null }

export const D = {
  days: {} as Record<string, Day>,
  school: {} as Record<string, SchoolDay>,
  todos: [] as Todo[],
  exams: [] as Exam[],
  summary: null as any,
  weather: null as Weather | null,
  ok: 0, failing: false,
  has: { summary: true },
}

let slowAt = 0, tomorrowAt = 0, timer = 0

const soft = <T>(p: Promise<T>): Promise<T | null> => p.catch(e => { if (e instanceof AuthError) throw e; return null })
const is404 = (e: any) => e instanceof HttpError && (e.status === 404 || e.status === 405)

const WICON: Record<string, string> = { sonne: 'sun', mond: 'moon', sonne_wolke: 'cloud', mond_wolke: 'cloud', wolke: 'cloud', nebel: 'cloud', niesel: 'rain', regen: 'rain', schauer: 'rain', gewitter: 'rain', schnee: 'snow' }
// /api/panel/summary → wetter (flach) oder /api/weather (jetzt/heute)
function readWeather(w: any): Weather | null {
  if (!w || w.ok === false) return null
  const n = w.jetzt || w, td = w.heute || w
  if (n.temp == null && !n.text) return null
  return { temp: n.temp, min: td.min, max: td.max, text: n.text || '', icon: WICON[n.icon] || 'cloud', rain: td.regen_prozent != null ? td.regen_prozent : null }
}

export async function loadAll(force = false) {
  clearTimeout(timer)
  timer = window.setTimeout(() => loadAll(), 60000)
  if (document.hidden) return
  const t0 = today(), t1 = addDays(t0, 1)
  try {
    const r = await Promise.all([
      api<Day>('day/' + t0),
      soft(api<SchoolDay>('school/day?date=' + t0)),
      soft(api<Exam[]>('school/exams?upcoming=true')),
      soft(api<Todo[]>('todos?done=false')),
    ])
    D.days[t0] = r[0]
    if (r[1]) D.school[t0] = r[1]
    if (r[2]) D.exams = r[2]
    if (r[3]) D.todos = r[3]
    // Morgen + Übersicht (Wetter, Hausaufgaben, Claude, Schlaf): alle 2 min (oder sofort, wenn gewollt)
    if (force || Date.now() - slowAt > 2 * 60000) {
      slowAt = Date.now()
      await loadSlow(t0, t1)
    }
    D.ok = Date.now(); D.failing = false
  } catch (e) {
    if (e instanceof AuthError) return
    D.failing = true
  }
  // alte Tage wegwerfen
  Object.keys(D.days).forEach(k => { if (k < t0) delete D.days[k] })
  Object.keys(D.school).forEach(k => { if (k < t0) delete D.school[k] })
  emit('data')
}

async function loadSlow(t0: string, t1: string) {
  const r = await Promise.all([
    soft(api<Day>('day/' + t1)),
    soft(api<SchoolDay>('school/day?date=' + t1)),
    D.has.summary ? api<any>('panel/summary').catch(e => { if (e instanceof AuthError) throw e; if (is404(e)) D.has.summary = false; return null }) : Promise.resolve(null),
  ])
  if (r[0]) D.days[t1] = r[0]
  if (r[1]) D.school[t1] = r[1]
  let sum = r[2]
  if (!sum && !D.has.summary) {
    // Rückfall ohne Übersicht: aus Einzel-Endpunkten zusammensetzen
    const x = await Promise.all([soft(api<Homework[]>('school/homework?done=false')), soft(api<Session[]>('claude/sessions?status=braucht_dich&limit=5')), soft(api<any>('weather'))])
    const lim = addDays(t0, 1)
    sum = { hausaufgaben: x[0] ? { faellig: x[0].filter(h => !h.done && h.due && h.due <= lim), ohne_datum: 0 } : null,
      claude: x[1] ? { anzahl: x[1].length, fragen: x[1].map(s => ({ id: s.id, titel: s.project || '', frage: s.question || s.last_message || '' })) } : null,
      wetter: x[2] }
  }
  if (sum) {
    D.summary = sum
    const w = readWeather(sum.wetter); if (w) D.weather = w
  }
  tomorrowAt = Date.now()
}

export async function ensureDay(date: string) {
  if (D.days[date] && Date.now() - tomorrowAt < 10 * 60000) return
  try {
    const r = await Promise.all([api<Day>('day/' + date), soft(api<SchoolDay>('school/day?date=' + date))])
    D.days[date] = r[0]; if (r[1]) D.school[date] = r[1]
    emit('data')
  } catch (e) { /* nächster Durchlauf */ }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) loadAll() })
