export const LoadFailed = ({ what, again }: { what: string; again: () => void }) => (
  <div className="update">
    <p role="alert">Could not load {what}. The server may be busy or restarting.</p>
    <button className="btn ghost" onClick={again}>Try again</button>
  </div>
)
