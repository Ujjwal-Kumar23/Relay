export function LoadState({ result }) {
  if (result.error) return <div className="error" role="alert">{result.error} <button onClick={result.reload}>Retry</button></div>
  if (result.loading && !result.data) return <div className="skeleton" role="status" aria-label="Loading" />
  return null
}

export function Empty({ title, children }) {
  return <div className="empty"><h2>{title}</h2>{children && <p>{children}</p>}</div>
}
