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
      serial: true,
      when: (n) => { // asked for every node before the first run, so the share of each repo in the request limit is right from the start
        const repo = repoOf(n)
        if (repo && !n.mock) github.expect(repo)
        return !!repo
      },
      words: { degraded: 'CI failing', unknown: 'No news from GitHub' },
      run: (n, { asked }) => n.mock ? { status: 'ok', detail: 'made-up data', same: !asked } : github.check(n, repoOf(n)!, asked),
      details: (n) => n.mock ? demo(repoOf(n)!, Date.now()) : github.details(repoOf(n)!),
    })
  },
})
