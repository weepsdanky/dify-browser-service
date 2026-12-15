import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { Brand, Login, Status, request } from './shared.jsx'
import { Viewer } from './viewer.jsx'

function Dashboard() {
  const [data, setData] = useState(null)
  const [login, setLogin] = useState(false)
  const [error, setError] = useState('')
  async function refresh() {
    try {
      setData(await request('browsers'))
      setLogin(false)
      setError('')
    } catch (e) {
      setData(null)
      if (e.status === 401) setLogin(true)
      else setError('Could not load browsers. Refresh to try again.')
    }
  }
  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 5000)
    return () => clearInterval(timer)
  }, [])
  async function submit(credentials) {
    try {
      await request('login', credentials)
      await refresh()
    } catch {
      setError('Sign-in failed. Check your account or try again later.')
    }
  }
  return (
    <>
      <Brand email={data?.email} />
      <main className="directory">
        <div className="cover">
          <div>
            <h1>My browsers</h1>
            <p>Select the browser and tab named by the agent to view or control the desktop.</p>
          </div>
          <div className="stack" aria-hidden="true">
            <i />
            <i />
            <i>
              <b />
              <em />
            </i>
          </div>
        </div>
        {error && <div role="alert">{error}</div>}
        {login ? (
          <Login onLogin={submit} />
        ) : !data ? (
          <p>Loading...</p>
        ) : (
          <>
            <div className="section-title">
              <h2>Browser directory</h2>
              <span>
                {data.browsers.length} {data.browsers.length === 1 ? 'browser' : 'browsers'}
              </span>
            </div>
            {data.browsers.length === 0 ? (
              <p className="empty">No active browsers. Ask your Dify agent to open a browser.</p>
            ) : (
              <div className="grid">
                {data.browsers.map((b) => (
                  <article key={b.browser_id}>
                    <div className="card-top">
                      <div className="window-icon" aria-hidden="true" />
                      <Status state={b.state} />
                    </div>
                    <h2>Browser {b.browser_number}</h2>
                    <p className="count">
                      {b.tabs.length} {b.tabs.length === 1 ? 'tab' : 'tabs'}
                    </p>
                    <ul>
                      {b.tabs.map((n) => (
                        <li key={n}>
                          <a href={b.viewer_url.split('?')[0] + '?tab=' + n}>
                            <span className="page-icon" aria-hidden="true" />
                            <strong>Tab {n}</strong>
                            {b.tab_id === n && <small>Active</small>}
                            <span className="chevron" aria-hidden="true">
                              ›
                            </span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </>
  )
}
const viewing = location.pathname.startsWith('/s/')
if (viewing) document.title = 'Remote browser · Dify'
createRoot(document.getElementById('root')).render(viewing ? <Viewer /> : <Dashboard />)
