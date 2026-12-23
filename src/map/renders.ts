declare global { interface Window { __sgRenders?: number } }

export const countRender = () => { window.__sgRenders = (window.__sgRenders ?? 0) + 1 }
