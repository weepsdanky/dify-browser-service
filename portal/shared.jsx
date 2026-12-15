import React from 'react'
export const app = new URLSearchParams(location.search).get('app')
export async function request(path, body = {}) {
  const response = await fetch('/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app, ...body }),
  })
  if (!response.ok)
    throw Object.assign(new Error('request failed'), {
      status: response.status,
    })
  return response.json()
}
export function Brand({ email }) {
  return (
    <header className="brandbar">
      <div className="brand">
        <i className="mark" aria-hidden="true" />
        <b>Dify</b>
        <span>Browser Service</span>
      </div>
      {email && (
        <span className="identity">
          <i aria-hidden="true">{email.slice(0, 1).toUpperCase()}</i>
          {email}
        </span>
      )}
    </header>
  )
}
export function Login({ onLogin, hidden = false }) {
  return (
    <form
      className="login"
      hidden={hidden}
      onSubmit={(e) => {
        e.preventDefault()
        onLogin(Object.fromEntries(new FormData(e.currentTarget)))
      }}
    >
      <h2>Sign in with your Dify account</h2>
      <label>
        Email
        <input name="email" type="email" required autoComplete="username" />
      </label>
      <label>
        Password
        <input name="password" type="password" required autoComplete="current-password" />
      </label>
      <button>Sign in</button>
    </form>
  )
}
export const states = {
  agent: 'Agent in control',
  human: 'Human in control',
  waiting: 'Ready for takeover',
  reobserve: 'Control returned',
  review: 'Awaiting review',
  draining: 'Switching control',
}
export function Status({ state, children, id }) {
  return (
    <span className={'status ' + state} id={id}>
      {children || states[state]}
    </span>
  )
}
