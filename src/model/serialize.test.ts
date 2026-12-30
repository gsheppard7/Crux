import { describe, expect, it } from 'vitest'
import { imageSignature } from './photo'
import { parseRouteJson, routeFileName, serializeRoute } from './serialize'
import { addHold, createEmptyRoute, createHold, toggleFinish, toggleStart } from './route'
import { RouteSchema, type Route, type Studio, type VideoRef } from './schema'
import { sampleRoutes } from '../samples/sampleRoutes'
import minimalFixture from '../../fixtures/minimal-route.crux.json?raw'
import version2Fixture from '../../fixtures/minimal-route-v2.crux.json?raw'

function makeUneditedRoute(): Route {
  let r = createEmptyRoute({
    image: { name: 'wall.jpg', width: 1234, height: 1777, dataUrl: 'data:image/jpeg;base64,AAAA' },
    id: 'r1',
    name: 'Test Problem!',
    now: '2026-01-01T00:00:00.000Z',
  })
  // Awkward floats that would expose any rounding in the save path.
  r = addHold(r, createHold({ id: 'a', u: 0.1 + 0.2, v: 1 / 3, radius: Math.PI / 100, facingDeg: 45 }))
  return addHold(r, createHold({ id: 'b', u: 0.7071067811865476, v: 0.012345678901234567 }))
}

const makeRoute = () => toggleFinish(toggleStart(makeUneditedRoute(), 'a'), 'b')

describe('JSON serialization', () => {
  it('round-trips without coordinate drift', () => {
    const r = makeRoute()
    const text = serializeRoute(r, { now: '2026-02-02T00:00:00.000Z' })
    const parsed = parseRouteJson(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.route).toEqual({ ...r, updatedAt: '2026-02-02T00:00:00.000Z' })
    expect(parsed.route.holds[0].u).toBe(0.1 + 0.2)
    expect(parsed.route.holds[1].v).toBe(0.012345678901234567)
  })

  it('is stable across repeated save/load cycles', () => {
    let text = serializeRoute(makeRoute(), { now: 'x' })
    for (let i = 0; i < 5; i++) {
      const p = parseRouteJson(text)
      if (!p.ok) throw new Error(p.errors.join())
      const next = serializeRoute(p.route, { now: 'x' })
      expect(next).toBe(text)
      text = next
    }
  })

  it('writes the same text whichever of start and finish was edited first', () => {
    const unedited = makeUneditedRoute()
    const save = (r: Route) => serializeRoute(r, { now: 'x' })
    const startFirst = save(toggleFinish(toggleStart(unedited, 'a'), 'b'))
    const finishFirst = save(toggleStart(toggleFinish(unedited, 'b'), 'a'))
    expect(finishFirst).toBe(startFirst)
    // A route with no edited flags gains none.
    expect(save(unedited)).not.toMatch(/startEdited|finishEdited/)
  })

  it('can omit the embedded image', () => {
    const p = parseRouteJson(serializeRoute(makeRoute(), { embedImage: false }))
    expect(p.ok && p.route.image.dataUrl).toBe(null)
  })

  it('records which photo was left out, and keeps that when saved again', () => {
    const route = makeRoute()
    const p = parseRouteJson(serializeRoute(route, { embedImage: false }))
    if (!p.ok) throw new Error(p.errors.join())
    expect(p.route.image.signature).toBe(imageSignature(route.image))
    const again = parseRouteJson(serializeRoute(p.route))
    expect(again.ok && again.route.image).toEqual(p.route.image)
    expect(serializeRoute(route)).not.toContain('signature')
  })

  it('every sample route is valid and round-trips', () => {
    for (const s of sampleRoutes) {
      const route = s.load()
      expect(RouteSchema.safeParse(route).success).toBe(true)
      const p = parseRouteJson(serializeRoute(route, { now: route.updatedAt }))
      expect(p.ok).toBe(true)
      if (p.ok) {
        expect(p.route).toEqual(route)
        expect(p.issues.filter((i) => i.level !== 'info')).toEqual([])
      }
    }
  })

  it('builds a safe file name', () => {
    expect(routeFileName(makeRoute())).toBe('test-problem.crux.json')
    expect(routeFileName({ ...makeRoute(), name: '***' })).toBe('route.crux.json')
  })
})

describe('fixtures', () => {
  it('fixtures/minimal-route.crux.json parses cleanly', () => {
    const p = parseRouteJson(minimalFixture)
    expect(p.ok).toBe(true)
    if (p.ok) {
      expect(p.route.schemaVersion).toBe(3)
      expect(p.route.session).toBe(null)
      expect(p.route.holds).toHaveLength(5)
      expect(p.issues.filter((i) => i.level !== 'info')).toEqual([])
    }
  })

  it.each([
    ['1', minimalFixture, 1],
    ['2', version2Fixture, 2],
  ])('migrates version %s to 3 without changing or inventing anything', (_name, text, version) => {
    const p = parseRouteJson(text)
    if (!p.ok) throw new Error(p.errors.join())
    expect(p.migratedFrom).toBe(version)
    const before = JSON.parse(text) as Route
    expect(p.route).toMatchObject({ ...before, schemaVersion: 3 })
    // Not a draft, no video, and nothing dismissed.
    for (const key of ['studio', 'video', 'dismissed']) expect(p.route).not.toHaveProperty(key)

    const again = parseRouteJson(serializeRoute(p.route, { now: p.route.updatedAt, keepLocal: true }))
    expect(again).toMatchObject({ ok: true, route: p.route })
    expect(again).not.toHaveProperty('migratedFrom')
  })
})

describe('version 3 fields', () => {
  const video: VideoRef = { id: 'v1', name: 'send.mov', type: 'video/quicktime', size: 12_345_678, durationS: 14.2, width: 1080, height: 1920 }
  const studio: Studio = { step: 'beta', sizeSet: true, figure: { u: 0.2, v: 0.8 }, postId: null }
  const full = (): Route => {
    const route = makeRoute()
    return { ...route, wall: { ...route.wall, scaleSource: 'climber' }, studio, video, dismissed: [{ u: 0.1, v: 0.2, radius: 0.03 }] }
  }
  const reopen = (r: Route, keepLocal: boolean) => {
    const p = parseRouteJson(serializeRoute(r, { now: 'x', keepLocal }))
    if (!p.ok) throw new Error(p.errors.join())
    return p.route
  }

  it('keeps everything in drafts and the library, as the same text each time', () => {
    const route = full()
    expect(reopen(route, true)).toEqual({ ...route, updatedAt: 'x' })
    const text = serializeRoute(route, { now: 'x', keepLocal: true })
    expect(serializeRoute(reopen(route, true), { now: 'x', keepLocal: true })).toBe(text)
  })

  it('leaves the video and studio progress out of an exported file', () => {
    const exported = JSON.parse(serializeRoute(full())) as object
    expect(exported).not.toHaveProperty('video')
    expect(exported).not.toHaveProperty('studio')
    expect(exported).toHaveProperty('dismissed')
    expect(reopen(full(), false).wall.scaleSource).toBe('climber')
  })

  it('accepts a video whose length and size are unknown, and a removed one', () => {
    const unknown = { ...video, durationS: null, width: null, height: null }
    expect(reopen({ ...full(), video: unknown }, true).video).toEqual(unknown)
    expect(reopen({ ...full(), video: null }, true).video).toBeNull()
  })

  it('opens a draft whose climber figure was dragged off the photo', () => {
    expect(reopen({ ...full(), studio: { ...studio, figure: { u: -0.1, v: 1.2 } } }, true).studio?.figure).toEqual({ u: 0, v: 1 })
  })
})

describe('import validation', () => {
  const valid = () => JSON.parse(serializeRoute(makeRoute())) as Record<string, unknown>

  it('rejects malformed JSON', () => {
    const p = parseRouteJson('{nope')
    expect(p.ok).toBe(false)
    if (!p.ok) expect(p.errors[0]).toMatch(/Not valid JSON/)
  })

  it('rejects non-route JSON', () => {
    expect(parseRouteJson('[1,2]').ok).toBe(false)
    const p = parseRouteJson('{"hello":"world"}')
    expect(!p.ok && p.errors[0]).toMatch(/Not a Crux route file/)
  })

  it('rejects files from a newer schema version', () => {
    const p = parseRouteJson(JSON.stringify({ ...valid(), schemaVersion: 99 }))
    expect(!p.ok && p.errors[0]).toMatch(/schema version 99/)
  })

  it('rejects missing schema version', () => {
    const { schemaVersion: _v, ...rest } = valid()
    expect(!parseRouteJson(JSON.stringify(rest)).ok).toBe(true)
  })

  it('reports out-of-range hold fields with a path', () => {
    const obj = valid()
    const holds = obj.holds as Record<string, unknown>[]
    holds[1] = { ...holds[1], u: 1.5, type: 'banana' }
    const p = parseRouteJson(JSON.stringify(obj))
    expect(p.ok).toBe(false)
    if (!p.ok) {
      expect(p.errors.some((e) => e.startsWith('holds[1].u:'))).toBe(true)
      expect(p.errors.some((e) => e.startsWith('holds[1].type:'))).toBe(true)
    }
  })

  it('rejects dangling start/finish references', () => {
    const p = parseRouteJson(JSON.stringify({ ...valid(), finishHoldIds: ['ghost'] }))
    expect(!p.ok && p.errors[0]).toMatch(/missing hold "ghost"/)
  })

  it('rejects non-image data URLs', () => {
    const obj = valid()
    obj.image = { ...(obj.image as object), dataUrl: 'data:text/html,<script>' }
    expect(parseRouteJson(JSON.stringify(obj)).ok).toBe(false)
  })

  it('fills optional text fields with defaults', () => {
    const obj = valid()
    delete obj.notes
    delete obj.grade
    const holds = obj.holds as Record<string, unknown>[]
    delete holds[0].note
    const p = parseRouteJson(JSON.stringify(obj))
    expect(p.ok).toBe(true)
    if (p.ok) {
      expect(p.route.notes).toBe('')
      expect(p.route.holds[0].note).toBe('')
    }
  })
})
