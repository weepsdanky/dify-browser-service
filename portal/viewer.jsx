import React, { useEffect, useRef, useState } from 'react'
import { Brand, Login, Status, request, states } from './shared.jsx'

const sid = location.pathname.split('/')[2],
  tab = crypto.randomUUID()
const rfbModule = '/core/rfb.js'
export function Viewer() {
  const [state, setState] = useState(null),
    [login, setLogin] = useState(false),
    [closed, setClosed] = useState(false)
  const [picked, choose] = useState(new URLSearchParams(location.search).get('tab') || '')
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [attempt, reconnect] = useState(0)
  const desktop = useRef(null),
    locked = useRef(false)
  const call = (op, extra = {}) => request(op, { sid, tab, ...extra })
  function fail(e) {
    if (e.status === 401) {
      setLogin(true)
      setState(null)
    }
    setError(
      e.status === 404
        ? 'This desktop has closed or your account does not have access.'
        : e.status === 401
          ? 'Sign in with the Dify account that owns this browser.'
          : 'The connection or control state changed. Try again.',
    )
  }
  async function refresh() {
    const next = await call('state')
    setState(next)
    setLogin(false)
    setError('')
  }
  useEffect(() => {
    if (closed || login) return
    let active = true,
      polling = false
    const poll = async () => {
      if (polling || locked.current) return
      polling = true
      try {
        const next = await call('state')
        if (active && !locked.current)
          setState((previous) => (previous && previous.epoch > next.epoch ? previous : next))
      } catch (e) {
        if (active && !locked.current) fail(e)
      } finally {
        polling = false
      }
    }
    poll()
    const timer = setInterval(poll, 1400)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [closed, login])
  useEffect(() => {
    if (!state || closed) return
    let active = true,
      client,
      timer
    async function connect() {
      try {
        const { default: RFB } = await import(rfbModule)
        if (!active) return
        const t = await call('ticket', { epoch: state.epoch })
        if (!active) return
        client = new RFB(desktop.current, 'wss://' + location.host + '/ws/' + sid + '/' + t.value)
        client.viewOnly = !t.write
        client.scaleViewport = true
        client.addEventListener('connect', () => {
          if (active) setError('')
        })
        client.addEventListener('disconnect', () => {
          if (active) timer = setTimeout(() => reconnect((i) => i + 1), 1400)
        })
      } catch (e) {
        if (active) {
          fail(e)
          timer = setTimeout(() => reconnect((i) => i + 1), 1600)
        }
      }
    }
    connect()
    return () => {
      active = false
      clearTimeout(timer)
      client?.disconnect()
    }
  }, [state?.epoch, closed, attempt])
  const selected = state?.tabs.includes(Number(picked)) ? Number(picked) : state?.tab_id
  async function act(op, extra = {}) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    try {
      await call(op, { epoch: state?.epoch, ...extra })
      if (op === 'cancel') {
        setClosed(true)
        setState(null)
      } else await refresh()
    } catch (e) {
      fail(e)
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  const mode = state?.state
  return (
    <div className="viewer">
      <Brand email={state?.email} />
      <div className="toolbar">
        <div className="where">
          <a id="directory" href={state?.directory_url || '/'}>
            ‹ My browsers
          </a>
          <h1 id="name">{state ? 'Browser ' + state.browser_number + ' · Tab ' + state.tab_id : 'Remote browser'}</h1>
        </div>
        {state && (
          <div className="actions">
            <Status id="mode" state={mode}>
              {mode === 'human' ? (state.mine ? 'You have control' : 'Controlled elsewhere') : states[mode]}
            </Status>
            <label>
              Target tab{' '}
              <select
                id="page"
                disabled={busy || mode === 'human'}
                value={selected}
                onChange={(e) => choose(e.target.value)}
              >
                {state.tabs.map((n) => (
                  <option key={n} value={n}>
                    Tab {n}
                  </option>
                ))}
              </select>
            </label>
            <button
              id="take"
              hidden={mode === 'human'}
              disabled={busy}
              onClick={() => act('takeover', { tab_id: selected })}
            >
              Take control
            </button>
            <button id="release" hidden={!state.mine} disabled={busy} onClick={() => act('release')}>
              Return to agent
            </button>
            <button
              id="cancel"
              className="secondary"
              disabled={busy}
              onClick={() => {
                if (confirm('Close this browser and delete its screenshots?')) act('cancel')
              }}
            >
              End task
            </button>
          </div>
        )}
      </div>
      {error && <div role="alert">{error}</div>}
      <Login hidden={!login} onLogin={(c) => act('login', c)} />
      {closed && <p className="empty">Task ended</p>}
      {state && (
        <div className="stage-note" id="note">
          {state.mine
            ? 'Use the desktop below. Return control when you finish.'
            : mode === 'reobserve'
              ? 'Control returned. Reply "continue" in Dify.'
              : mode === 'human'
                ? 'Another viewer has control of this desktop.'
                : 'View only. Click Take control to use the selected tab.'}
        </div>
      )}
      <div className="stage" hidden={!state}>
        <div id="desktop" ref={desktop} />
      </div>
    </div>
  )
}
