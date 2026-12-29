import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent } from 'react'
import App from '../App'
import { Modal } from '../components/Modal'
import { createId } from '../model/route'
import { loadClimber } from '../climber/profile'
import { emptyBoard, shareSchema, snapshot, toggle, type Board, type Change, type Post, type Profile } from './posts'
import { localBoard } from './store'
import { Avatar, PostCard, WallPhoto } from './PostCard'
import { Icon } from './Icon'
import './social.css'

const tabs = ['Feed', 'Climb', 'Saved', 'Profile'] as const
type Tab = (typeof tabs)[number]

const MAX_POST_FILE_BYTES = 16_000_000

/** Where each page was scrolled to, so returning to a tab does not lose your place. */
const scrollPositions = new Map<string, number>()

const NO_SWIPE = 'input,textarea,select,[role=dialog],[role=toolbar],[role=slider],[data-testid=editor-canvas],.people'

/** True if a sideways drag from here belongs to a control, a dialog or a horizontal scroller. */
function ownsSwipe(target: Element, root: Element): boolean {
  if (target.closest(NO_SWIPE) || root.querySelector('[aria-modal=true]')) return true
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true
  }
  return false
}

function Welcome({ profiles, enter, create }: { profiles: Profile[]; enter: (id: string) => void; create: (profile: Profile) => Promise<void> }) {
  const returning = profiles.length > 0
  const [name, setName] = useState(() => {
    const n = loadClimber().name
    return n === 'You' || returning ? '' : n
  })
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    await create({ name: name.trim(), id: createId('user'), bio: '' })
    setBusy(false)
  }

  return (
    <div className="welcome">
      <div className="backdrop" aria-hidden="true">
        <svg viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" fill="none">
          <path d="M52 470 120 285 205 300 306 80" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 9" strokeLinecap="round" />
          {[
            [52, 470],
            [120, 285],
            [306, 80],
          ].map(([x, y]) => (
            <g key={x} stroke="currentColor">
              <circle cx={x} cy={y} r="17" strokeOpacity=".45" />
              <circle cx={x} cy={y} r="8" strokeWidth="2" />
            </g>
          ))}
        </svg>
      </div>
      <main className="scroller safe-x">
        <div className="intro">
          <div className="brand">
            <Icon name="Climb" /> CRUX
          </div>
          <div>
            <h1>
              {returning ? (
                <>
                  Welcome <em>back.</em>
                </>
              ) : (
                <>
                  Every climb.
                  <br />
                  <em>Every move.</em>
                </>
              )}
            </h1>
            <section className="entry" aria-label="Climber profiles">
              {returning && <h2>Who’s climbing?</h2>}
              {profiles.map((p) => (
                <button className="identity" key={p.id} onClick={() => enter(p.id)}>
                  <Avatar person={p} />
                  <span>
                    {p.name}
                    {p.bio && <small>{p.bio}</small>}
                  </span>
                  <Icon name="arrow" />
                </button>
              ))}
              {returning && !adding ? (
                <button className="soft" onClick={() => setAdding(true)}>
                  <Icon name="Add" /> Add profile
                </button>
              ) : (
                <form onSubmit={(e) => void submit(e)}>
                  <label>
                    {returning ? 'New profile name' : 'Your climber name'}
                    <input autoComplete="nickname" placeholder="Display name" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
                  </label>
                  <button className="action" disabled={!name.trim() || busy}>
                    Create profile <Icon name="arrow" />
                  </button>
                </form>
              )}
              <small>Profiles stay on this device and share its feed and climb library. They have no password.</small>
            </section>
          </div>
        </div>
      </main>
    </div>
  )
}

const FIELDS = [
  ['title', 'Climb name', 120],
  ['grade', 'Difficulty', 20],
  ['place', 'Gym or location', 100],
  ['caption', 'Caption', 1500],
  ['beta', 'Intended beta', 2000],
] as const

function Composer({ draft, close, publish }: { draft: Post; close: () => void; publish: (p: Post) => void }) {
  const [post, setPost] = useState(draft)
  return (
    <Modal title="New post" onClose={close}>
      <form
        className="compose"
        onSubmit={(e) => {
          e.preventDefault()
          if (post.title.trim()) publish({ ...post, title: post.title.trim() })
        }}
      >
        <WallPhoto post={post} alt="Climb preview" />
        {FIELDS.map(([key, label, maxLength]) => {
          const props = {
            maxLength,
            value: post[key],
            onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setPost({ ...post, [key]: e.target.value }),
          }
          return (
            <label key={key}>
              {label}
              {maxLength > 500 ? <textarea rows={3} {...props} /> : <input {...props} required={key === 'title'} />}
            </label>
          )
        })}
        {post.moves.length ? (
          <details>
            <summary>Planned beta · {post.moves.length} steps</summary>
            <ol>
              {post.moves.map((move, i) => (
                <li key={i}>{move.title}</li>
              ))}
            </ol>
          </details>
        ) : (
          <p>To include planned steps, use Find beta before posting.</p>
        )}
        <small>Beta is a suggestion. Only post photos you have permission to share. Every profile on this device can see this post.</small>
        <button className="action" disabled={!post.title.trim()}>
          Post climb
        </button>
      </form>
    </Modal>
  )
}

export function Crux() {
  const [board, setBoard] = useState<Board>(emptyBoard)
  const [ready, setReady] = useState(false)
  const [user, setUser] = useState('')
  const [tab, setTab] = useState<Tab>('Feed')
  /** The climber whose profile is open, or empty for your own. */
  const [view, setView] = useState('')
  const [origin, setOrigin] = useState<Tab>('Feed')
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  const [following, setFollowing] = useState(false)
  const [draft, setDraft] = useState<Post | null>(null)
  const [edit, setEdit] = useState<Profile | null>(null)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const pageKey = `${user}/${tab}/${view}`

  useEffect(() => {
    localBoard()
      .then(setBoard)
      .catch(() => setNotice({ text: 'Unable to open local storage.', error: true }))
      .finally(() => setReady(true))
  }, [])
  useEffect(() => {
    if (!notice || notice.error) return
    const id = window.setTimeout(() => setNotice(null), 4000)
    return () => window.clearTimeout(id)
  }, [notice])
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = scrollPositions.get(pageKey) ?? 0
  }, [pageKey])

  const notify = (text: string, error = false) => setNotice({ text, error })

  async function write(changes: Change[]) {
    try {
      setBoard(await localBoard(changes))
      return true
    } catch {
      notify('Unable to save. Check available storage and try again.', true)
      return false
    }
  }

  function navigate(next: Tab, nextView = '') {
    if (next === tab && nextView === view) {
      if (page.current) page.current.scrollTop = 0
      return
    }
    setDirection(tabs.indexOf(next) < tabs.indexOf(tab) || (next === tab && !nextView) ? 'back' : 'forward')
    setView(nextView)
    setTab(next)
  }

  function visit(p: Profile) {
    if (!view) setOrigin(tab)
    navigate('Profile', p.id === user ? '' : p.id)
  }

  /** Open the feed at the top, where a new post is. */
  function showNewest(message: string) {
    scrollPositions.delete(`${user}/Feed/`)
    setFollowing(false)
    navigate('Feed')
    notify(message)
  }

  function switchProfile() {
    setTab('Feed')
    setView('')
    setFollowing(false)
    setDirection('forward')
    setUser('')
  }

  async function importPost(f: File) {
    try {
      if (f.size > MAX_POST_FILE_BYTES) throw new Error('Too large')
      const { post } = shareSchema.parse(JSON.parse(await f.text()))
      if (board.posts.some((p) => p.id === post.id)) {
        notify('This climb is already in your feed.')
        return
      }
      // A file cannot create a sign-in identity or claim a local profile.
      const imported = { ...post, author: { ...post.author, id: 'import:' + post.author.id.replace(/^import:/, '') } }
      if (await write([{ table: 'posts', value: imported }])) showNewest('Climb imported.')
    } catch {
      notify('Choose a Crux post file under 16 MB.', true)
    }
  }

  const toast = notice && (
    <div className={notice.error ? 'toast error' : 'toast'} role={notice.error ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      <button aria-label="Dismiss" onClick={() => setNotice(null)}>
        <Icon name="close" />
      </button>
    </div>
  )

  const me = board.profiles.find((p) => p.id === user)
  if (!ready) {
    return (
      <div className="welcome loading" role="status">
        Opening Crux…
      </div>
    )
  }
  if (!me) {
    return (
      <>
        {toast}
        <Welcome
          profiles={board.profiles}
          enter={setUser}
          create={async (value) => {
            if (await write([{ table: 'profiles', value }])) setUser(value.id)
          }}
        />
      </>
    )
  }

  const person = board.profiles.find((p) => p.id === view) ?? board.posts.find((p) => p.author.id === view)?.author ?? me
  const mine = person.id === user
  const follows = board.activity.filter((a) => a.kind === 'follow')
  const followingIds = new Set(follows.filter((a) => a.user === user).map((a) => a.target))
  const savedIds = new Set(board.activity.filter((a) => a.user === user && a.kind === 'save').map((a) => a.target))
  const posts = board.posts.filter((p) =>
    tab === 'Saved' ? savedIds.has(p.id) : tab === 'Profile' ? p.author.id === person.id : !following || followingIds.has(p.author.id),
  )
  const people = [...new Map([...board.posts.map((p) => p.author), ...board.profiles].map((p) => [p.id, p])).values()].filter((p) => p.id !== user)

  const empty =
    tab === 'Saved'
      ? { title: 'Keep a climb for later', text: 'Tap the bookmark on any post to find it here.', cta: 'Explore feed', to: 'Feed' as const }
      : tab === 'Feed' && following
        ? { title: 'Follow a climber', text: 'Open a profile above to follow their climbs.', cta: null, to: null }
        : tab === 'Profile' && !mine
          ? { title: 'No climbs yet', text: `${person.name} has not posted a climb.`, cta: null, to: null }
          : { title: 'Your next project', text: 'Pick a wall photo, check the holds and share your beta.', cta: 'Open climb', to: 'Climb' as const }
  const emptyTarget = empty.to

  return (
    <div
      className="crux"
      onTouchStart={(e) => {
        const t = e.touches[0]
        start.current = e.touches.length === 1 && !ownsSwipe(e.target as Element, e.currentTarget) ? { x: t.clientX, y: t.clientY } : null
      }}
      onTouchCancel={() => {
        start.current = null
      }}
      onTouchEnd={(e) => {
        const from = start.current
        start.current = null
        if (!from) return
        const dx = e.changedTouches[0].clientX - from.x
        const dy = e.changedTouches[0].clientY - from.y
        const next = tabs[tabs.indexOf(tab) + (dx < 0 ? 1 : -1)]
        if (next && Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 2) navigate(next)
      }}
    >
      {toast}
      {/* Stays mounted when hidden, so the open climb survives a tab change. */}
      <div className="studio-space" data-direction={direction} hidden={tab !== 'Climb'}>
        <App active={tab === 'Climb' && !draft} onPost={(r) => setDraft(snapshot(r, me))} />
      </div>

      {tab !== 'Climb' && (
        <main
          className="page scroller safe-x"
          data-direction={direction}
          key={pageKey}
          ref={page}
          onScroll={(e) => {
            if (e.target === e.currentTarget) scrollPositions.set(pageKey, e.currentTarget.scrollTop)
          }}
        >
          <div className="stream">
            <header className="line">
              {!mine && tab === 'Profile' && (
                <button className="round" aria-label="Back" onClick={() => navigate(origin)}>
                  <Icon name="back" />
                </button>
              )}
              <h1>{tab}</h1>
              {tab === 'Feed' && (
                <button className="round" aria-label="Import post" onClick={() => file.current?.click()}>
                  <Icon name="Import" />
                </button>
              )}
              <button className="round action" aria-label="New climb" onClick={() => navigate('Climb')}>
                <Icon name="Add" />
              </button>
            </header>

            {tab === 'Feed' && (
              <>
                <input
                  ref={file}
                  type="file"
                  aria-label="Post file"
                  accept=".json,application/json"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void importPost(f)
                    e.target.value = ''
                  }}
                />
                <div className="people" role="group" aria-label="Climbers">
                  {[me, ...people].map((p) => (
                    <button key={p.id} onClick={() => visit(p)}>
                      <Avatar person={p} />
                      {p.id === user ? 'You' : p.name}
                    </button>
                  ))}
                </div>
                <div className="filters" role="group" aria-label="Feed filter">
                  <button aria-pressed={!following} onClick={() => setFollowing(false)}>
                    For you
                  </button>
                  <button aria-pressed={following} onClick={() => setFollowing(true)}>
                    Following
                  </button>
                </div>
              </>
            )}

            {tab === 'Profile' && (
              <section className="profile" aria-label={`${person.name}’s profile`}>
                <div className="banner" />
                <Avatar person={person} />
                <h2>{person.name}</h2>
                {(person.bio || mine) && <p className={person.bio ? undefined : 'muted'}>{person.bio || 'Add a bio to introduce yourself.'}</p>}
                <div className="stats">
                  <span>
                    <b>{posts.length}</b> Posts
                  </span>
                  <span>
                    <b>{follows.filter((a) => a.target === person.id).length}</b> Followers
                  </span>
                  <span>
                    <b>{follows.filter((a) => a.user === person.id).length}</b> Following
                  </span>
                </div>
                <div className="line">
                  {mine ? (
                    <>
                      <button className="soft" onClick={() => setEdit(person)}>
                        Edit profile
                      </button>
                      <button className="soft" onClick={switchProfile}>
                        Switch profile
                      </button>
                    </>
                  ) : (
                    <button
                      className={followingIds.has(person.id) ? 'soft' : 'action'}
                      onClick={() => void write([toggle(board, user, 'follow', person.id)])}
                    >
                      {followingIds.has(person.id) ? 'Unfollow' : 'Follow'}
                    </button>
                  )}
                </div>
              </section>
            )}

            {posts.length === 0 && (
              <section className="empty">
                <h2>{empty.title}</h2>
                <p>{empty.text}</p>
                {emptyTarget && (
                  <button className="action" onClick={() => navigate(emptyTarget)}>
                    {empty.cta} <Icon name="arrow" />
                  </button>
                )}
              </section>
            )}
            {posts.map((post) => (
              <PostCard key={post.id} post={post} board={board} me={me} visit={visit} write={write} notify={notify} />
            ))}
            <small className="local">Stored on this device. Share a post file to send a climb.</small>
          </div>
        </main>
      )}

      <nav aria-label="Main" className="dock" style={{ '--tab': tabs.indexOf(tab) } as CSSProperties}>
        {tabs.map((t) => (
          <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => navigate(t)}>
            <Icon name={t} filled={tab === t && t !== 'Climb'} />
            {t}
          </button>
        ))}
      </nav>

      {draft && (
        <Composer
          draft={draft}
          close={() => setDraft(null)}
          publish={async (value) => {
            if (!(await write([{ table: 'posts', value }]))) return
            setDraft(null)
            showNewest('Climb posted on this device.')
          }}
        />
      )}
      {edit && (
        <Modal title="Edit profile" onClose={() => setEdit(null)}>
          <form
            className="compose"
            onSubmit={async (e) => {
              e.preventDefault()
              const name = edit.name.trim()
              if (name && (await write([{ table: 'profiles', value: { ...edit, name } }]))) setEdit(null)
            }}
          >
            <label>
              Display name
              <input maxLength={40} required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </label>
            <label>
              Bio
              <textarea rows={3} maxLength={150} value={edit.bio} onChange={(e) => setEdit({ ...edit, bio: e.target.value })} />
            </label>
            <button className="action" disabled={!edit.name.trim()}>
              Save profile
            </button>
          </form>
        </Modal>
      )}
    </div>
  )
}
