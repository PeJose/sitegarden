import { definePlugin } from '../../server/core/sdk'
import { createGithub } from './client'
import { demo } from './demo'
import { repoOf } from './read'

export default definePlugin({
  id: 'github',
  register(ctx) {
    const github = createGithub(ctx)
    ctx.registerCheck({
      id: 'github',
      every: '2m', // how often it may ask; client.ts decides whether it is time to
      nodeTypes: ['repo'],
      when: (n) => !!repoOf(n),
      words: { degraded: 'CI failing', unknown: 'No news from GitHub' },
      run: (n, { asked }) => n.mock ? { status: 'ok', detail: 'made-up data', same: !asked } : github.check(n, repoOf(n)!, asked),
      details: (n) => n.mock ? demo(repoOf(n)!, Date.now()) : github.details(repoOf(n)!),
    })
  },
})
